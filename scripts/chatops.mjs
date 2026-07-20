import fs from "node:fs/promises";
import { pathToFileURL } from "node:url";

const apiVersion = "2022-11-28";
const allowedAssociations = new Set(["OWNER", "MEMBER", "COLLABORATOR"]);
const maintainerRepository = "MrBoodj011/HawkOps";
const commandPrefixes = new Set(["/hawk", "/cybrense"]);
const hawkBotLogin = "hawkops-maintainer[bot]";
const relayedCommands = new Set([
  "apply",
  "cancel",
  "remediate",
  "retry",
  "rollback"
]);

function isRepository(value = "") {
  return /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(value);
}

function parsePullReference(value = "") {
  const match = String(value).match(
    /^([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)#([1-9]\d*)$/
  );
  return match
    ? { pullNumber: Number(match[2]), repository: match[1] }
    : null;
}

export function parseCommand(body = "") {
  const tokens = String(body).trim().split(/\s+/);
  if (!commandPrefixes.has(tokens[0]?.toLowerCase())) {
    return null;
  }

  const command = (tokens[1] || "help").toLowerCase();
  if (command === "help" && tokens.length <= 2) {
    return { name: "help" };
  }
  if (
    command === "status" &&
    (tokens.length === 2 ||
      (tokens.length === 3 && isRepository(tokens[2])))
  ) {
    return {
      name: "status",
      ...(tokens[2] ? { repository: tokens[2] } : {})
    };
  }
  if (["health", "refresh"].includes(command) && tokens.length <= 2) {
    return { name: "health" };
  }
  if (
    command === "onboard" &&
    (tokens.length === 2 ||
      (tokens.length === 3 && tokens[2].toLowerCase() === "dry-run"))
  ) {
    return { name: "onboard" };
  }
  if (
    ["apply", "cancel", "retry"].includes(command) &&
    tokens.length === 3 &&
    isRepository(tokens[2])
  ) {
    return { name: command, repository: tokens[2] };
  }
  if (["remediate", "rollback"].includes(command) && tokens.length === 3) {
    const target = parsePullReference(tokens[2]);
    if (target) {
      return { name: command, ...target };
    }
  }
  return { name: "unknown" };
}

export function isAuthorizedEvent(event, command = parseCommand(event.comment?.body)) {
  if (event.repository?.full_name !== maintainerRepository) {
    return false;
  }
  if (relayedCommands.has(command?.name)) {
    return event.comment?.user?.login === hawkBotLogin;
  }
  return allowedAssociations.has(event.comment?.author_association);
}

function helpMessage() {
  return [
    "## HawkOps commands",
    "",
    "- `/hawk status` - open the central GitHub health issue and workflows.",
    "- `/hawk health` - refresh organization health now.",
    "- `/hawk onboard dry-run` - inspect repositories missing onboarding without writing changes.",
    "- `/hawk apply` - run checked updates when posted on a repository HawkOps Dependency Dashboard.",
    "- `/hawk retry` - rerun checked updates after a failed targeted run.",
    "- `/hawk cancel` - cancel queued or running targeted maintenance.",
    "- `/hawk status` - show the current repository maintenance state.",
    "- `/hawk explain <package>` - explain update risk from a repository Dependency Dashboard.",
    "- `/hawk preview <package>` - preview package evidence without creating a branch.",
    "- `/hawk doctor` - score architecture, performance, tests, CI, documentation, security, dependencies, and HawkOps configuration.",
    "- `/hawk snooze <package> <days>` - pause one package for 1 to 90 days from a repository Dashboard.",
    "- `/hawk unsnooze <package>` - resume a snoozed package from a repository Dashboard.",
    "- `/hawk freeze` / `/hawk unfreeze` - stop or resume dependency branches for one repository.",
    "- `/hawk remediate <owner/repo#PR>` - safely refresh a failed dependency PR and rerun targeted maintenance.",
    "- `/hawk rollback <owner/repo#PR>` - open a reviewed rollback PR for a merged HawkOps dependency update.",
    "- `/hawk rollback-last` - roll back the latest merged trusted dependency update from a repository Dashboard.",
    "- `/hawk help` - show this command list.",
    "",
    "Commands are restricted to organization members and repository collaborators."
  ].join("\n");
}

class GitHubClient {
  constructor(token, fetchImplementation = fetch) {
    this.token = token;
    this.fetch = fetchImplementation;
  }

  async request(path, options = {}) {
    const response = await this.fetch(`https://api.github.com${path}`, {
      ...options,
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${this.token}`,
        "Content-Type": "application/json",
        "User-Agent": "cybrense-hawk-chatops",
        "X-GitHub-Api-Version": apiVersion,
        ...options.headers
      }
    });

    const body = await response.text();
    if (!response.ok) {
      throw new Error(
        `${options.method || "GET"} ${path}: ${response.status} ${body.slice(0, 300)}`
      );
    }
    if (response.status === 204) {
      return null;
    }
    if (body) {
      return JSON.parse(body);
    }
    return typeof response.json === "function" ? response.json() : null;
  }
}

async function addComment(client, issueNumber, body) {
  return client.request(
    `/repos/${maintainerRepository}/issues/${encodeURIComponent(issueNumber)}/comments`,
    {
      body: JSON.stringify({ body }),
      method: "POST"
    }
  );
}

async function dispatch(client, workflow, ref, inputs = undefined) {
  return client.request(
    `/repos/${maintainerRepository}/actions/workflows/${encodeURIComponent(workflow)}/dispatches`,
    {
      body: JSON.stringify({
        ref,
        ...(inputs ? { inputs } : {})
      }),
      method: "POST"
    }
  );
}

function encodeRepository(repository) {
  return repository.split("/").map(encodeURIComponent).join("/");
}

async function repositoryStatus(client, repository) {
  const encoded = encodeRepository(repository);
  const [metadata, pulls] = await Promise.all([
    client.request(`/repos/${encoded}`),
    client.request(`/repos/${encoded}/pulls?state=open&per_page=100`)
  ]);
  const updatePulls = pulls.filter(
    (pull) =>
      pull.user?.login === hawkBotLogin ||
      pull.head?.ref?.startsWith("renovate/")
  );
  return [
    `## HawkOps status for \`${repository}\``,
    "",
    `- Default branch: \`${metadata.default_branch}\``,
    `- Open HawkOps update PRs: **${updatePulls.length}**`,
    `- Repository: ${metadata.html_url}`,
    `- HawkOps workflows: https://github.com/${maintainerRepository}/actions`
  ].join("\n");
}

async function cancelTargetedRuns(client, repository) {
  const result = await client.request(
    `/repos/${maintainerRepository}/actions/workflows/renovate.yml/runs?event=workflow_dispatch&per_page=100`
  );
  const activeRuns = result.workflow_runs.filter(
    (run) =>
      ["in_progress", "queued", "requested", "waiting"].includes(run.status) &&
      run.display_title?.includes(repository)
  );
  for (const run of activeRuns) {
    await client.request(
      `/repos/${maintainerRepository}/actions/runs/${run.id}/cancel`,
      { method: "POST" }
    );
  }
  return activeRuns;
}

export async function runChatOps({
  appToken,
  dispatchToken,
  event,
  fetchImplementation = fetch
}) {
  const command = parseCommand(event.comment?.body);
  if (!command) {
    return { status: "ignored" };
  }

  const commentClient = new GitHubClient(appToken, fetchImplementation);
  const issueNumber = event.issue?.number;
  if (!issueNumber) {
    throw new Error("The issue comment event does not include an issue number.");
  }

  if (!isAuthorizedEvent(event, command)) {
    await addComment(
      commentClient,
      issueNumber,
      "This command is restricted to Cybrense organization members and repository collaborators."
    );
    return { status: "denied" };
  }

  if (command.name === "help" || command.name === "unknown") {
    await addComment(commentClient, issueNumber, helpMessage());
    return { status: command.name };
  }

  if (command.name === "status" && !command.repository) {
    await addComment(
      commentClient,
      issueNumber,
      [
        "## HawkOps status",
        "",
        "- [Organization health issue](https://github.com/MrBoodj011/HawkOps/issues/1)",
        "- [Health workflow](https://github.com/MrBoodj011/HawkOps/actions/workflows/health.yml)",
        "- [Dependency maintenance workflow](https://github.com/MrBoodj011/HawkOps/actions/workflows/renovate.yml)"
      ].join("\n")
    );
    return { status: "status" };
  }

  const dispatchClient = new GitHubClient(dispatchToken, fetchImplementation);
  const ref = event.repository.default_branch || "main";
  if (command.name === "status") {
    const body = await repositoryStatus(commentClient, command.repository);
    await addComment(commentClient, issueNumber, body);
    return {
      repository: command.repository,
      status: "repository-status"
    };
  }

  if (command.name === "health") {
    await dispatch(dispatchClient, "health.yml", ref, {
      organization: "Cybrense-IT-Services"
    });
    await addComment(
      commentClient,
      issueNumber,
      "Organization health refresh requested. The central GitHub health issue will update after the workflow completes."
    );
    return { status: "health-dispatched" };
  }

  if (command.name === "apply" || command.name === "retry") {
    const [organization] = command.repository.split("/");
    await dispatch(dispatchClient, "renovate.yml", ref, {
      log_level: "info",
      mode: "apply",
      organization,
      repositories: command.repository
    });
    await addComment(
      commentClient,
      issueNumber,
      `Targeted dependency ${command.name} requested for \`${command.repository}\`.`
    );
    return {
      repository: command.repository,
      status: `${command.name}-dispatched`
    };
  }

  if (command.name === "cancel") {
    const runs = await cancelTargetedRuns(dispatchClient, command.repository);
    await addComment(
      commentClient,
      issueNumber,
      runs.length
        ? `Cancelled ${runs.length} active HawkOps run(s) for \`${command.repository}\`.`
        : `No queued or running HawkOps maintenance was found for \`${command.repository}\`.`
    );
    return {
      cancelled: runs.length,
      repository: command.repository,
      status: "cancel-completed"
    };
  }

  if (command.name === "remediate" || command.name === "rollback") {
    const repositoryName = command.repository.split("/")[1];
    await dispatch(
      dispatchClient,
      `${command.name}.yml`,
      ref,
      {
        pull_number: String(command.pullNumber),
        repository: command.repository,
        repository_name: repositoryName
      }
    );
    await addComment(
      commentClient,
      issueNumber,
      command.name === "rollback"
        ? `Guarded rollback requested for \`${command.repository}#${command.pullNumber}\`. HawkOps will open a new pull request; it will not auto-merge it.`
        : `Safe remediation requested for \`${command.repository}#${command.pullNumber}\`. HawkOps will validate ownership, update the branch, and rerun targeted maintenance.`
    );
    return {
      pullNumber: command.pullNumber,
      repository: command.repository,
      status: `${command.name}-dispatched`
    };
  }

  await dispatch(dispatchClient, "onboard.yml", ref, {
    mode: "dry-run",
    organization: "Cybrense-IT-Services"
  });
  await addComment(
    commentClient,
    issueNumber,
    "Repository onboarding dry run requested. No repository changes will be written."
  );
  return { status: "onboard-dispatched" };
}

export async function main() {
  const eventPath = process.env.GITHUB_EVENT_PATH;
  const appToken =
    process.env.HAWK_APP_TOKEN ||
    process.env.CYBRENSE_APP_TOKEN;
  const dispatchToken = process.env.GITHUB_TOKEN;
  if (!eventPath || !appToken || !dispatchToken) {
    throw new Error(
      "GITHUB_EVENT_PATH, HAWK_APP_TOKEN, and GITHUB_TOKEN are required."
    );
  }

  const event = JSON.parse(await fs.readFile(eventPath, "utf8"));
  const result = await runChatOps({ appToken, dispatchToken, event });
  console.log(`ChatOps result: ${result.status}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}
