import {
  buildTestPlan,
  ecosystemSummary,
  summarizeSpdxGraph
} from "./dependency-graph.mjs";
import {
  classifyVulnerabilityPriority,
  evaluateLicensePolicy
} from "./supply-chain.mjs";
import {
  buildGitHubAnnotations,
  calculateExploitRisk,
  detectSemanticBreakingChanges,
  enrichVulnerabilityFindings,
  normalizeScorecard
} from "./advanced-intelligence.mjs";
import { decide, HAWK_VERDICTS } from "./decision-engine.mjs";
import { summarizeProjectMemory } from "./project-memory.mjs";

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

export function changedPackageNames(pull = {}) {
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

function mergeMemoryTests(testPlan, projectMemory = {}) {
  const memoryTests = (projectMemory.testCommands || []).map((test) => ({
    ecosystem: "repository",
    test
  }));
  const seen = new Set();
  const tests = [...testPlan.tests, ...memoryTests].filter((entry) => {
    const key = `${entry.ecosystem}:${entry.test}`;
    if (seen.has(key)) {
      return false;
    }
    seen.add(key);
    return true;
  });
  return {
    ...testPlan,
    supported: testPlan.supported || memoryTests.length > 0,
    tests
  };
}

export function assessPullRequest({
  alerts = [],
  epss = {},
  files = [],
  knownExploited = [],
  licensePolicy = { denied: [], unknown: "warn" },
  pull = {},
  projectMemory = {},
  reachabilityEvidence = {},
  sbom = {},
  scorecard = null,
  securityPolicy = {},
  semanticDiff = {}
}) {
  const text = intelligencePullText(pull);
  const type = updateType(text);
  const packages = changedPackageNames(pull);
  const graph = summarizeSpdxGraph(sbom);
  const tests = mergeMemoryTests(buildTestPlan(files), projectMemory);
  const license = evaluateLicensePolicy(sbom.packages || [], licensePolicy);
  const vulnerabilities = enrichVulnerabilityFindings({
    alerts: relevantAlerts(alerts, packages),
    epss,
    graph,
    knownExploited,
    reachabilityEvidence
  }).map((finding) => {
    const priority = classifyVulnerabilityPriority(finding.alert);
    return {
      ...finding,
      exploitRisk: calculateExploitRisk({
        baseScore: priority.score,
        epss: finding.epss?.probability,
        knownExploited: finding.alert.cisaKev,
        reachability: finding.reachability
      }),
      priority
    };
  });
  const highestVulnerability = vulnerabilities.reduce(
    (highest, item) => Math.max(highest, item.exploitRisk),
    0
  );
  const semantic = detectSemanticBreakingChanges(semanticDiff);
  const evidenceChanges = files
    .map((file) => file.filename || file)
    .filter((fileName) =>
      /^\.github\/hawk-(?:api-surface|reachability|scorecard|security-evidence)\.json$/i.test(
        String(fileName)
      )
    );
  const scorecardResult =
    scorecard && Object.keys(scorecard).length
      ? normalizeScorecard(scorecard)
      : {
          checks: [],
          highRiskChecks: [],
          score: null,
          status: "unavailable"
        };
  const breaking =
    type === "major" ||
    /\b(?:breaking changes?|migration required|incompatible)\b/i.test(text) ||
    semantic.breaking.length > 0;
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
  if (scorecardResult.score !== null && scorecardResult.score < 5) {
    riskScore = Math.max(riskScore, 75);
  } else if (scorecardResult.score !== null && scorecardResult.score < 7) {
    riskScore = Math.max(riskScore, 55);
  }
  if (!tests.supported) {
    riskScore = Math.max(riskScore, 60);
  }
  if (evidenceChanges.length) {
    riskScore = Math.max(riskScore, 70);
  }
  riskScore = clamp(riskScore);
  const deniedPackages = new Set(
    (securityPolicy.deniedPackages || []).map(String).map((entry) =>
      entry.toLowerCase()
    )
  );
  const blockedPackages = packages.filter((packageName) =>
    deniedPackages.has(packageName.toLowerCase())
  );
  const reachabilityMissing =
    securityPolicy.reachabilityRequired === true &&
    vulnerabilities.some((finding) =>
      ["unknown", "possible"].includes(finding.reachability.status)
    );
  const scorecardBlocked =
    Number.isFinite(Number(securityPolicy.scorecardMinimum)) &&
    analysisScorecardAvailable(scorecardResult) &&
    scorecardResult.score < Number(securityPolicy.scorecardMinimum);
  const maximumRiskScore = Number.isFinite(
    Number(securityPolicy.maximumRiskScore)
  )
    ? Number(securityPolicy.maximumRiskScore)
    : 100;
  const policyBlocked =
    securityPolicy.incidentMode === true ||
    blockedPackages.length > 0 ||
    riskScore > maximumRiskScore ||
    scorecardBlocked ||
    (reachabilityMissing && riskScore >= 70);
  const decision = decide({
    blockedReasons: [
      ...(license.blocked.length ? ["licence-policy"] : []),
      ...(policyBlocked ? ["repository-policy"] : [])
    ],
    reviewReasons: [
      ...(breaking ? ["breaking-change"] : []),
      ...(license.violations.length ? ["licence-review"] : []),
      ...(reachabilityMissing ? ["reachability-evidence-missing"] : []),
      ...(evidenceChanges.length ? ["security-evidence-changed"] : [])
    ],
    riskScore
  });
  const level =
    riskScore >= 90
      ? "critical"
      : riskScore >= 70
        ? "high"
        : riskScore >= 40
          ? "moderate"
          : "low";

  const findings = [
    ...semantic.breaking.map((finding) => ({
      message: `${finding.category} ${finding.name}: ${finding.change}`,
      path:
        finding.category === "database"
          ? files.find((file) =>
              /(?:migration|schema|prisma)/i.test(file.filename || file)
            )?.filename
          : undefined,
      severity: "breaking",
      title: "Semantic breaking change"
    })),
    ...vulnerabilities
      .filter(
        (finding) =>
          finding.alert.cisaKev ||
          finding.exploitRisk >= 70 ||
          finding.reachability.status === "reachable"
      )
      .map((finding) => ({
        message: [
          `${finding.packageName || "dependency"} has exploit risk ${finding.exploitRisk}/100`,
          `reachability: ${finding.reachability.status}`,
          finding.cveIds.length ? `identifiers: ${finding.cveIds.join(", ")}` : ""
        ]
          .filter(Boolean)
          .join("; "),
        path: files.find((file) =>
          /(?:package|lock|composer|requirements|pom|docker)/i.test(
            file.filename || file
          )
        )?.filename,
        severity: finding.exploitRisk >= 90 ? "breaking" : "warning",
        title: "Reachable vulnerability"
      })),
    ...license.blocked.map((finding) => ({
      blocked: true,
      message: `${finding.package}: licence ${finding.license} is blocked by policy`,
      path: files.find((file) =>
        /(?:package|lock|composer|requirements|pom)/i.test(
          file.filename || file
        )
      )?.filename,
      title: "Blocked licence"
    })),
    ...scorecardResult.highRiskChecks.map((finding) => ({
      message: `${finding.name}: ${finding.reason || `score ${finding.score}/10`}`,
      severity: "warning",
      title: "OpenSSF Scorecard weakness"
    })),
    ...blockedPackages.map((packageName) => ({
      blocked: true,
      message: `${packageName} is denied by repository policy`,
      title: "Blocked dependency"
    })),
    ...evidenceChanges.map((fileName) => ({
      message:
        "Security evidence changed in this pull request and requires protected-workflow or maintainer review",
      path: fileName,
      severity: "warning",
      title: "Security evidence changed"
    })),
    ...(riskScore > maximumRiskScore
      ? [
          {
            blocked: true,
            message: `Risk ${riskScore}/100 exceeds policy maximum ${maximumRiskScore}/100`,
            title: "Risk policy exceeded"
          }
        ]
      : [])
  ];
  const annotations = buildGitHubAnnotations({ files, findings });

  return {
    annotations,
    breaking,
    decision,
    ecosystems: tests.ecosystems,
    findings,
    graph,
    license,
    packages,
    projectMemory,
    policy: {
      blockedPackages,
      maximumRiskScore,
      reachabilityMissing,
      scorecardBlocked
    },
    evidenceChanges,
    riskLevel: level,
    riskScore,
    scorecard: scorecardResult,
    semantic,
    tests,
    updateType: type,
    verdict: decision.verdict,
    vulnerabilities
  };
}

function analysisScorecardAvailable(scorecard) {
  return scorecard.score !== null;
}

function verdictIcon(verdict) {
  return verdict === HAWK_VERDICTS.SAFE
    ? "[SAFE]"
    : verdict === HAWK_VERDICTS.REVIEW_REQUIRED
      ? "[REVIEW REQUIRED]"
      : "[BLOCKED]";
}

function listOrNone(values, formatter = (value) => value) {
  return values.length ? values.map(formatter).join("<br>") : "None detected";
}

export function escapeMarkdownText(value = "") {
  return String(value)
    .replace(/[\r\n]+/g, " ")
    .replace(/\\/g, "\\\\")
    .replace(/([`|[\]_*<>])/g, "\\$1");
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
    ({ alert, cveIds, epss, exploitRisk, priority, reachability }) =>
      `${inlineCode(alert.dependency?.package?.name || alert.security_vulnerability?.package?.name || "unknown")} - ${escapeMarkdownText(priority.severity)}, exploit risk ${exploitRisk}/100, reachability **${reachability.status}**${epss ? `, EPSS ${(epss.probability * 100).toFixed(1)}%` : ""}${cveIds.length ? `, ${cveIds.map(inlineCode).join(" ")}` : ""}`
  );
  const semanticRows = analysis.semantic.breaking.map(
    (finding) =>
      `${inlineCode(finding.category)} ${inlineCode(finding.name)} - ${escapeMarkdownText(finding.change)}`
  );
  const memory = summarizeProjectMemory(analysis.projectMemory);
  const reviewers =
    analysis.verdict === HAWK_VERDICTS.BLOCKED
      ? "Security reviewer and repository administrator"
      : memory.reviewers;
  const decisionReasons = [
    ...(analysis.decision.blockedReasons || []),
    ...(analysis.decision.reviewReasons || [])
  ];

  return [
    prCommentMarker,
    `## ${verdictIcon(analysis.verdict)} HawkOps PR Check: ${analysis.verdict}`,
    "",
    `HawkOps assessed [#${Number(pull.number)} ${escapeMarkdownText(pull.title)}](${pullUrl(pull.html_url)}) using pull request metadata, the repository SBOM, visible security alerts, and repository policy.`,
    "",
    "| Signal | Result |",
    "| --- | --- |",
    `| Risk | **${analysis.riskLevel} (${analysis.riskScore}/100)** |`,
    `| Update | **${analysis.updateType}**${analysis.breaking ? " - breaking-change signal detected" : ""} |`,
    `| Ecosystems | ${ecosystemSummary(analysis.ecosystems)} |`,
    `| Dependency graph | ${analysis.graph.direct.length} direct, ${analysis.graph.transitive.length} transitive, ${analysis.graph.unknown.length} unclassified |`,
    `| Licences | ${analysis.license.compliant ? "Policy compliant" : "Policy blocked"}; ${analysis.license.unknown} unknown |`,
    `| Vulnerabilities | ${analysis.vulnerabilities.length} relevant alert(s); reachability and exploit evidence included when available |`,
    `| Semantic compatibility | ${analysis.semantic.breaking.length ? `${analysis.semantic.breaking.length} breaking signal(s)` : "No breaking surface change detected"} |`,
    `| OpenSSF Scorecard | ${analysis.scorecard.score === null ? "Evidence unavailable" : `${analysis.scorecard.score}/10 (${analysis.scorecard.status})`} |`,
    `| Policy gate | max risk ${analysis.policy.maximumRiskScore}/100; ${analysis.policy.blockedPackages.length ? `${analysis.policy.blockedPackages.length} blocked package(s)` : "package allowlist passed"} |`,
    `| Clear decision | **${analysis.verdict}**${decisionReasons.length ? ` - ${decisionReasons.map(inlineCode).join(", ")}` : " - all available gates passed"} |`,
    `| Project memory | ${memory.history}; **${memory.confidence} confidence** |`,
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
    `**Semantic breaking changes**<br>${listOrNone(semanticRows)}`,
    "",
    "</details>",
    "",
    "<details><summary><strong>Repository-specific memory</strong></summary>",
    "",
    `**Accepted conventions:** ${escapeMarkdownText(memory.conventions)}`,
    "",
    `**Learned test commands:** ${escapeMarkdownText(memory.tests)}`,
    "",
    `**Historical reviewers:** ${escapeMarkdownText(memory.reviewers)}`,
    "",
    `**Recent accepted changes:** ${escapeMarkdownText(memory.accepted)}`,
    "",
    "</details>",
    "",
    `**Required reviewers:** ${reviewers}`,
    "",
    "**Rollback plan:** revert this pull request or run `/hawk rollback <PR number>` from the HawkOps Dependency Dashboard after merge.",
    "",
    "_Hawk never treats missing evidence as proof of safety. Repository CI and human review remain authoritative._",
    "",
    auditMarker
  ]
    .filter((line) => line !== "")
    .join("\n");
}

export function buildCheckRun(analysis) {
  return {
    conclusion: analysis.decision.conclusion,
    name: "HawkOps PR Check",
    output: {
      annotations: analysis.annotations || [],
      summary: [
        `Verdict: ${analysis.verdict}`,
        `Risk: ${analysis.riskLevel} (${analysis.riskScore}/100)`,
        `Update type: ${analysis.updateType}`,
        `Licences blocked: ${analysis.license.blocked.length}`,
        `Relevant vulnerabilities: ${analysis.vulnerabilities.length}`,
        `Semantic breaking signals: ${analysis.semantic.breaking.length}`,
        `OpenSSF Scorecard: ${analysis.scorecard.score === null ? "unavailable" : `${analysis.scorecard.score}/10`}`,
        `Dependency graph: ${analysis.graph.direct.length} direct / ${analysis.graph.transitive.length} transitive`,
        `Project memory: ${analysis.projectMemory.mergedPullsAnalyzed || 0} merged PR(s), ${analysis.projectMemory.confidence || "low"} confidence`,
        `Decision reasons: ${[...(analysis.decision.blockedReasons || []), ...(analysis.decision.reviewReasons || [])].join(", ") || "all available gates passed"}`
      ].join("\n"),
      title: `${analysis.verdict}: dependency risk ${analysis.riskScore}/100`
    },
    status: "completed"
  };
}
