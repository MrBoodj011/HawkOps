import fs from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { migrationEngineContract } from "./migration-engine.mjs";
import { planTestGeneration } from "./test-generation.mjs";
import { validatePullOperation } from "./pull-operations.mjs";

const supportedDatasources = new Set([
  "composer",
  "maven",
  "npm",
  "nuget",
  "pypi"
]);
const executableDatasources = new Set(["composer", "npm"]);
const failedConclusions = new Set([
  "action_required",
  "cancelled",
  "failure",
  "stale",
  "startup_failure",
  "timed_out"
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

function isUnstableVersion(value = "") {
  return /[-.](?:alpha|beta|rc|dev|preview|snapshot)(?:[.-]|$)/i.test(
    String(value)
  );
}

function encodeRepository(repository) {
  return repository.split("/").map(encodeURIComponent).join("/");
}

function boundedText(value, limit = 4_000) {
  return String(value || "").replace(/\u0000/g, "").slice(0, limit);
}

async function githubJson(token, endpoint, options = {}) {
  const response = await fetch(`https://api.github.com${endpoint}`, {
    ...options,
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${token}`,
      "User-Agent": "cybrense-hawk-remediation",
      "X-GitHub-Api-Version": "2022-11-28",
      ...options.headers
    },
    signal: AbortSignal.timeout(10_000)
  });
  if (!response.ok) {
    throw new Error(
      `${options.method || "GET"} ${endpoint} failed (${response.status}).`
    );
  }
  return response.json();
}

export async function collectPullEvidence({
  pull,
  repository,
  request = githubJson,
  token
}) {
  const encoded = encodeRepository(repository);
  const headSha = pull.head?.sha;
  const baseRef = pull.base?.ref;
  if (!headSha || !baseRef) {
    throw new Error("The dependency pull request is missing a head SHA or base branch.");
  }
  const pullFilesRequest = Number.isInteger(pull.number)
    ? request(
        token,
        `/repos/${encoded}/pulls/${encodeURIComponent(pull.number)}/files?per_page=100`
      )
    : Promise.resolve([]);
  const [checkResult, statusResult, treeResult, pullFilesResult] = await Promise.all([
    request(
      token,
      `/repos/${encoded}/commits/${encodeURIComponent(headSha)}/check-runs?per_page=100`
    ),
    request(
      token,
      `/repos/${encoded}/commits/${encodeURIComponent(headSha)}/status`
    ),
    request(
      token,
      `/repos/${encoded}/git/trees/${encodeURIComponent(baseRef)}?recursive=1`
    ),
    pullFilesRequest
  ]);
  const failedChecks = [];
  for (const check of (checkResult.check_runs || []).filter((entry) =>
    failedConclusions.has(entry.conclusion)
  )) {
    let annotations = [];
    try {
      annotations = await request(
        token,
        `/repos/${encoded}/check-runs/${encodeURIComponent(check.id)}/annotations?per_page=100`
      );
    } catch {
      // Check summaries still provide useful evidence when annotations are unavailable.
    }
    failedChecks.push({
      conclusion: check.conclusion,
      log: boundedText(
        [
          check.output?.title,
          check.output?.summary,
          check.output?.text,
          ...annotations.map((annotation) =>
            [
              annotation.path,
              annotation.start_line,
              annotation.annotation_level,
              annotation.message
            ]
              .filter(Boolean)
              .join(":")
          )
        ]
          .filter(Boolean)
          .join("\n")
      ),
      name: boundedText(check.name, 200),
      source: "check-run"
    });
  }
  for (const status of statusResult.statuses || []) {
    if (!["error", "failure"].includes(status.state)) {
      continue;
    }
    failedChecks.push({
      conclusion: status.state,
      log: boundedText(status.description),
      name: boundedText(status.context, 200),
      source: "commit-status"
    });
  }
  return {
    baseRef,
    changedFiles: (Array.isArray(pullFilesResult) ? pullFilesResult : [])
      .filter((file) => typeof file?.filename === "string")
      .map((file) => ({
        filename: boundedText(file.filename, 500),
        patch: boundedText(file.patch, 120_000),
        status: boundedText(file.status, 50)
      })),
    failedChecks,
    headSha,
    repositoryFiles: (treeResult.tree || [])
      .filter((entry) => entry.type === "blob")
      .map((entry) => entry.path)
      .slice(0, 20_000)
  };
}

export function selectFallbackVersion({ current, target, versions = [] }) {
  const currentVersion = semver(current);
  const targetVersion = semver(target);
  if (!currentVersion || !targetVersion || compare(targetVersion, currentVersion) <= 0) {
    return null;
  }
  const stable = versions
    .filter((value) => !isUnstableVersion(value))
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

function manifestDatasource(filename = "") {
  const normalized = String(filename).replaceAll("\\", "/");
  if (/(^|\/)package\.json$/i.test(normalized)) {
    return "npm";
  }
  if (/(^|\/)composer\.json$/i.test(normalized)) {
    return "composer";
  }
  return null;
}

function versionFromConstraint(value = "") {
  return String(value).match(
    /(?:^|[^0-9])v?(\d+\.\d+(?:\.\d+)?(?:\.\d+)?(?:[-+][0-9A-Za-z.-]+)?)(?:$|[^0-9])/
  )?.[1] || null;
}

export function inferRemediationRequestFromFiles(pull = {}, changedFiles = []) {
  const titlePackage = String(pull.title || "").match(
    /(?:update|replace|bump)\s+(?:dependency\s+)?((?:@[A-Za-z0-9_.-]+\/)?[A-Za-z0-9_.:\/-]+)/i
  )?.[1];
  for (const file of changedFiles) {
    const datasource = manifestDatasource(file?.filename);
    if (!datasource || !file?.patch) {
      continue;
    }
    const removed = new Map();
    const added = new Map();
    for (const line of String(file.patch).split(/\r?\n/)) {
      const match = line.match(
        /^([+-])\s*"([^"]+)"\s*:\s*"([^"]+)"\s*,?\s*$/
      );
      if (!match) {
        continue;
      }
      const version = versionFromConstraint(match[3]);
      if (!version) {
        continue;
      }
      (match[1] === "-" ? removed : added).set(match[2], version);
    }
    const candidates = [...removed.keys()].filter(
      (packageName) =>
        added.has(packageName) &&
        removed.get(packageName) !== added.get(packageName)
    );
    const packageName =
      candidates.find((candidate) => candidate === titlePackage) ||
      (candidates.length === 1 ? candidates[0] : null);
    if (!packageName) {
      continue;
    }
    return {
      current: removed.get(packageName),
      datasource,
      packageName,
      target: added.get(packageName)
    };
  }
  return null;
}

export function parseRemediationRequest(pull = {}, changedFiles = []) {
  const text = `${pull.title || ""}\n${pull.body || ""}`;
  const packageMatch = text.match(
    /(?:update|replace|bump)\s+(?:dependency\s+)?((?:@[A-Za-z0-9_.-]+\/)?[A-Za-z0-9_.:\/-]+)\s+(?:from\s+v?([0-9][^\s|]*)\s+)?to\s+v?([0-9][^\s|)]*)/i
  );
  const tableMatch = text.match(
    /\|\s*`?((?:@[A-Za-z0-9_.-]+\/)?[A-Za-z0-9_.:\/-]+)`?\s*\|\s*`?v?([0-9][^`\s]*)`?\s*->\s*`?v?([0-9][^`\s|]*)/i
  );
  const match = packageMatch || tableMatch;
  if (!match) {
    return inferRemediationRequestFromFiles(pull, changedFiles);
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
    return inferRemediationRequestFromFiles(pull, changedFiles);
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
  changedFiles = [],
  fetchImplementation = fetch,
  pull
}) {
  const request = parseRemediationRequest(pull, changedFiles);
  if (!request) {
    return {
      available: false,
      reason: "HawkOps could not safely identify the package and version range."
    };
  }
  try {
    const versions = await fetchRegistryVersions(request, fetchImplementation);
    const targetVersion = semver(request.target);
    const targetVerified = Boolean(
      targetVersion &&
        versions
          .map(semver)
          .filter(Boolean)
          .some((version) => compare(version, targetVersion) === 0)
    );
    const fallbackVersion = selectFallbackVersion({
      current: request.current,
      target: request.target,
      versions
    });
    return fallbackVersion
      ? {
          ...request,
          available: true,
          fallbackVersion,
          targetVerified
        }
      : {
          ...request,
          available: false,
          reason: "No stable lower-risk fallback exists between the current and failed versions.",
          targetVerified
        };
  } catch (error) {
    return {
      ...request,
      available: false,
      reason: error.message,
      targetVerified: false
    };
  }
}

function remediationCommands(datasource, packageName, version) {
  return {
    composer: {
      lockfile: {
        args: [
          "update",
          packageName,
          "--with-dependencies",
          "--no-interaction",
          "--no-plugins",
          "--no-scripts"
        ],
        command: "composer"
      },
      tests: ["composer validate --strict", "composer test"]
    },
    npm: {
      lockfile: {
        args: [
          "install",
          "--package-lock-only",
          "--ignore-scripts",
          "--no-audit",
          "--no-fund"
        ],
        command: "npm"
      },
      tests: ["npm ci --ignore-scripts", "npm test"]
    }
  }[datasource];
}

function formatCommand(command) {
  return [command.command, ...command.args].join(" ");
}

export function buildAutonomousRemediationPlan({
  changedFiles = [],
  failedChecks = [],
  plan,
  repositoryFiles = []
}) {
  if (failedChecks.length === 0) {
    return {
      executable: false,
      reason: "No failed check or commit status was available as remediation evidence."
    };
  }
  if (!executableDatasources.has(plan.datasource)) {
    return {
      executable: false,
      reason: `The ${plan.datasource} ecosystem is analysis-only until a guarded executor is available.`
    };
  }
  const logs = failedChecks
    .map((check) =>
      typeof check === "string"
        ? check
        : `${check.name || ""}\n${check.log || check.summary || ""}`
    )
    .join("\n");
  const failureSignals = [
    /peer dependency|resolution|eresolve/i.test(logs)
      ? "dependency-resolution"
      : null,
    /(?:migration|schema|database)/i.test(logs)
      ? "schema-migration"
      : null,
    /(?:TS\d+|type(?:script)? error|signature|has no exported member|does not exist.*Did you mean)/i.test(
      logs
    )
      ? "semantic-compatibility"
      : null,
    /(?:unknown (?:option|property)|invalid configuration|deprecated (?:option|property)).*?(?:Did you mean|use|replace)/i.test(
      logs
    )
      ? "configuration-compatibility"
      : null
  ].filter(Boolean);
  const targetVersion = semver(plan.target);
  const currentVersion = semver(plan.current);
  const sourceRepairEligible =
    plan.targetVerified &&
    targetVersion &&
    currentVersion &&
    compare(targetVersion, currentVersion) > 0 &&
    !isUnstableVersion(plan.target) &&
    !failureSignals.includes("dependency-resolution") &&
    failureSignals.some((signal) =>
      ["configuration-compatibility", "semantic-compatibility"].includes(signal)
    );
  if (!plan?.available && !sourceRepairEligible) {
    return {
      executable: false,
      reason: plan?.reason || "No compatible fallback version is available."
    };
  }
  const selectedVersion = sourceRepairEligible
    ? plan.target
    : plan.fallbackVersion;
  const commands = remediationCommands(
    plan.datasource,
    plan.packageName,
    selectedVersion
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
  const testGeneration =
    plan.datasource === "npm"
      ? planTestGeneration({ changedFiles, repositoryFiles })
      : {
          candidates: [],
          covered: [],
          enabled: false,
          mode: "public-contract",
          required: false,
          unsupported: []
        };
  const dependencyFiles =
    plan.datasource === "npm"
      ? ["package.json", "package-lock.json", "npm-shrinkwrap.json"]
      : ["composer.json", "composer.lock"];
  return {
    adapter: plan.datasource,
    allowedFiles: [
      ...dependencyFiles,
      ...testGeneration.candidates.map((candidate) => candidate.testFile)
    ],
    branch: `hawk/remediate-${plan.packageName
      .replace(/[^A-Za-z0-9_.-]+/g, "-")
      .slice(0, 80)}-${selectedVersion.replace(/[^A-Za-z0-9._-]+/g, "-")}`,
    autoFix: {
      enabled: true,
      maxAttempts: 2,
      maxChangedLines: 120,
      maxEdits: 32,
      maxFiles: 8,
      strategies: [
        "compiler-suggestion",
        "config-suggestion",
        "eslint-local-fix"
      ]
    },
    evidence: {
      failedCheckCount: failedChecks.length,
      failureSignals
    },
    executable: true,
    lockfileCommand: formatCommand(commands.lockfile),
    migrations,
    migrationEngine: {
      configuration: migrationEngineContract.configurationPath,
      ecosystems: migrationEngineContract.ecosystems,
      maximumAttempts: migrationEngineContract.maximumAttempts,
      operations: migrationEngineContract.operations
    },
    mode: sourceRepairEligible ? "source-repair" : "version-fallback",
    packageName: plan.packageName,
    rollback: `Restore ${plan.packageName} to ${plan.current} and regenerate the lockfile.`,
    targetVersion: selectedVersion,
    testGeneration,
    tests: [
      ...testCommands,
      ...(testGeneration.enabled
        ? [
            `node --test ${testGeneration.candidates
              .map((candidate) => candidate.testFile)
              .join(" ")}`
          ]
        : [])
    ]
  };
}

export function buildRemediationReport(plan, pullNumber) {
  const autonomous = plan.autonomous;
  return [
    "<!-- hawk-remediation-plan:v1 -->",
    "## HawkOps intelligent remediation",
    "",
    autonomous?.mode === "source-repair"
      ? `HawkOps selected guarded source repair for PR #${pullNumber}.`
      : plan.available
        ? `HawkOps selected a lower-risk fallback for PR #${pullNumber}.`
        : `HawkOps could not create a safe remediation for PR #${pullNumber}.`,
    "",
    ...(plan.packageName
      ? [
          `- Package: \`${plan.packageName}\``,
          `- Datasource: \`${plan.datasource}\``,
          `- Current version: \`${plan.current}\``,
          `- Failed target: \`${plan.target}\``
        ]
      : []),
    ...(autonomous?.executable
      ? [
          `- Remediation mode: **${autonomous.mode}**`,
          `- Selected version: **\`${autonomous.targetVersion}\`**`,
          `- Guarded branch: \`${autonomous.branch}\``,
          `- Auto-fix limit: ${autonomous.autoFix.maxAttempts} attempts, ${autonomous.autoFix.maxFiles} files, ${autonomous.autoFix.maxChangedLines} changed lines`,
          `- Required tests: ${autonomous.tests.map((test) => `\`${test}\``).join(", ") || "repository CI"}`,
          `- Generated characterization tests: ${autonomous.testGeneration?.candidates?.length || 0}`,
          `- Unsupported uncovered sources: ${autonomous.testGeneration?.unsupported?.length || 0}`,
          `- Guarded migration repair: up to ${autonomous.migrationEngine?.maximumAttempts || 0} attempts across ${(autonomous.migrationEngine?.ecosystems || []).join(", ") || "none"}`,
          `- Rollback: ${autonomous.rollback}`
        ]
      : plan.available
        ? [
            `- Selected fallback: **\`${plan.fallbackVersion}\`**`,
            `- Executor status: ${autonomous?.reason || "guarded execution was not requested"}`
          ]
        : [`- Reason: ${plan.reason}`]),
    "",
    "The original pull request remains available as the audit source. HawkOps will not force-push untrusted fork branches."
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
  validatePullOperation(pull, "remediate", repository);
  const evidence = await collectPullEvidence({
    pull,
    repository,
    token
  });
  const basePlan = await planRemediation({
    changedFiles: evidence.changedFiles,
    pull
  });
  const plan = {
    ...basePlan,
    baseRef: evidence.baseRef,
    evidence: {
      failedChecks: evidence.failedChecks,
      headSha: evidence.headSha
    },
    pull: {
      number: pullNumber,
      title: pull.title,
      url: pull.html_url
    },
    autonomous: buildAutonomousRemediationPlan({
      changedFiles: evidence.changedFiles,
      failedChecks: evidence.failedChecks,
      plan: basePlan,
      repositoryFiles: evidence.repositoryFiles
    })
  };
  const report = buildRemediationReport(plan, pullNumber);
  await fs.mkdir(path.resolve(".reports"), { recursive: true });
  await fs.writeFile(
    path.resolve(".reports", "remediation-plan.md"),
    `${report}\n`
  );
  await fs.writeFile(
    path.resolve(".reports", "remediation-plan.json"),
    `${JSON.stringify(plan, null, 2)}\n`
  );
  await Promise.all([
    output("available", String(plan.available)),
    output("autonomous_executable", String(plan.autonomous.executable)),
    output("base_ref", plan.baseRef || ""),
    output("branch", plan.autonomous.branch || ""),
    output("datasource", plan.datasource || ""),
    output("fallback_version", plan.fallbackVersion || ""),
    output("package_name", plan.packageName || ""),
    output("selected_version", plan.autonomous.targetVersion || "")
  ]);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}
