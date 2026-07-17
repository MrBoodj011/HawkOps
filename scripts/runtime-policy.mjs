import fs from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { resolveActiveSnoozes } from "./dependency-intelligence.mjs";

const dashboardTitles = new Set([
  "Hawk Dependency Dashboard",
  "Cybrense Maintainer Dashboard"
]);
const excludedRepositories = new Set([".github", "Hawk", "cybrense-maintainer"]);
const managedLabels = [
  ["hawk", "0877ff", "Managed by Hawk"],
  ["dependencies", "0366d6", "Dependency maintenance"],
  ["hawk-merge-queue", "0e8a16", "Eligible for Hawk guarded merge queue"],
  ["risk:low", "2da44e", "Low-risk dependency update"],
  ["risk:moderate", "bf8700", "Moderate-risk dependency update"],
  ["risk:high", "cf222e", "High-risk dependency update"],
  ["risk:critical", "82071e", "Critical-risk dependency update"],
  ["risk-score:20", "a7f3d0", "Hawk risk score 20/100"],
  ["risk-score:50", "ffd8b5", "Hawk risk score 50/100"],
  ["risk-score:80", "ff8182", "Hawk risk score 80/100"],
  ["risk-score:95", "82071e", "Hawk risk score 95/100"]
];

function encodeRepository(repository) {
  return repository.split("/").map(encodeURIComponent).join("/");
}

export function buildRuntimePolicy(repositoryComments, now = Date.now()) {
  const snoozes = [];
  for (const entry of repositoryComments) {
    for (const record of resolveActiveSnoozes(entry.comments, now)) {
      snoozes.push({
        actor: record.actor,
        packageName: record.packageName,
        repository: entry.repository,
        until: record.until
      });
    }
  }
  snoozes.sort(
    (left, right) =>
      left.repository.localeCompare(right.repository) ||
      left.packageName.localeCompare(right.packageName)
  );
  return {
    generatedAt: new Date(now).toISOString(),
    packageRules: snoozes.map((snooze) => ({
      description: `Hawk snooze for ${snooze.packageName} in ${snooze.repository} until ${snooze.until}`,
      enabled: false,
      matchPackageNames: [snooze.packageName],
      matchRepositories: [snooze.repository]
    })),
    snoozes,
    version: 1
  };
}

export class GitHubClient {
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
        "User-Agent": "cybrense-hawk-runtime-policy",
        "X-GitHub-Api-Version": "2022-11-28",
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
      const current = await this.request(
        `${endpoint}${separator}per_page=100&page=${page}`
      );
      values.push(...current);
      if (current.length < 100) {
        return values;
      }
    }
  }
}

function selectRepositories(repositories, organization, requested) {
  const filter = new Set(requested);
  return repositories.filter(
    (repository) =>
      repository.owner?.login === organization &&
      !repository.archived &&
      !repository.fork &&
      !excludedRepositories.has(repository.name) &&
      (!filter.size || filter.has(repository.full_name))
  );
}

async function ensureLabels(client, repository) {
  const encoded = encodeRepository(repository);
  const existing = new Set(
    (await client.paginate(`/repos/${encoded}/labels`)).map((label) =>
      label.name.toLowerCase()
    )
  );
  for (const [name, color, description] of managedLabels) {
    if (!existing.has(name)) {
      await client.request(`/repos/${encoded}/labels`, {
        body: JSON.stringify({ color, description, name }),
        method: "POST"
      });
    }
  }
}

async function dashboardComments(client, repository, botLogin) {
  const encoded = encodeRepository(repository);
  const issues = await client.paginate(
    `/repos/${encoded}/issues?state=all&labels=dependencies`
  );
  const dashboard = issues.find(
    (issue) => !issue.pull_request && dashboardTitles.has(issue.title)
  );
  if (!dashboard) {
    return [];
  }
  const comments = await client.paginate(
    `/repos/${encoded}/issues/${dashboard.number}/comments`
  );
  return comments.filter((comment) => comment.user?.login === botLogin);
}

export async function run({
  fetchImplementation = fetch,
  now = Date.now(),
  outputPath = path.resolve(".reports", "runtime-policy.json")
} = {}) {
  const token = process.env.GITHUB_TOKEN;
  const organization = process.env.HAWK_ORG || "Cybrense-IT-Services";
  const botLogin = process.env.HAWK_BOT_LOGIN || "cybrense-hawk[bot]";
  if (!token) {
    throw new Error("GITHUB_TOKEN is required.");
  }
  const requested = (process.env.HAWK_REPOSITORIES || "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);
  const client = new GitHubClient(token, fetchImplementation);
  const repositories = requested.length
    ? await Promise.all(
        requested.map((repository) =>
          client.request(`/repos/${encodeRepository(repository)}`)
        )
      )
    : await client.paginate(
        `/orgs/${encodeURIComponent(organization)}/repos?type=all`
      );
  const selected = selectRepositories(repositories, organization, requested);
  const repositoryComments = [];

  for (const repository of selected) {
    await ensureLabels(client, repository.full_name);
    repositoryComments.push({
      comments: await dashboardComments(
        client,
        repository.full_name,
        botLogin
      ),
      repository: repository.full_name
    });
  }

  const policy = buildRuntimePolicy(repositoryComments, now);
  await fs.mkdir(path.dirname(outputPath), { recursive: true });
  await fs.writeFile(outputPath, `${JSON.stringify(policy, null, 2)}\n`);
  console.log(
    `Hawk runtime policy: ${policy.snoozes.length} active snooze(s) across ${selected.length} repository/repositories.`
  );
  return policy;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  run().catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}
