import {
  buildTestPlan,
  ecosystemSummary,
  summarizeSpdxGraph
} from "./dependency-graph.mjs";
import {
  classifyVulnerabilityPriority,
  evaluateLicensePolicy
} from "./supply-chain.mjs";

export const prCommentMarker = "<!-- hawk-pr-intelligence:v1 -->";

function labels(pull = {}) {
  return (pull.labels || []).map((label) =>
    String(typeof label === "string" ? label : label?.name || "")
  );
}

function updateType(text = "") {
  const normalized = String(text).replace(/\bnon[-\s]?major\b/gi, "");
  if (/\b(?:major|breaking(?:\s+change)?|migration required)\b/i.test(normalized)) {
    return "major";
  }
  if (/\bminor\b/i.test(normalized)) {
    return "minor";
  }
  if (/\b(?:patch|pin|digest|lock[\s-]?file)\b/i.test(normalized)) {
    return "patch";
  }
  return "unknown";
}

function intelligencePullText(pull = {}) {
  return [pull.title, pull.body, ...labels(pull)].filter(Boolean).join("\n");
}

function changedPackageNames(pull = {}) {
  const values = new Set();
  const title = String(pull.title || "");
  for (const match of title.matchAll(
    /(?:update|replace|bump)\s+(?:dependency\s+)?((?:@[A-Za-z0-9_.-]+\/)?[A-Za-z0-9_.:\/-]+)/gi
  )) {
    values.add(match[1].toLowerCase());
  }
  return [...values];
}

function relevantAlerts(alerts, packages) {
  if (!packages.length) {
    return [];
  }
  const packageSet = new Set(packages);
  return (alerts || []).filter((alert) =>
    packageSet.has(
      String(
        alert.dependency?.package?.name ||
          alert.security_vulnerability?.package?.name ||
          ""
      ).toLowerCase()
    )
  );
}

function clamp(value) {
  return Math.max(0, Math.min(100, Math.round(value)));
}

export function assessPullRequest({
  alerts = [],
  files = [],
  licensePolicy = { denied: [], unknown: "warn" },
  pull = {},
  sbom = {}
}) {
  const text = intelligencePullText(pull);
  const type = updateType(text);
  const packages = changedPackageNames(pull);
  const graph = summarizeSpdxGraph(sbom);
  const tests = buildTestPlan(files);
  const license = evaluateLicensePolicy(sbom.packages || [], licensePolicy);
  const vulnerabilities = relevantAlerts(alerts, packages).map((alert) => ({
    alert,
    priority: classifyVulnerabilityPriority(alert)
  }));
  const highestVulnerability = vulnerabilities.reduce(
    (highest, item) => Math.max(highest, item.priority.score),
    0
  );
  const breaking =
    type === "major" ||
    /\b(?:breaking changes?|migration required|incompatible)\b/i.test(text);
  const explicitScore = labels(pull)
    .map((label) => Number(label.match(/^risk-score:(\d{1,3})$/i)?.[1]))
    .filter(Number.isFinite);
  const typeScore = {
    major: 82,
    minor: 48,
    patch: 24,
    unknown: 55
  }[type];
  let riskScore = explicitScore.length ? Math.max(...explicitScore) : typeScore;
  if (breaking) {
    riskScore = Math.max(riskScore, 85);
  }
  if (license.blocked.length) {
    riskScore = 100;
  } else if (license.violations.length) {
    riskScore = Math.max(riskScore, 65);
  }
  if (highestVulnerability) {
    riskScore = Math.max(riskScore, highestVulnerability);
  }
  if (!tests.supported) {
    riskScore = Math.max(riskScore, 60);
  }
  riskScore = clamp(riskScore);
  const verdict =
    license.blocked.length || riskScore >= 90
      ? "Blocked"
      : riskScore >= 55 || breaking || license.violations.length
        ? "Review"
        : "Safe";
  const level =
    riskScore >= 90
      ? "critical"
      : riskScore >= 70
        ? "high"
        : riskScore >= 40
          ? "moderate"
          : "low";

  return {
    breaking,
    ecosystems: tests.ecosystems,
    graph,
    license,
    packages,
    riskLevel: level,
    riskScore,
    tests,
    updateType: type,
    verdict,
    vulnerabilities
  };
}

function verdictIcon(verdict) {
  return verdict === "Safe"
    ? "[SAFE]"
    : verdict === "Review"
      ? "[REVIEW]"
      : "[BLOCKED]";
}

function listOrNone(values, formatter = (value) => value) {
  return values.length ? values.map(formatter).join("<br>") : "None detected";
}

export function escapeMarkdownText(value = "") {
  return String(value)
    .replace(/[\r\n]+/g, " ")
    .replace(/\\/g, "\\\\")
    .replace(/([\[\]_*<>])/g, "\\$1");
}

function inlineCode(value = "") {
  return `\`${String(value).replace(/[\r\n`]+/g, " ")}\``;
}

function pullUrl(value = "") {
  const url = String(value);
  return /^https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/pull\/\d+(?:[/?#].*)?$/.test(
    url
  )
    ? url
    : "#";
}

export function renderPullRequestComment({
  analysis,
  auditMarker = "",
  pull
}) {
  const tests = analysis.tests.tests.map(
    (entry) =>
      `${inlineCode(entry.ecosystem)}: ${escapeMarkdownText(entry.test)}`
  );
  const licenseViolations = analysis.license.violations.map(
    (violation) =>
      `${inlineCode(violation.package)} - ${escapeMarkdownText(violation.license)} (${escapeMarkdownText(violation.action)})`
  );
  const vulnerabilityRows = analysis.vulnerabilities.map(
    ({ alert, priority }) =>
      `${inlineCode(alert.dependency?.package?.name || alert.security_vulnerability?.package?.name || "unknown")} - ${escapeMarkdownText(priority.severity)}, score ${priority.score}/100`
  );
  const reviewers =
    analysis.verdict === "Safe"
      ? "Repository owners"
      : analysis.verdict === "Review"
        ? "Repository owners and dependency maintainers"
        : "Security reviewer and repository administrator";

  return [
    prCommentMarker,
    `## ${verdictIcon(analysis.verdict)} Hawk PR Check: ${analysis.verdict}`,
    "",
    `Hawk assessed [#${Number(pull.number)} ${escapeMarkdownText(pull.title)}](${pullUrl(pull.html_url)}) using pull request metadata, the repository SBOM, visible security alerts, and repository policy.`,
    "",
    "| Signal | Result |",
    "| --- | --- |",
    `| Risk | **${analysis.riskLevel} (${analysis.riskScore}/100)** |`,
    `| Update | **${analysis.updateType}**${analysis.breaking ? " - breaking-change signal detected" : ""} |`,
    `| Ecosystems | ${ecosystemSummary(analysis.ecosystems)} |`,
    `| Dependency graph | ${analysis.graph.direct.length} direct, ${analysis.graph.transitive.length} transitive, ${analysis.graph.unknown.length} unclassified |`,
    `| Licences | ${analysis.license.compliant ? "Policy compliant" : "Policy blocked"}; ${analysis.license.unknown} unknown |`,
    `| Vulnerabilities | ${analysis.vulnerabilities.length} relevant visible alert(s) |`,
    "",
    "<details><summary><strong>Required tests</strong></summary>",
    "",
    listOrNone(tests, (value) => `- ${value}`),
    "",
    "</details>",
    "",
    "<details><summary><strong>Licences and vulnerabilities</strong></summary>",
    "",
    `**Licence findings**<br>${listOrNone(licenseViolations)}`,
    "",
    `**Security findings**<br>${listOrNone(vulnerabilityRows)}`,
    "",
    "</details>",
    "",
    `**Required reviewers:** ${reviewers}`,
    "",
    "**Rollback plan:** revert this pull request or run `/hawk rollback <PR number>` from the Hawk Dependency Dashboard after merge.",
    "",
    "_Hawk never treats missing evidence as proof of safety. Repository CI and human review remain authoritative._",
    "",
    auditMarker
  ]
    .filter((line) => line !== "")
    .join("\n");
}

export function buildCheckRun(analysis) {
  const conclusion =
    analysis.verdict === "Blocked"
      ? "failure"
      : analysis.verdict === "Review"
        ? "neutral"
        : "success";
  return {
    conclusion,
    name: "Hawk PR Check",
    output: {
      summary: [
        `Verdict: ${analysis.verdict}`,
        `Risk: ${analysis.riskLevel} (${analysis.riskScore}/100)`,
        `Update type: ${analysis.updateType}`,
        `Licences blocked: ${analysis.license.blocked.length}`,
        `Relevant vulnerabilities: ${analysis.vulnerabilities.length}`,
        `Dependency graph: ${analysis.graph.direct.length} direct / ${analysis.graph.transitive.length} transitive`
      ].join("\n"),
      title: `${analysis.verdict}: dependency risk ${analysis.riskScore}/100`
    },
    status: "completed"
  };
}
