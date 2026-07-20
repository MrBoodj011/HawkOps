import {
  buildTestPlan,
  ecosystemSummary,
  summarizeSpdxGraph
} from "./dependency-graph.mjs";

const severityWeights = {
  critical: 30,
  high: 18,
  low: 4,
  moderate: 9
};
const categoryOrder = [
  "security",
  "ci",
  "tests",
  "dependencies",
  "architecture",
  "performance",
  "documentation"
];

function normalizedTreeEntry(entry) {
  return typeof entry === "string"
    ? { path: entry.replaceAll("\\", "/"), size: 0, type: "blob" }
    : {
        path: String(entry?.path || entry?.filename || "").replaceAll("\\", "/"),
        size: Number(entry?.size || 0),
        type: entry?.type || "blob"
      };
}

function finding(category, evidence, recommendation, severity, id) {
  return { category, evidence, id, recommendation, severity };
}

function hasFile(files, pattern) {
  return files.some((file) => pattern.test(file));
}

function safeMarkdown(value = "") {
  return String(value)
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 220)
    .replace(/[\\`*_[\]<>|]/g, "\\$&");
}

function securityFeatureStatus(value) {
  return value === true
    ? "enabled"
    : value === false
      ? "disabled"
      : "unavailable on the current plan or token";
}

export function inspectRepository({
  automationActive = true,
  branchProtection = null,
  dependencyAssessments = [],
  ecosystems = [],
  files = [],
  languages = {},
  metadata = {},
  permissions = {},
  security = {},
  treeTruncated = false,
  treeEntries = [],
  workflows = []
}) {
  const entries = (treeEntries.length ? treeEntries : files)
    .map(normalizedTreeEntry)
    .filter((entry) => entry.path && entry.type === "blob");
  const paths = entries.map((entry) => entry.path);
  const detected =
    ecosystems.length > 0 ? ecosystems : buildTestPlan(paths).ecosystems;
  const findings = [];
  const add = (...values) => findings.push(finding(...values));
  if (treeTruncated) {
    add(
      "architecture",
      "GitHub truncated the recursive repository tree",
      "Run ecosystem-native inventory jobs and attach their evidence before accepting a clean result",
      "moderate",
      "truncated-tree"
    );
  }
  const requiredPermissions = {
    checks: "write",
    contents: "write",
    issues: "write",
    pull_requests: "write",
    vulnerability_alerts: "read"
  };
  for (const [name, level] of Object.entries(requiredPermissions)) {
    if (permissions[name] !== level) {
      add(
        "security",
        `Permission \`${name}\`: expected ${level}, received ${permissions[name] || "none"}`,
        `Grant only the documented \`${name}: ${level}\` permission to HawkOps`,
        "high",
        `permission-${name}`
      );
    }
  }
  if (!branchProtection) {
    add(
      "security",
      "Default branch protection is not visible",
      "Require pull requests, reviews, passing checks, and resolved conversations",
      "high",
      "branch-protection"
    );
  }
  if (security.secretScanning === false) {
    add(
      "security",
      "Secret scanning is disabled",
      "Enable secret scanning and push protection when the GitHub plan supports them",
      "high",
      "secret-scanning"
    );
  }
  if (security.dependabot === false) {
    add(
      "security",
      "Dependabot alerts are disabled",
      "Enable dependency graph and Dependabot vulnerability alerts",
      "moderate",
      "dependabot-alerts"
    );
  }
  if (metadata.archived) {
    add(
      "architecture",
      "The repository is archived and read-only",
      "Move active workloads to a maintained repository or document retirement",
      "high",
      "archived-repository"
    );
  }
  const lockfileContracts = {
    composer: /(^|\/)composer\.lock$/i,
    npm: /(^|\/)(?:package-lock\.json|npm-shrinkwrap\.json|pnpm-lock\.yaml|yarn\.lock)$/i,
    python:
      /(^|\/)(?:poetry\.lock|uv\.lock|Pipfile\.lock|requirements(?:[-.][^/]*)?\.txt)$/i
  };
  for (const ecosystem of detected) {
    const lockfilePattern = lockfileContracts[ecosystem.id];
    if (lockfilePattern && !hasFile(paths, lockfilePattern)) {
      add(
        "security",
        `The ${ecosystem.label || ecosystem.id} ecosystem has no visible committed lockfile`,
        `Commit the ${ecosystem.label || ecosystem.id} lockfile and validate it in CI`,
        "high",
        `missing-lockfile-${ecosystem.id}`
      );
    }
  }
  if (!hasFile(paths, /^\.github\/CODEOWNERS$/i)) {
    add(
      "security",
      "No CODEOWNERS file is visible",
      "Route sensitive paths and dependency PRs to accountable reviewers",
      "moderate",
      "codeowners"
    );
  }

  const workflowFiles = paths.filter((file) =>
    /^\.github\/workflows\/[^/]+\.ya?ml$/i.test(file)
  );
  const workflowNames = new Set(workflows.map((workflow) => workflow.name));
  if (!workflowFiles.length) {
    add(
      "ci",
      "No GitHub Actions workflow is visible",
      "Add deterministic validation for lint, tests, build, and security scanning",
      "high",
      "missing-ci"
    );
  }
  if (
    !workflowNames.has("CodeQL") &&
    !workflowNames.has("Open-source security") &&
    !hasFile(
      workflowFiles,
      /(?:codeql|code-scanning|oss-security|semgrep|trivy)\.ya?ml$/i
    )
  ) {
    add(
      "security",
      "Static security analysis workflow is not visible",
      "Add CodeQL or an open-source Semgrep, OSV, and Trivy security gate",
      "moderate",
      "static-analysis"
    );
  }
  if (
    !workflowNames.has("HawkOps dependency canary") &&
    !hasFile(workflowFiles, /hawk-canary\.ya?ml$/i)
  ) {
    add(
      "ci",
      "HawkOps dependency canary workflow is not visible",
      "Add the isolated HawkOps canary before accepting dependency updates",
      "moderate",
      "hawk-canary"
    );
  }
  if (!automationActive) {
    add(
      "ci",
      "The GitHub event workflow is not active",
      "Enable the commit-pinned HawkOps event workflow",
      "high",
      "hawk-events"
    );
  }
  if (
    workflowFiles.length &&
    !workflowFiles.some((file) =>
      /(?:ci|check|test|validate|quality)\.ya?ml$/i.test(file)
    )
  ) {
    add(
      "ci",
      "No clearly named validation or test workflow is visible",
      "Run the repository test plan on every pull request",
      "moderate",
      "test-workflow"
    );
  }
  if (!hasFile(paths, /^\.github\/dependabot\.ya?ml$/i)) {
    add(
      "dependencies",
      "No Dependabot configuration is visible",
      "Add ecosystem-specific vulnerability update coverage",
      "low",
      "dependabot-config"
    );
  }

  const codeFiles = paths.filter((file) =>
    /\.(?:cjs|cpp|cs|go|java|js|jsx|mjs|php|py|rb|rs|ts|tsx)$/i.test(file)
  );
  const testFiles = paths.filter((file) =>
    /(^|\/)(?:__tests__|tests?|specs?)(\/|$)|\.(?:spec|test)\.[^.]+$/i.test(file)
  );
  if (codeFiles.length && !testFiles.length) {
    add(
      "tests",
      `${codeFiles.length} code file(s) were found without a visible test file`,
      "Add deterministic unit and integration tests around public behavior",
      "high",
      "missing-tests"
    );
  } else if (
    codeFiles.length &&
    testFiles.length / codeFiles.length < 0.1
  ) {
    add(
      "tests",
      `${testFiles.length} test file(s) cover ${codeFiles.length} code file(s) by repository layout`,
      "Measure coverage and prioritize security-critical and migration paths",
      "moderate",
      "thin-tests"
    );
  }
  if (
    codeFiles.length &&
    !hasFile(paths, /(^|\/)(?:coverage|nyc|codecov|coveragerc|jest\.config|vitest\.config)/i)
  ) {
    add(
      "tests",
      "No coverage configuration is visible",
      "Publish coverage for changed code without treating percentage alone as correctness",
      "low",
      "coverage"
    );
  }

  const manifestGroups = [
    paths.filter((file) => /(^|\/)package\.json$/i.test(file)),
    paths.filter((file) => /(^|\/)composer\.json$/i.test(file)),
    paths.filter((file) => /(^|\/)pyproject\.toml$/i.test(file)),
    paths.filter((file) => /(^|\/)pom\.xml$/i.test(file))
  ];
  const repeatedManifestGroup = manifestGroups.find((group) => group.length > 1);
  if (repeatedManifestGroup) {
    const hasWorkspaceBoundary = hasFile(
      paths,
      /^(?:pnpm-workspace\.yaml|lerna\.json|nx\.json|turbo\.json)$/i
    );
    if (
      !hasWorkspaceBoundary ||
      !repeatedManifestGroup.every((file) => /(^|\/)package\.json$/i.test(file))
    ) {
      add(
        "architecture",
        `${repeatedManifestGroup.length} manifests from one ecosystem are visible without an explicit ownership boundary`,
        "Define workspace ownership, dependency direction, and shared build rules",
        "moderate",
        "workspace-boundary"
      );
    }
  }
  const rootCode = codeFiles.filter((file) => !file.includes("/"));
  if (
    rootCode.length >= 6 &&
    !hasFile(paths, /^(?:app|lib|packages|src)\//i)
  ) {
    add(
      "architecture",
      `${rootCode.length} code files are concentrated in the repository root`,
      "Introduce explicit module boundaries before the root becomes a coupling point",
      "low",
      "root-layout"
    );
  }

  const largeFiles = entries.filter((entry) => entry.size > 5 * 1024 * 1024);
  if (largeFiles.length) {
    add(
      "performance",
      `${largeFiles.length} tracked file(s) exceed 5 MiB`,
      "Move generated or binary artifacts to release storage and keep source clones lean",
      "high",
      "large-files"
    );
  }
  const hasGeneratedArtifacts = paths.some(
    (file) =>
      /(^|\/)(?:dist|build|coverage)\//i.test(file) ||
      file.toLowerCase().endsWith(".map")
  );
  if (hasGeneratedArtifacts) {
    add(
      "performance",
      "Generated build, coverage, or source-map artifacts appear to be tracked",
      "Ignore reproducible artifacts unless they are an intentional distribution asset",
      "low",
      "generated-artifacts"
    );
  }
  if (!hasFile(paths, /^\.gitignore$/i)) {
    add(
      "performance",
      "No .gitignore file is visible",
      "Ignore local caches, build output, logs, and credentials",
      "low",
      "gitignore"
    );
  }

  for (const [label, pattern, severity, recommendation] of [
    ["README", /(^|\/)README(?:\.[A-Za-z0-9]+)?$/i, "high", "Document purpose, setup, operation, and support"],
    ["LICENSE", /(^|\/)(?:LICEN[CS]E|COPYING)(?:\.[A-Za-z0-9]+)?$/i, "high", "Declare redistribution and contribution terms"],
    ["SECURITY.md", /(^|\/)SECURITY(?:\.[A-Za-z0-9]+)?$/i, "moderate", "Document private vulnerability reporting and supported versions"],
    ["CONTRIBUTING.md", /(^|\/)CONTRIBUTING(?:\.[A-Za-z0-9]+)?$/i, "low", "Document local checks, review rules, and contribution flow"]
  ]) {
    if (!hasFile(paths, pattern)) {
      add(
        "documentation",
        `${label} is not visible`,
        recommendation,
        severity,
        `docs-${label.toLowerCase()}`
      );
    }
  }

  if (
    detected.some((ecosystem) => ecosystem.id === "npm") &&
    dependencyAssessments.length === 0
  ) {
    add(
      "dependencies",
      "No npm package intelligence sample was available from the repository SBOM",
      "Enable the dependency graph or run a focused `/hawk explain <package>` assessment",
      "moderate",
      "dependency-sbom-unavailable"
    );
  }
  for (const assessment of dependencyAssessments) {
    if (!assessment?.available) {
      add(
        "dependencies",
        `\`${assessment?.packageName || "unknown"}\`: registry intelligence is unavailable`,
        "Retry the assessment and review registry ownership manually before updating",
        "low",
        `dependency-${assessment?.packageName || "unknown"}-unavailable`
      );
      continue;
    }
    for (const signal of assessment.signals || []) {
      if (signal.severity === "info") {
        continue;
      }
      add(
        "dependencies",
        `\`${assessment.packageName}\`: ${signal.evidence}`,
        signal.recommendation,
        signal.severity,
        `dependency-${assessment.packageName}-${signal.type}`
      );
    }
  }

  findings.sort((left, right) => {
    const severity =
      severityWeights[right.severity] - severityWeights[left.severity];
    return severity || categoryOrder.indexOf(left.category) - categoryOrder.indexOf(right.category);
  });
  const score = Math.max(
    0,
    100 -
      findings.reduce(
        (total, entry) => total + (severityWeights[entry.severity] || 0),
        0
      )
  );
  return {
    ecosystems: detected,
    findings,
    metrics: {
      codeFiles: codeFiles.length,
      languages: Object.keys(languages).length,
      largeFiles: largeFiles.length,
      testFiles: testFiles.length,
      trackedFiles: paths.length,
      workflows: workflowFiles.length
    },
    score,
    status:
      findings.some((entry) => entry.severity === "critical")
        ? "blocked"
        : findings.some((entry) =>
              ["high", "moderate"].includes(entry.severity)
            )
          ? "review"
          : "healthy"
  };
}

export function buildDoctorReport({
  branchProtection = null,
  dependencyAssessments = [],
  ecosystems = [],
  files = [],
  languages = {},
  metadata = {},
  permissions = {},
  repository,
  security = {},
  automationActive = true,
  treeTruncated = false,
  treeEntries = [],
  workflows = []
}) {
  const result = inspectRepository({
    automationActive,
    branchProtection,
    dependencyAssessments,
    ecosystems,
    files,
    languages,
    metadata,
    permissions,
    security,
    treeTruncated,
    treeEntries,
    workflows
  });
  const categoryCounts = Object.fromEntries(
    categoryOrder.map((category) => [
      category,
      result.findings.filter((entry) => entry.category === category).length
    ])
  );
  return [
    `## HawkOps doctor: \`${repository}\``,
    "",
    `**Status:** ${result.status === "healthy" ? "[SAFE] Healthy" : result.status === "blocked" ? "[BLOCKED] Critical action required" : "[REVIEW] Attention required"}`,
    `**Repository health:** **${result.score}/100**`,
    "",
    `- Ecosystems: ${ecosystemSummary(result.ecosystems)}`,
    `- GitHub event workflow: ${automationActive ? "active" : "inactive"}`,
    `- Branch protection: ${branchProtection ? "visible" : "missing or unavailable"}`,
    `- Secret scanning: ${securityFeatureStatus(security.secretScanning)}`,
    `- Dependabot alerts: ${securityFeatureStatus(security.dependabot)}`,
    `- Repository shape: **${result.metrics.trackedFiles} files / ${result.metrics.codeFiles} code / ${result.metrics.testFiles} tests / ${result.metrics.workflows} workflows**`,
    "",
    "### Findings by category",
    "",
    `| Security | CI | Tests | Dependencies | Architecture | Performance | Documentation |`,
    `| ---: | ---: | ---: | ---: | ---: | ---: | ---: |`,
    `| ${categoryCounts.security} | ${categoryCounts.ci} | ${categoryCounts.tests} | ${categoryCounts.dependencies} | ${categoryCounts.architecture} | ${categoryCounts.performance} | ${categoryCounts.documentation} |`,
    "",
    result.findings.length
      ? categoryOrder
          .flatMap((category) => {
            const entries = result.findings
              .filter((entry) => entry.category === category)
              .slice(0, 8);
            return entries.length
              ? [
                  `### ${category[0].toUpperCase()}${category.slice(1)}`,
                  "",
                  ...entries.map(
                    (entry) =>
                      `- **${entry.severity.toUpperCase()}** ${entry.evidence}. **Fix:** ${entry.recommendation}.`
                  ),
                  ""
                ]
              : [];
          })
          .join("\n")
      : "No installation or repository configuration issue was detected.",
    "",
    "_Hawk reports evidence visible to the GitHub App installation. A missing signal is never treated as proof of safety._"
  ].join("\n");
}

export function buildPreviewReport({
  packageName,
  pulls = [],
  reputation = null,
  sbom = {}
}) {
  const normalized = packageName.toLowerCase();
  const packages = (sbom.packages || []).filter((entry) =>
    String(entry.name || "").toLowerCase().includes(normalized)
  );
  const matchingPulls = pulls.filter((pull) =>
    `${pull.title || ""}\n${pull.body || ""}`.toLowerCase().includes(normalized)
  );
  const graph = summarizeSpdxGraph(sbom);
  return [
    `## HawkOps dry-run preview: \`${packageName}\``,
    "",
    "**No branch or pull request was created.**",
    "",
    `- Package found in SBOM: **${packages.length ? "yes" : "no"}**`,
    `- Existing matching update PRs: **${matchingPulls.length}**`,
    `- Dependency graph: **${graph.direct.length} direct / ${graph.transitive.length} transitive**`,
    ...(reputation?.available
      ? [
          `- Registry reputation: **${reputation.level} (${reputation.score}/100)**`,
          `- Dependency intelligence: **${reputation.verdict || "review"} (${reputation.riskScore ?? 100 - reputation.score}/100 risk)**`,
          `- Latest release: **${reputation.latest || "unknown"}**`,
          ...(reputation.replacement
            ? [`- Recommended replacement: **\`${reputation.replacement}\`**`]
            : []),
          ...(reputation.signals?.length
            ? [
                ...reputation.signals.slice(0, 5).map(
                  (signal) =>
                    `- ${signal.severity.toUpperCase()} \`${signal.type}\`: ${safeMarkdown(signal.evidence)}`
                )
              ]
            : [])
        ]
      : ["- Registry reputation: unavailable"]),
    "",
    matchingPulls.length
      ? matchingPulls
          .map(
            (pull) =>
              `- [#${pull.number} ${pull.title}](${pull.html_url || "#"})`
          )
          .join("\n")
      : "HawkOps will let Renovate calculate the exact version change during an apply run.",
    "",
    "Use `/hawk apply` to create approved dependency branches after reviewing this preview."
  ].join("\n");
}
