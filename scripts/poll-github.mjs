import fs from "node:fs/promises";
import { pathToFileURL } from "node:url";

import {
  parseGitHubCommand,
  processPullRequestEvent,
  processGitHubCommand
} from "./github-events.mjs";

const apiVersion = "2022-11-28";
const defaultOrganization = "Cybrense-IT-Services";
const hawkBotLogin = "hawkops-maintainer[bot]";
const processedReactions = new Set(["confused", "rocket"]);

export function normalizeAllowedOrganizations(
  value = defaultOrganization
) {
  return new Set(
    String(value)
      .split(",")
      .map((organization) => organization.trim())
      .filter((organization) =>
        /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/.test(
          organization
        )
      )
  );
}

export function assertAllowedOrganization(
  organization,
  allowedOrganizations = defaultOrganization
) {
  const allowed = normalizeAllowedOrganizations(allowedOrganizations);
  if (!allowed.has(organization)) {
    throw new Error(
      `Organization ${organization} is not present in HAWK_ALLOWED_ORGANIZATIONS.`
    );
  }
  return organization;
}

function encodeRepository(repository) {
  return repository.split("/").map(encodeURIComponent).join("/");
}

export function isHawkCommandComment(comment) {
  return Boolean(
    Number.isInteger(comment?.id) &&
      parseGitHubCommand(comment?.body || "")
  );
}

export function wasClaimedByHawk(
  reactions,
  botLogin = hawkBotLogin
) {
  return reactions.some(
    (reaction) =>
      reaction.user?.login === botLogin &&
      processedReactions.has(reaction.content)
  );
}

export function isDependencyPullRequest(pull) {
  const labels = new Set(
    (pull?.labels || []).map((label) =>
      String(label?.name || label).toLowerCase()
    )
  );
  return Boolean(
    Number.isInteger(pull?.number) &&
      pull?.head?.sha &&
      (pull.head?.ref?.startsWith("renovate/") ||
        ["hawkops-maintainer[bot]", "dependabot[bot]", "renovate[bot]"].includes(
          pull.user?.login
        ) ||
        labels.has("dependencies"))
  );
}

export function isReviewablePullRequest(pull) {
  return Boolean(
    Number.isInteger(pull?.number) &&
      pull.number > 0 &&
      typeof pull?.head?.sha === "string" &&
      pull.head.sha.length > 0 &&
      pull.draft !== true
  );
}

export class GitHubApi {
  constructor(token, fetchImplementation = fetch) {
    this.fetch = fetchImplementation;
    this.token = token;
  }

  async request(endpoint, options = {}) {
    const response = await this.fetch(`https://api.github.com${endpoint}`, {
      ...options,
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${this.token}`,
        "Content-Type": "application/json",
        "User-Agent": "cybrense-hawk-github-poller",
        "X-GitHub-Api-Version": apiVersion,
        ...options.headers
      }
    });
    const text = await response.text();
    if (!response.ok) {
      const error = new Error(
        `${options.method || "GET"} ${endpoint}: ${response.status} ${text.slice(0, 300)}`
      );
      error.status = response.status;
      throw error;
    }
    return text ? JSON.parse(text) : null;
  }

  async paginate(endpoint) {
    const values = [];
    for (let page = 1; ; page += 1) {
      const separator = endpoint.includes("?") ? "&" : "?";
      const result = await this.request(
        `${endpoint}${separator}per_page=100&page=${page}`
      );
      const pageValues = Array.isArray(result)
        ? result
        : result.repositories || result.items || [];
      values.push(...pageValues);
      if (pageValues.length < 100) {
        return values;
      }
    }
  }
}

async function addReaction(client, repository, commentId, content) {
  return client.request(
    `/repos/${encodeRepository(repository)}/issues/comments/${commentId}/reactions`,
    {
      body: JSON.stringify({ content }),
      method: "POST"
    }
  );
}

async function processComment({
  appId,
  client,
  comment,
  installationId,
  privateKey,
  repository
}) {
  const encoded = encodeRepository(repository.full_name);
  const reactions = await client.paginate(
    `/repos/${encoded}/issues/comments/${comment.id}/reactions`
  );
  if (wasClaimedByHawk(reactions)) {
    return { status: "already-claimed" };
  }

  await addReaction(client, repository.full_name, comment.id, "eyes");
  try {
    const issuePath = new URL(comment.issue_url).pathname;
    const issue = await client.request(issuePath);
    const result = await processGitHubCommand({
      allowedOrganizations: [repository.owner.login],
      appId,
      deliveryId: `github-poll:${comment.id}`,
      globalKillSwitch:
        String(process.env.HAWK_KILL_SWITCH || "").toLowerCase() ===
        "true",
      payload: {
        action: "created",
        comment,
        installation: { id: Number(installationId) },
        issue,
        repository
      },
      privateKey
    });
    await addReaction(client, repository.full_name, comment.id, "rocket");
    return result;
  } catch (error) {
    await addReaction(
      client,
      repository.full_name,
      comment.id,
      "confused"
    ).catch(() => {});
    throw error;
  }
}

async function processPull({
  appId,
  client,
  installationId,
  privateKey,
  pull,
  repository
}) {
  const encoded = encodeRepository(repository.full_name);
  const checks = await client.request(
    `/repos/${encoded}/commits/${encodeURIComponent(pull.head.sha)}/check-runs?check_name=${encodeURIComponent("HawkOps PR Reviewer")}&status=completed&per_page=100`
  );
  if (
    (checks.check_runs || []).some(
      (check) =>
        check.app?.slug === "hawkops-maintainer" &&
        check.external_id === `hawk-review:github-poll:${pull.head.sha}`
    )
  ) {
    return { status: "already-assessed" };
  }
  return processPullRequestEvent({
    allowedOrganizations: [repository.owner.login],
    appId,
    deliveryId: `github-poll:${pull.head.sha}`,
    payload: {
      action: "synchronize",
      installation: { id: Number(installationId) },
      pull_request: pull,
      repository
    },
    privateKey
  });
}

function selectedRepositories(repositories, requested = "") {
  const selected = new Set(
    String(requested)
      .split(",")
      .map((value) => value.trim())
      .filter(Boolean)
  );
  return repositories.filter(
    (repository) =>
      !repository.archived &&
      !repository.fork &&
      repository.owner?.login &&
      repository.full_name !== `${repository.owner.login}/HawkOps` &&
      (selected.size === 0 || selected.has(repository.full_name))
  );
}

export async function pollGitHub({
  allowedOrganizations = defaultOrganization,
  appId,
  client,
  installationId,
  lookbackHours = 48,
  mode = "all",
  organization = defaultOrganization,
  privateKey,
  repositories = ""
}) {
  assertAllowedOrganization(organization, allowedOrganizations);
  const installed = selectedRepositories(
    await client.paginate("/installation/repositories"),
    repositories
  ).filter((repository) => repository.owner?.login === organization);
  const since = new Date(
    Date.now() - Number(lookbackHours) * 60 * 60_000
  ).toISOString();
  const results = [];
  const failures = [];

  for (const repository of installed) {
    try {
      if (mode === "all" || mode === "commands") {
        const comments = await client.paginate(
          `/repos/${encodeRepository(repository.full_name)}/issues/comments?sort=created&direction=desc&since=${encodeURIComponent(since)}`
        );
        for (const comment of comments.filter(isHawkCommandComment)) {
          results.push(
            await processComment({
              appId,
              client,
              comment,
              installationId,
              privateKey,
              repository
            })
          );
        }
      }

      if (mode === "all" || mode === "pull-requests") {
        const pulls = await client.paginate(
          `/repos/${encodeRepository(repository.full_name)}/pulls?state=open&sort=updated&direction=desc`
        );
        for (const pull of pulls.filter(isReviewablePullRequest)) {
          results.push(
            await processPull({
              appId,
              client,
              installationId,
              privateKey,
              pull,
              repository
            })
          );
        }
      }
    } catch (error) {
      failures.push(`${repository.full_name}: ${error.message}`);
    }
  }

  if (failures.length) {
    throw new Error(`HawkOps GitHub polling failed:\n${failures.join("\n")}`);
  }
  return {
    processed: results.filter(
      (result) => !["already-assessed", "already-claimed", "ignored"].includes(
        result.status
      )
    ).length,
    repositories: installed.length,
    results
  };
}

export async function main() {
  const appId = process.env.HAWK_APP_ID;
  const installationId = Number(process.env.HAWK_INSTALLATION_ID);
  const privateKey = process.env.HAWK_PRIVATE_KEY_PATH
    ? await fs.readFile(process.env.HAWK_PRIVATE_KEY_PATH, "utf8")
    : (process.env.HAWK_PRIVATE_KEY || "").replaceAll("\\n", "\n");
  const token = process.env.HAWK_APP_TOKEN;
  if (!appId || !Number.isInteger(installationId) || !privateKey || !token) {
    throw new Error(
      "HAWK_APP_ID, HAWK_APP_TOKEN, HAWK_INSTALLATION_ID, and HAWK_PRIVATE_KEY are required."
    );
  }
  const result = await pollGitHub({
    allowedOrganizations:
      process.env.HAWK_ALLOWED_ORGANIZATIONS || defaultOrganization,
    appId,
    client: new GitHubApi(token),
    installationId,
    lookbackHours: Number(process.env.HAWK_POLL_LOOKBACK_HOURS || 48),
    mode: process.env.HAWK_POLL_MODE || "all",
    organization: process.env.HAWK_ORGANIZATION || defaultOrganization,
    privateKey,
    repositories: process.env.HAWK_REPOSITORIES || ""
  });
  console.log(
    `HawkOps GitHub polling completed: ${result.processed} event(s) across ${result.repositories} repository/repositories.`
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}
