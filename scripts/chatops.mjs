import fs from "node:fs/promises";
import { pathToFileURL } from "node:url";

const apiVersion = "2022-11-28";
const allowedAssociations = new Set(["OWNER", "MEMBER", "COLLABORATOR"]);
const maintainerRepository = "Cybrense-IT-Services/Hawk";
const commandPrefixes = new Set(["/hawk", "/cybrense"]);
const hawkBotLogin = "cybrense-hawk[bot]";

function isOrganizationRepository(value = "") {
  return /^Cybrense-IT-Services\/[A-Za-z0-9_.-]+$/.test(value);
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
  if (command === "status" && tokens.length <= 2) {
    return { name: "status" };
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
    command === "apply" &&
    tokens.length === 3 &&
    isOrganizationRepository(tokens[2])
  ) {
    return { name: "apply", repository: tokens[2] };
  }
  return { name: "unknown" };
}

export function isAuthorizedEvent(event, command = parseCommand(event.comment?.body)) {
  if (event.repository?.full_name !== maintainerRepository) {
    return false;
  }
  if (command?.name === "apply") {
    return event.comment?.user?.login === hawkBotLogin;
  }
  return allowedAssociations.has(event.comment?.author_association);
}

function helpMessage() {
  return [
    "## Hawk commands",
    "",
    "- `/hawk status` - open the central health dashboard and workflows.",
    "- `/hawk health` - refresh organization health now.",
    "- `/hawk onboard dry-run` - inspect repositories missing onboarding without writing changes.",
    "- `/hawk apply` - run checked updates when posted on a repository Hawk Dependency Dashboard.",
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

    if (!response.ok) {
      const body = await response.text();
      throw new Error(
        `${options.method || "GET"} ${path}: ${response.status} ${body.slice(0, 300)}`
      );
    }

    return response.status === 204 ? null : response.json();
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

  if (command.name === "status") {
    await addComment(
      commentClient,
      issueNumber,
      [
        "## Hawk status",
        "",
        "- [Organization health dashboard](https://github.com/Cybrense-IT-Services/Hawk/issues/1)",
        "- [Health workflow](https://github.com/Cybrense-IT-Services/Hawk/actions/workflows/health.yml)",
        "- [Dependency maintenance workflow](https://github.com/Cybrense-IT-Services/Hawk/actions/workflows/renovate.yml)"
      ].join("\n")
    );
    return { status: "status" };
  }

  const dispatchClient = new GitHubClient(dispatchToken, fetchImplementation);
  const ref = event.repository.default_branch || "main";
  if (command.name === "health") {
    await dispatch(dispatchClient, "health.yml", ref);
    await addComment(
      commentClient,
      issueNumber,
      "Organization health refresh requested. The central dashboard will update after the workflow completes."
    );
    return { status: "health-dispatched" };
  }

  if (command.name === "apply") {
    await dispatch(dispatchClient, "renovate.yml", ref, {
      log_level: "info",
      mode: "apply",
      repositories: command.repository
    });
    await addComment(
      commentClient,
      issueNumber,
      `Targeted dependency apply requested for \`${command.repository}\`.`
    );
    return {
      repository: command.repository,
      status: "apply-dispatched"
    };
  }

  await dispatch(dispatchClient, "onboard.yml", ref, { mode: "dry-run" });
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
