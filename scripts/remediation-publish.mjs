import fs from "node:fs/promises";
import { pathToFileURL } from "node:url";

const apiVersion = "2022-11-28";

function encodeRepository(repository) {
  return repository.split("/").map(encodeURIComponent).join("/");
}

async function githubRequest(token, endpoint, options = {}) {
  const response = await fetch(`https://api.github.com${endpoint}`, {
    ...options,
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      "User-Agent": "cybrense-hawk-remediation-publisher",
      "X-GitHub-Api-Version": apiVersion
    },
    signal: AbortSignal.timeout(10_000)
  });
  const body = await response.text();
  if (!response.ok) {
    throw new Error(
      `${options.method || "GET"} ${endpoint}: ${response.status} ${body.slice(0, 300)}`
    );
  }
  return body ? JSON.parse(body) : null;
}

export function buildRemediationPull({
  base,
  body,
  branch,
  packageName,
  sourcePull,
  version
}) {
  return {
    base,
    body: [
      `Autonomous verified remediation for #${sourcePull}.`,
      "",
      body,
      "",
      "This pull request is never auto-merged. Repository checks and human review are required."
    ].join("\n"),
    head: branch,
    maintainer_can_modify: false,
    title: `fix(deps): remediate ${packageName} to ${version}`
  };
}

export async function publishRemediation({
  base,
  branch,
  executionReport,
  packageName,
  repository,
  sourcePull,
  token,
  version
}) {
  if (
    !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repository || "") ||
    !/^[A-Za-z0-9@._:\/-]+$/.test(packageName || "") ||
    !/^\d+(?:\.\d+){1,3}(?:[-+][A-Za-z0-9.-]+)?$/.test(version || "") ||
    !/^hawk\/remediate-[A-Za-z0-9._-]+$/.test(branch || "") ||
    !/^[A-Za-z0-9._\/-]+$/.test(base || "") ||
    !Number.isInteger(Number(sourcePull)) ||
    Number(sourcePull) < 1
  ) {
    throw new Error("Unsafe HawkOps remediation pull request metadata.");
  }
  const encoded = encodeRepository(repository);
  const pull = await githubRequest(token, `/repos/${encoded}/pulls`, {
    body: JSON.stringify(
      buildRemediationPull({
        base,
        body: String(executionReport || "").slice(0, 30_000),
        branch,
        packageName,
        sourcePull,
        version
      })
    ),
    method: "POST"
  });
  await githubRequest(
    token,
    `/repos/${encoded}/issues/${encodeURIComponent(sourcePull)}/comments`,
    {
      body: JSON.stringify({
        body: [
          "## HawkOps autonomous remediation ready",
          "",
          `HawkOps created [#${pull.number} ${pull.title}](${pull.html_url}) after applying its bounded remediation, regenerating the lockfile, and passing the guarded repository checks.`,
          "",
          "The original failed update remains unchanged as audit evidence."
        ].join("\n")
      }),
      method: "POST"
    }
  );
  return pull;
}

async function main() {
  const required = [
    "HAWK_APP_TOKEN",
    "HAWK_BASE_REF",
    "HAWK_BRANCH",
    "HAWK_PACKAGE",
    "HAWK_REPOSITORY",
    "HAWK_SOURCE_PULL",
    "HAWK_VERSION"
  ];
  for (const name of required) {
    if (!process.env[name]) {
      throw new Error(`${name} is required.`);
    }
  }
  const executionReport = await fs.readFile(
    process.env.HAWK_EXECUTION_REPORT ||
      ".reports/remediation-execution.md",
    "utf8"
  );
  const pull = await publishRemediation({
    base: process.env.HAWK_BASE_REF,
    branch: process.env.HAWK_BRANCH,
    executionReport,
    packageName: process.env.HAWK_PACKAGE,
    repository: process.env.HAWK_REPOSITORY,
    sourcePull: Number(process.env.HAWK_SOURCE_PULL),
    token: process.env.HAWK_APP_TOKEN,
    version: process.env.HAWK_VERSION
  });
  console.log(`HawkOps remediation PR created: ${pull.html_url}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}
