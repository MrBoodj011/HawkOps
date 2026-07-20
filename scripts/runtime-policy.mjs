import fs from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

import {
  resolveActiveSnoozes,
  resolveActiveZeroDayRecords,
  resolveRepositoryFreeze
} from "./dependency-intelligence.mjs";
import {
  buildRepositoryPolicyRules,
  normalizeRepositoryPolicy
} from "./policy-profiles.mjs";

const dashboardTitles = new Set([
  "HawkOps Dependency Dashboard",
  "Cybrense Maintainer Dashboard"
]);
const excludedRepositories = new Set([".github", "HawkOps", "cybrense-maintainer"]);
const remediationValuePattern = /^[A-Za-z0-9@._:+\/-]+$/;
const managedLabels = [
  ["hawk", "0877ff", "Managed by HawkOps"],
  ["dependencies", "0366d6", "Dependency maintenance"],
  ["hawk-merge-queue", "0e8a16", "Eligible for HawkOps guarded merge queue"],
  ["risk:low", "2da44e", "Low-risk dependency update"],
  ["risk:moderate", "bf8700", "Moderate-risk dependency update"],
  ["risk:high", "cf222e", "High-risk dependency update"],
  ["risk:critical", "82071e", "Critical-risk dependency update"],
  ["risk-score:20", "a7f3d0", "HawkOps risk score 20/100"],
  ["risk-score:50", "ffd8b5", "HawkOps risk score 50/100"],
  ["risk-score:80", "ff8182", "HawkOps risk score 80/100"],
  ["risk-score:95", "82071e", "HawkOps risk score 95/100"],
  ["hawk-zero-day", "b60205", "Emergency zero-day response managed by HawkOps"],
  ["emergency", "d1242f", "Emergency security remediation"],
  [
    "security-review-required",
    "d1242f",
    "Requires the repository security reviewer route"
  ]
];

function encodeRepository(repository) {
  return repository.split("/").map(encodeURIComponent).join("/");
}

export function createRemediationRule({
  datasource,
  packageName,
  repository,
  version
}) {
  if (
    !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repository || "") ||
    !remediationValuePattern.test(datasource || "") ||
    !remediationValuePattern.test(packageName || "") ||
    !/^\d+(?:\.\d+){1,3}(?:[-+][A-Za-z0-9.-]+)?$/.test(version || "")
  ) {
    throw new Error("Invalid HawkOps remediation rule.");
  }
  return {
    allowedVersions: version,
    description: `HawkOps remediation fallback for ${packageName} in ${repository}`,
    matchDatasources: [datasource],
    matchPackageNames: [packageName],
    matchRepositories: [repository]
  };
}

export function createZeroDayRule({
  advisoryId,
  datasource,
  fixedVersion = null,
  minimumSafe = true,
  packageName,
  repository
}) {
  if (
    !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repository || "") ||
    !/^[A-Za-z0-9][A-Za-z0-9._:-]{2,63}$/.test(advisoryId || "") ||
    !remediationValuePattern.test(datasource || "") ||
    !remediationValuePattern.test(packageName || "") ||
    (fixedVersion !== null &&
      !/^\d+(?:\.\d+){1,3}(?:[-+][A-Za-z0-9.-]+)?$/.test(
        fixedVersion || ""
      ))
  ) {
    throw new Error("Invalid HawkOps zero-day rule.");
  }
  const shared = {
    description: `HawkOps zero-day ${advisoryId} containment for ${packageName} in ${repository}`,
    matchDatasources: [datasource],
    matchPackageNames: [packageName],
    matchRepositories: [repository]
  };
  if (!fixedVersion) {
    return {
      ...shared,
      enabled: false
    };
  }
  return {
    addLabels: [
      "security",
      "hawk-zero-day",
      "emergency",
      "risk:critical",
      "risk-score:95"
    ],
    allowedVersions: minimumSafe ? `>=${fixedVersion}` : fixedVersion,
    ...shared,
    prBodyNotes: [
      `Emergency remediation for ${advisoryId}. HawkOps will never auto-merge this pull request.`
    ],
    semanticCommitType: "fix"
  };
}

export function buildRuntimePolicy(repositoryComments, now = Date.now()) {
  const snoozes = [];
  const repositories = [];
  const profileRules = [];
  const policyFreezeRules = [];
  const operatorFreezeRules = [];
  const zeroDayRecords = [];
  for (const entry of repositoryComments) {
    const policy = buildRepositoryPolicyRules(
      entry.repository,
      entry.policy || normalizeRepositoryPolicy()
    );
    repositories.push({
      dashboardRequired: policy.dashboardRequired,
      licensePolicy: policy.licensePolicy,
      policyError: entry.policyError || null,
      policyValid: !entry.policyError,
      profile: policy.profile,
      repository: entry.repository
    });
    profileRules.push(...policy.rules);
    if (entry.policyError) {
      policyFreezeRules.push({
        description:
          "HawkOps repository policy validation failed; dependency updates are frozen",
        enabled: false,
        matchRepositories: [entry.repository]
      });
    }
    const freeze = resolveRepositoryFreeze(entry.comments);
    if (freeze?.active) {
      operatorFreezeRules.push({
        description: `HawkOps operator freeze for ${entry.repository}`,
        enabled: false,
        matchRepositories: [entry.repository]
      });
    }
    for (const record of resolveActiveSnoozes(entry.comments, now)) {
      snoozes.push({
        actor: record.actor,
        packageName: record.packageName,
        repository: entry.repository,
        until: record.until
      });
    }
    for (const record of resolveActiveZeroDayRecords(entry.comments)) {
      zeroDayRecords.push({
        ...record,
        repository: entry.repository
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
    packageRules: [
      ...profileRules,
      ...policyFreezeRules,
      ...operatorFreezeRules,
      ...zeroDayRecords.map((record) =>
        createZeroDayRule({
          advisoryId: record.advisoryId,
          datasource: record.ecosystem,
          fixedVersion: record.fixedVersion,
          packageName: record.packageName,
          repository: record.repository
        })
      ),
      ...snoozes.map((snooze) => ({
        description: `HawkOps snooze for ${snooze.packageName} in ${snooze.repository} until ${snooze.until}`,
        enabled: false,
        matchPackageNames: [snooze.packageName],
        matchRepositories: [snooze.repository]
      }))
    ],
    repositories,
    snoozes,
    zeroDayRecords,
    version: 2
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
    if (response.status === 404 && options.allowNotFound) {
      return null;
    }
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

async function repositoryPolicy(client, repository, ref) {
  const value = await client.request(
    `/repos/${encodeRepository(repository)}/contents/.github/hawk-policy.json?ref=${encodeURIComponent(ref)}`,
    { allowNotFound: true }
  );
  if (!value) {
    return normalizeRepositoryPolicy();
  }
  const content = Buffer.from(value.content || "", "base64").toString("utf8");
  return normalizeRepositoryPolicy(JSON.parse(content));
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
  const botLogin = process.env.HAWK_BOT_LOGIN || "hawkops-maintainer[bot]";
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
    let policy = normalizeRepositoryPolicy();
    let policyError = null;
    try {
      policy = await repositoryPolicy(
        client,
        repository.full_name,
        repository.default_branch
      );
    } catch (error) {
      policyError = error.message;
      console.error(
        `HawkOps policy validation failed for ${repository.full_name}; updates are frozen for this repository: ${error.message}`
      );
    }
    repositoryComments.push({
      comments: await dashboardComments(
        client,
        repository.full_name,
        botLogin
      ),
      policy,
      policyError,
      repository: repository.full_name
    });
  }

  const policy = buildRuntimePolicy(repositoryComments, now);
  const remediation = {
    datasource: process.env.HAWK_REMEDIATION_DATASOURCE,
    packageName: process.env.HAWK_REMEDIATION_PACKAGE,
    repository: process.env.HAWK_REMEDIATION_REPOSITORY,
    version: process.env.HAWK_REMEDIATION_VERSION
  };
  if (
    remediation.datasource &&
    remediation.packageName &&
    remediation.repository &&
    remediation.version
  ) {
    policy.packageRules.push(
      process.env.HAWK_ZERO_DAY_ADVISORY
        ? createZeroDayRule({
            advisoryId: process.env.HAWK_ZERO_DAY_ADVISORY,
            datasource: remediation.datasource,
            fixedVersion: remediation.version,
            minimumSafe: false,
            packageName: remediation.packageName,
            repository: remediation.repository
          })
        : createRemediationRule(remediation)
    );
  }
  await fs.mkdir(path.dirname(outputPath), { recursive: true });
  await fs.writeFile(outputPath, `${JSON.stringify(policy, null, 2)}\n`);
  console.log(
    `HawkOps runtime policy: ${policy.snoozes.length} active snooze(s) and ${policy.zeroDayRecords.length} zero-day control(s) across ${selected.length} repository/repositories.`
  );
  return policy;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  run().catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}
