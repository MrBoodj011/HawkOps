import fs from "node:fs/promises";
import { pathToFileURL } from "node:url";

const apiVersion = "2022-11-28";
const botLogins = new Set([
  "hawkops-maintainer[bot]",
  "renovate[bot]",
  "renovate-bot"
]);

export function isDependencyPull(pull = {}) {
  return (
    botLogins.has(String(pull.user?.login || "").toLowerCase()) ||
    String(pull.head?.ref || "").startsWith("renovate/")
  );
}

export function validatePullOperation(pull, operation, repository = "") {
  if (!["remediate", "rollback"].includes(operation)) {
    throw new Error("Unsupported HawkOps pull request operation.");
  }
  if (!isDependencyPull(pull)) {
    throw new Error("HawkOps only operates on trusted dependency pull requests.");
  }
  if (
    repository &&
    pull.head?.repo?.full_name &&
    pull.head.repo.full_name !== repository
  ) {
    throw new Error("HawkOps does not operate on dependency branches from forks.");
  }
  if (operation === "rollback" && !pull.merged_at) {
    throw new Error("Only a merged dependency pull request can be rolled back.");
  }
  if (operation === "rollback" && !pull.merge_commit_sha) {
    throw new Error("The merged pull request has no rollback commit.");
  }
  if (operation === "remediate" && pull.state !== "open") {
    throw new Error("Only an open dependency pull request can be remediated.");
  }
  return {
    baseBranch: pull.base?.ref,
    headBranch: pull.head?.ref,
    mergeCommitSha: pull.merge_commit_sha || null,
    number: pull.number,
    title: pull.title
  };
}

class GitHubClient {
  constructor(token, fetchImplementation = fetch) {
    this.token = token;
    this.fetch = fetchImplementation;
  }

  async request(endpoint, options = {}) {
    const response = await this.fetch(`https://api.github.com${endpoint}`, {
      ...options,
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${this.token}`,
        "Content-Type": "application/json",
        "User-Agent": "cybrense-hawk-pull-operations",
        "X-GitHub-Api-Version": apiVersion,
        ...options.headers
      }
    });
    const body = await response.text();
    if (!response.ok) {
      throw new Error(
        `${options.method || "GET"} ${endpoint}: ${response.status} ${body.slice(0, 300)}`
      );
    }
    return body ? JSON.parse(body) : null;
  }
}

function encodeRepository(repository) {
  return repository.split("/").map(encodeURIComponent).join("/");
}

function outputLines(values) {
  return Object.entries(values)
    .map(([key, value]) => {
      const serialized = String(value ?? "");
      if (/[\r\n]/.test(serialized)) {
        throw new Error(`Unsafe multiline GitHub output: ${key}.`);
      }
      return `${key}=${serialized}`;
    })
    .join("\n")
    .concat("\n");
}

export async function runPullOperation({
  fetchImplementation = fetch,
  operation = process.env.HAWK_OPERATION,
  outputPath = process.env.GITHUB_OUTPUT,
  pullNumber = Number(process.env.HAWK_PULL_NUMBER),
  repository = process.env.HAWK_REPOSITORY,
  token = process.env.HAWK_APP_TOKEN
} = {}) {
  if (
    !token ||
    !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repository || "") ||
    !Number.isInteger(pullNumber) ||
    pullNumber < 1
  ) {
    throw new Error("A token, repository, and valid pull request number are required.");
  }
  const client = new GitHubClient(token, fetchImplementation);
  const encoded = encodeRepository(repository);
  const pull = await client.request(
    `/repos/${encoded}/pulls/${encodeURIComponent(pullNumber)}`
  );
  const plan = validatePullOperation(pull, operation, repository);

  if (operation === "remediate") {
    await client.request(
      `/repos/${encoded}/pulls/${encodeURIComponent(pullNumber)}/update-branch`,
      {
        body: JSON.stringify({
          expected_head_sha: pull.head?.sha
        }),
        method: "PUT"
      }
    );
    await client.request(
      `/repos/${encoded}/issues/${encodeURIComponent(pullNumber)}/comments`,
      {
        body: JSON.stringify({
          body: [
            "## HawkOps remediation started",
            "",
            "The dependency branch was refreshed against its base branch. HawkOps will rerun targeted maintenance and repository checks.",
            "",
            "No application source code was edited by this remediation step."
          ].join("\n")
        }),
        method: "POST"
      }
    );
  }

  if (outputPath) {
    await fs.appendFile(
      outputPath,
      outputLines({
        base_branch: plan.baseBranch,
        merge_commit_sha: plan.mergeCommitSha,
        pull_number: plan.number,
        repository
      })
    );
  }
  return plan;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runPullOperation().catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}
