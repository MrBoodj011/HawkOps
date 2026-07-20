import fs from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { createAppJwt } from "./github-events.mjs";

const apiVersion = "2022-11-28";
export const expectedPermissions = {
  actions: "write",
  administration: "read",
  checks: "write",
  contents: "write",
  deployments: "read",
  issues: "write",
  members: "read",
  metadata: "read",
  pull_requests: "write",
  statuses: "write",
  vulnerability_alerts: "read",
  workflows: "write"
};
const permissionRanks = { none: 0, read: 1, write: 2 };

export function inspectInstallation(installation) {
  const findings = [];
  if (installation.suspended_at) {
    findings.push("Installation is suspended");
  }
  for (const [permission, expected] of Object.entries(expectedPermissions)) {
    const actual = installation.permissions?.[permission] || "none";
    const actualRank = permissionRanks[actual] || 0;
    const expectedRank = permissionRanks[expected] || 0;
    if (actualRank < expectedRank) {
      findings.push(`${permission}: expected ${expected}, received ${actual}`);
    } else if (actualRank > expectedRank) {
      findings.push(
        `${permission}: over-privileged; expected ${expected}, received ${actual}`
      );
    }
  }
  for (const [permission, actual] of Object.entries(
    installation.permissions || {}
  )) {
    if (!(permission in expectedPermissions) && actual !== "none") {
      findings.push(
        `${permission}: unexpected ${actual} permission is outside the reviewed contract`
      );
    }
  }
  return {
    account: installation.account?.login || "unknown",
    findings,
    id: installation.id,
    repositorySelection: installation.repository_selection,
    status: findings.length ? "attention" : "healthy"
  };
}

class GitHubClient {
  constructor(token, fetchImplementation = fetch) {
    this.fetch = fetchImplementation;
    this.token = token;
  }

  async request(endpoint) {
    const response = await this.fetch(`https://api.github.com${endpoint}`, {
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${this.token}`,
        "User-Agent": "hawk-installation-audit",
        "X-GitHub-Api-Version": apiVersion
      }
    });
    const text = await response.text();
    if (!response.ok) {
      throw new Error(`GET ${endpoint}: ${response.status} ${text.slice(0, 300)}`);
    }
    return text ? JSON.parse(text) : null;
  }
}

export function buildAuditMarkdown(audit) {
  const rows = audit.installations
    .map(
      (installation) =>
        `| ${installation.account} | ${installation.id} | ${installation.repositorySelection} | ${installation.status} | ${installation.findings.join("; ") || "None"} |`
    )
    .join("\n");
  return [
    "# HawkOps GitHub App installation audit",
    "",
    `Generated: ${audit.generatedAt}`,
    "",
    `Installations: **${audit.summary.total}**`,
    `Healthy: **${audit.summary.healthy}**`,
    `Attention: **${audit.summary.attention}**`,
    "",
    "| Account | Installation | Repository access | Status | Findings |",
    "| --- | ---: | --- | --- | --- |",
    rows || "| None | - | - | attention | No active installation found |",
    ""
  ].join("\n");
}

export async function auditInstallations({
  appId,
  fetchImplementation = fetch,
  privateKey
}) {
  const client = new GitHubClient(
    createAppJwt(appId, privateKey),
    fetchImplementation
  );
  const installations = await client.request("/app/installations?per_page=100");
  const inspected = installations.map(inspectInstallation);
  return {
    generatedAt: new Date().toISOString(),
    installations: inspected,
    summary: {
      attention: inspected.filter((item) => item.status === "attention").length,
      healthy: inspected.filter((item) => item.status === "healthy").length,
      total: inspected.length
    }
  };
}

export async function main() {
  const appId = process.env.HAWK_APP_ID;
  const privateKey = (process.env.HAWK_PRIVATE_KEY || "").replaceAll("\\n", "\n");
  if (!appId || !privateKey) {
    throw new Error("HAWK_APP_ID and HAWK_PRIVATE_KEY are required.");
  }
  const audit = await auditInstallations({ appId, privateKey });
  const directory = path.resolve(process.cwd(), "reports", "installation-audit");
  await fs.mkdir(directory, { recursive: true });
  await fs.writeFile(
    path.join(directory, "audit.json"),
    `${JSON.stringify(audit, null, 2)}\n`
  );
  const markdown = buildAuditMarkdown(audit);
  await fs.writeFile(path.join(directory, "audit.md"), markdown);
  if (process.env.GITHUB_STEP_SUMMARY) {
    await fs.appendFile(process.env.GITHUB_STEP_SUMMARY, markdown);
  }
  console.log(
    `Audited ${audit.summary.total} installation(s); ${audit.summary.attention} require attention.`
  );
  if (audit.summary.attention > 0) {
    process.exitCode = 2;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}
