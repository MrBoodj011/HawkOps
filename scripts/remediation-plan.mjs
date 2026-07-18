import fs from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

const supportedDatasources = new Set([
  "composer",
  "maven",
  "npm",
  "nuget",
  "pypi"
]);

function semver(value = "") {
  const match = String(value)
    .trim()
    .replace(/^v/i, "")
    .match(/^(\d+)\.(\d+)(?:\.(\d+))?(?:\.(\d+))?(?:[-+].*)?$/);
  if (!match) {
    return null;
  }
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3] || 0),
    revision: Number(match[4] || 0),
    value: String(value).trim().replace(/^v/i, "")
  };
}

function compare(left, right) {
  for (const key of ["major", "minor", "patch", "revision"]) {
    if (left[key] !== right[key]) {
      return left[key] - right[key];
    }
  }
  return 0;
}

export function selectFallbackVersion({ current, target, versions = [] }) {
  const currentVersion = semver(current);
  const targetVersion = semver(target);
  if (!currentVersion || !targetVersion || compare(targetVersion, currentVersion) <= 0) {
    return null;
  }
  const stable = versions
    .filter((value) => !/[-+](?:alpha|beta|rc|dev|preview|snapshot)/i.test(value))
    .map(semver)
    .filter(Boolean)
    .filter(
      (candidate) =>
        compare(candidate, currentVersion) > 0 &&
        compare(candidate, targetVersion) < 0
    );
  let candidates = stable;
  if (targetVersion.major > currentVersion.major) {
    candidates = stable.filter(
      (candidate) => candidate.major === currentVersion.major
    );
  } else if (targetVersion.minor > currentVersion.minor) {
    candidates = stable.filter(
      (candidate) =>
        candidate.major === currentVersion.major &&
        candidate.minor === currentVersion.minor
    );
  }
  return candidates.sort(compare).at(-1)?.value || null;
}

export function parseRemediationRequest(pull = {}) {
  const text = `${pull.title || ""}\n${pull.body || ""}`;
  const packageMatch = text.match(
    /(?:update|replace|bump)\s+(?:dependency\s+)?((?:@[A-Za-z0-9_.-]+\/)?[A-Za-z0-9_.:\/-]+)\s+(?:from\s+v?([0-9][^\s|]*)\s+)?to\s+v?([0-9][^\s|)]*)/i
  );
  const tableMatch = text.match(
    /\|\s*`?((?:@[A-Za-z0-9_.-]+\/)?[A-Za-z0-9_.:\/-]+)`?\s*\|\s*`?v?([0-9][^`\s]*)`?\s*->\s*`?v?([0-9][^`\s|]*)/i
  );
  const match = packageMatch || tableMatch;
  if (!match) {
    return null;
  }
  const datasourceLabel = (pull.labels || [])
    .map((label) => String(typeof label === "string" ? label : label?.name || ""))
    .find((label) => /^datasource:/i.test(label));
  const datasource =
    datasourceLabel?.split(":")[1]?.toLowerCase() ||
    (/composer/i.test(text)
      ? "composer"
      : /(?:pypi|python)/i.test(text)
        ? "pypi"
        : /maven/i.test(text)
          ? "maven"
          : /nuget/i.test(text)
            ? "nuget"
            : "npm");
  const current = match[2];
  const target = match[3];
  if (
    !current ||
    !target ||
    !supportedDatasources.has(datasource) ||
    !/^[A-Za-z0-9@._:\/-]+$/.test(match[1])
  ) {
    return null;
  }
  return {
    current: current.replace(/^v/i, ""),
    datasource,
    packageName: match[1],
    target: target.replace(/^v/i, "").replace(/[.,;:]$/, "")
  };
}

async function registryJson(url, fetchImplementation) {
  const response = await fetchImplementation(url, {
    headers: { Accept: "application/json", "User-Agent": "cybrense-hawk" },
    signal: AbortSignal.timeout(6_000)
  });
  if (!response.ok) {
    throw new Error(`Registry request failed (${response.status}).`);
  }
  return response.json();
}

export async function fetchRegistryVersions(
  request,
  fetchImplementation = fetch
) {
  const packageName = request.packageName;
  if (request.datasource === "npm") {
    const data = await registryJson(
      `https://registry.npmjs.org/${encodeURIComponent(packageName)}`,
      fetchImplementation
    );
    return Object.keys(data.versions || {});
  }
  if (request.datasource === "composer") {
    const data = await registryJson(
      `https://repo.packagist.org/p2/${packageName}.json`,
      fetchImplementation
    );
    return (data.packages?.[packageName] || []).map(
      (entry) => entry.version_normalized || entry.version
    );
  }
  if (request.datasource === "pypi") {
    const data = await registryJson(
      `https://pypi.org/pypi/${encodeURIComponent(packageName)}/json`,
      fetchImplementation
    );
    return Object.keys(data.releases || {});
  }
  if (request.datasource === "nuget") {
    const data = await registryJson(
      `https://api.nuget.org/v3-flatcontainer/${packageName.toLowerCase()}/index.json`,
      fetchImplementation
    );
    return data.versions || [];
  }
  if (request.datasource === "maven") {
    const [group, artifact] = packageName.includes(":")
      ? packageName.split(":", 2)
      : ["", packageName];
    const query = group
      ? `g:%22${encodeURIComponent(group)}%22+AND+a:%22${encodeURIComponent(artifact)}%22`
      : `a:%22${encodeURIComponent(artifact)}%22`;
    const data = await registryJson(
      `https://search.maven.org/solrsearch/select?q=${query}&core=gav&rows=200&wt=json`,
      fetchImplementation
    );
    return (data.response?.docs || []).map((entry) => entry.v);
  }
  return [];
}

export async function planRemediation({
  fetchImplementation = fetch,
  pull
}) {
  const request = parseRemediationRequest(pull);
  if (!request) {
    return {
      available: false,
      reason: "Hawk could not safely identify the package and version range."
    };
  }
  try {
    const versions = await fetchRegistryVersions(request, fetchImplementation);
    const fallbackVersion = selectFallbackVersion({
      current: request.current,
      target: request.target,
      versions
    });
    return fallbackVersion
      ? { ...request, available: true, fallbackVersion }
      : {
          ...request,
          available: false,
          reason: "No stable lower-risk fallback exists between the current and failed versions."
        };
  } catch (error) {
    return { ...request, available: false, reason: error.message };
  }
}

function remediationCommands(datasource, packageName, version) {
  const packageVersion = `${packageName}@${version}`;
  return {
    composer: {
      lockfile: `composer require ${packageName}:${version} --no-update && composer update ${packageName} --with-dependencies --no-interaction`,
      tests: ["composer validate --strict", "composer test"]
    },
    maven: {
      lockfile: `mvn versions:use-dep-version -Dincludes=${packageName} -DdepVersion=${version} -DforceVersion=true`,
      tests: ["mvn --batch-mode verify"]
    },
    npm: {
      lockfile: `npm install --package-lock-only --ignore-scripts ${packageVersion}`,
      tests: ["npm ci --ignore-scripts", "npm test"]
    },
    nuget: {
      lockfile: `dotnet add package ${packageName} --version ${version}`,
      tests: ["dotnet restore --locked-mode", "dotnet test --no-restore"]
    },
    pypi: {
      lockfile: `python -m pip install --dry-run "${packageName}==${version}"`,
      tests: ["python -m pip check", "python -m pytest"]
    }
  }[datasource];
}

export function buildAutonomousRemediationPlan({
  failedChecks = [],
  plan,
  repositoryFiles = []
}) {
  if (!plan?.available) {
    return {
      executable: false,
      reason: plan?.reason || "No compatible fallback version is available."
    };
  }
  const logs = failedChecks
    .map((check) =>
      typeof check === "string"
        ? check
        : `${check.name || ""}\n${check.log || check.summary || ""}`
    )
    .join("\n");
  const commands = remediationCommands(
    plan.datasource,
    plan.packageName,
    plan.fallbackVersion
  );
  if (!commands) {
    return {
      executable: false,
      reason: `No guarded remediation adapter exists for ${plan.datasource}.`
    };
  }
  const migrations = [];
  if (/(?:migration|schema|database|prisma|doctrine)/i.test(logs)) {
    migrations.push(
      "Run the repository migration validation in an isolated canary environment."
    );
  }
  if (/(?:config|unknown option|invalid configuration|deprecated)/i.test(logs)) {
    migrations.push(
      "Compare the dependency configuration schema before and after the update."
    );
  }
  const testCommands = commands.tests.filter((command) => {
    if (command === "npm test") {
      return repositoryFiles.includes("package.json");
    }
    return true;
  });
  return {
    branch: `hawk/remediate-${plan.packageName
      .replace(/[^A-Za-z0-9_.-]+/g, "-")
      .slice(0, 80)}-${plan.fallbackVersion}`,
    evidence: {
      failedCheckCount: failedChecks.length,
      failureSignals: [
        /peer dependency|resolution|eresolve/i.test(logs)
          ? "dependency-resolution"
          : null,
        /(?:migration|schema|database)/i.test(logs)
          ? "schema-migration"
          : null,
        /(?:type error|typescript|signature)/i.test(logs)
          ? "semantic-compatibility"
          : null
      ].filter(Boolean)
    },
    executable: true,
    lockfileCommand: commands.lockfile,
    migrations,
    packageName: plan.packageName,
    rollback: `Restore ${plan.packageName} to ${plan.current} and regenerate the lockfile.`,
    targetVersion: plan.fallbackVersion,
    tests: testCommands
  };
}

export function buildRemediationReport(plan, pullNumber) {
  const autonomous = plan.autonomous;
  return [
    "<!-- hawk-remediation-plan:v1 -->",
    "## Hawk intelligent remediation",
    "",
    plan.available
      ? `Hawk selected a lower-risk fallback for PR #${pullNumber}.`
      : `Hawk could not create a safe fallback for PR #${pullNumber}.`,
    "",
    ...(plan.packageName
      ? [
          `- Package: \`${plan.packageName}\``,
          `- Datasource: \`${plan.datasource}\``,
          `- Current version: \`${plan.current}\``,
          `- Failed target: \`${plan.target}\``
        ]
      : []),
    ...(plan.available
      ? [
          `- Selected fallback: **\`${plan.fallbackVersion}\`**`,
          "- Next step: refresh the lockfile and create a new targeted dependency PR.",
          ...(autonomous?.executable
            ? [
                `- Guarded branch: \`${autonomous.branch}\``,
                `- Required tests: ${autonomous.tests.map((test) => `\`${test}\``).join(", ") || "repository CI"}`,
                `- Rollback: ${autonomous.rollback}`
              ]
            : [])
        ]
      : [`- Reason: ${plan.reason}`]),
    "",
    "The original pull request remains available as the audit source. Hawk will not force-push untrusted fork branches."
  ].join("\n");
}

function output(name, value) {
  if (process.env.GITHUB_OUTPUT) {
    return fs.appendFile(process.env.GITHUB_OUTPUT, `${name}=${value}\n`);
  }
  console.log(`${name}=${value}`);
  return Promise.resolve();
}

async function main() {
  const token = process.env.HAWK_APP_TOKEN;
  const repository = process.env.HAWK_REPOSITORY;
  const pullNumber = Number(process.env.HAWK_PULL_NUMBER);
  if (!token || !repository || !Number.isInteger(pullNumber)) {
    throw new Error(
      "HAWK_APP_TOKEN, HAWK_REPOSITORY, and HAWK_PULL_NUMBER are required."
    );
  }
  const response = await fetch(
    `https://api.github.com/repos/${repository}/pulls/${pullNumber}`,
    {
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${token}`,
        "User-Agent": "cybrense-hawk-remediation",
        "X-GitHub-Api-Version": "2022-11-28"
      }
    }
  );
  if (!response.ok) {
    throw new Error(`Pull request lookup failed (${response.status}).`);
  }
  const pull = await response.json();
  const basePlan = await planRemediation({ pull });
  const plan = {
    ...basePlan,
    autonomous: buildAutonomousRemediationPlan({
      failedChecks: [],
      plan: basePlan,
      repositoryFiles: []
    })
  };
  const report = buildRemediationReport(plan, pullNumber);
  await fs.mkdir(path.resolve(".reports"), { recursive: true });
  await fs.writeFile(
    path.resolve(".reports", "remediation-plan.md"),
    `${report}\n`
  );
  await Promise.all([
    output("available", String(plan.available)),
    output("datasource", plan.datasource || ""),
    output("fallback_version", plan.fallbackVersion || ""),
    output("package_name", plan.packageName || "")
  ]);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}
