import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import {
  loadPolicyProfiles,
  normalizeRepositoryPolicy
} from "./policy-profiles.mjs";
import {
  classifyVulnerabilityPriority,
  evaluateLicensePolicy
} from "./supply-chain.mjs";
import {
  calculateWeeklyPerformance,
  renderWeeklyPerformance
} from "./performance-metrics.mjs";

const apiVersion = "2022-11-28";
const dashboardTitles = new Set([
  "HawkOps Dependency Dashboard",
  "Cybrense Maintainer Dashboard"
]);
const reportTitle = "HawkOps Organization Dependency Health";
const excludedRepositories = new Set([".github", "HawkOps", "cybrense-maintainer"]);
const defaultStalePullRequestDays = 14;
const securitySlaHours = {
  critical: 24,
  high: 72,
  medium: 168,
  low: 720,
  unknown: 168
};
const governanceChecks = [
  {
    key: "branchProtection",
    label: "default branch protection",
    weight: 25
  },
  { key: "ci", label: "CI workflow", weight: 20 },
  { key: "codeowners", label: "CODEOWNERS", weight: 15 },
  { key: "securityPolicy", label: "security policy", weight: 15 },
  { key: "dependencyPolicy", label: "central Renovate policy", weight: 10 },
  { key: "license", label: "recognized license", weight: 10 },
  { key: "contributing", label: "contributing guide", weight: 5 }
];
const failedCheckConclusions = new Set([
  "action_required",
  "cancelled",
  "failure",
  "startup_failure",
  "stale",
  "timed_out"
]);
const riskRanks = {
  Critical: 4,
  High: 3,
  Moderate: 2,
  Low: 1,
  Healthy: 0
};

function escapeCell(value) {
  return String(value).replaceAll("|", "\\|").replaceAll("\n", " ");
}

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function csvCell(value) {
  const text = String(value ?? "");
  return `"${text.replaceAll('"', '""')}"`;
}

function normalizeAlertSeverity(alert) {
  const severity = String(
    alert.security_advisory?.severity ||
      alert.security_vulnerability?.severity ||
      ""
  ).toLowerCase();
  return severity === "moderate"
    ? "medium"
    : Object.hasOwn(securitySlaHours, severity)
      ? severity
      : "unknown";
}

export function classifyPullChecks(checkRuns = [], statuses = []) {
  const hasChecks = checkRuns.length > 0 || statuses.length > 0;
  const hasFailure =
    checkRuns.some((check) => failedCheckConclusions.has(check.conclusion)) ||
    statuses.some((status) => ["error", "failure"].includes(status.state));
  if (hasFailure) {
    return "failed";
  }

  const hasPending =
    checkRuns.some(
      (check) =>
        check.status !== "completed" ||
        (!check.conclusion && check.status !== "completed")
    ) || statuses.some((status) => status.state === "pending");
  if (hasPending) {
    return "pending";
  }

  return hasChecks ? "passing" : "none";
}

export function countAlertSeverities(alerts = []) {
  return alerts.reduce(
    (counts, alert) => {
      counts[normalizeAlertSeverity(alert)] += 1;
      return counts;
    },
    { critical: 0, high: 0, medium: 0, low: 0, unknown: 0 }
  );
}

export function evaluateSecuritySla(alerts = [], now = Date.now()) {
  return alerts.reduce(
    (result, alert) => {
      const severity = normalizeAlertSeverity(alert);
      const createdAt = Date.parse(alert.created_at || "");
      const ageHours = Number.isFinite(createdAt)
        ? Math.max(0, Math.floor((now - createdAt) / 3_600_000))
        : 0;
      result.oldestAgeHours = Math.max(result.oldestAgeHours, ageHours);
      if (ageHours > securitySlaHours[severity]) {
        result.total += 1;
        result.bySeverity[severity] += 1;
      }
      return result;
    },
    {
      bySeverity: { critical: 0, high: 0, medium: 0, low: 0, unknown: 0 },
      oldestAgeHours: 0,
      total: 0
    }
  );
}

export function scoreGovernance(governance = {}) {
  let earnedWeight = 0;
  let knownWeight = 0;
  const gaps = [];
  const unknown = [];

  for (const check of governanceChecks) {
    const value = governance[check.key];
    if (value === null || value === undefined) {
      unknown.push(check.label);
      continue;
    }
    knownWeight += check.weight;
    if (value) {
      earnedWeight += check.weight;
    } else {
      gaps.push(check.label);
    }
  }

  return {
    gaps,
    score: knownWeight ? Math.round((earnedWeight / knownWeight) * 100) : null,
    unknown
  };
}

export function contentUsesCentralPolicy(value = "") {
  return [
    "github>MrBoodj011/HawkOps",
    "github>Cybrense-IT-Services/cybrense-maintainer",
    "Managed by HawkOps dependency automation"
  ].some((preset) =>
    String(value).includes(preset)
  );
}

export function assessRepository(repository) {
  const security = repository.securityBreakdown || {
    critical: 0,
    high: 0,
    medium: 0,
    low: 0,
    unknown: 0
  };
  const reasons = [];
  let level = "Healthy";
  let penalty = 0;

  function addRisk(nextLevel, reason, points) {
    reasons.push(reason);
    penalty += points;
    if (riskRanks[nextLevel] > riskRanks[level]) {
      level = nextLevel;
    }
  }

  if (repository.inspectionError) {
    addRisk("Critical", "Repository inspection failed", 45);
  }
  if (security.critical > 0) {
    addRisk(
      "Critical",
      `${security.critical} critical security alert${security.critical === 1 ? "" : "s"}`,
      Math.min(50, security.critical * 35)
    );
  }
  if (security.high > 0) {
    addRisk(
      "High",
      `${security.high} high security alert${security.high === 1 ? "" : "s"}`,
      Math.min(35, security.high * 20)
    );
  }
  if ((repository.failedUpdatePulls ?? 0) > 0) {
    addRisk(
      "High",
      `${repository.failedUpdatePulls} update PR${repository.failedUpdatePulls === 1 ? "" : "s"} with failed checks`,
      Math.min(30, repository.failedUpdatePulls * 15)
    );
  }
  const overdueSecurity = repository.securitySla?.bySeverity || {};
  if ((overdueSecurity.critical ?? 0) > 0) {
    addRisk(
      "Critical",
      `${overdueSecurity.critical} critical security SLA breach${overdueSecurity.critical === 1 ? "" : "es"}`,
      Math.min(35, overdueSecurity.critical * 25)
    );
  }
  if ((overdueSecurity.high ?? 0) > 0) {
    addRisk(
      "High",
      `${overdueSecurity.high} high security SLA breach${overdueSecurity.high === 1 ? "" : "es"}`,
      Math.min(25, overdueSecurity.high * 15)
    );
  }
  if (security.medium > 0) {
    addRisk(
      "Moderate",
      `${security.medium} medium security alert${security.medium === 1 ? "" : "s"}`,
      Math.min(20, security.medium * 8)
    );
  }
  if ((repository.staleUpdatePulls ?? 0) > 0) {
    addRisk(
      "Moderate",
      `${repository.staleUpdatePulls} stale update PR${repository.staleUpdatePulls === 1 ? "" : "s"}`,
      Math.min(20, repository.staleUpdatePulls * 8)
    );
  }
  if (repository.dashboardRequired !== false && !repository.dashboardUrl) {
    addRisk("Moderate", "Dependency Dashboard missing", 10);
  }
  if ((repository.sbom?.blockedLicenses ?? 0) > 0) {
    addRisk(
      "High",
      `${repository.sbom.blockedLicenses} package license policy violation${repository.sbom.blockedLicenses === 1 ? "" : "s"}`,
      Math.min(30, repository.sbom.blockedLicenses * 15)
    );
  }
  if (repository.policyValid === false) {
    addRisk("High", "Repository HawkOps policy is invalid", 20);
  }
  if (
    (repository.securityAlerts ?? 0) > 0 &&
    (repository.governance?.codeql === false ||
      repository.governance?.secretScanning === false)
  ) {
    addRisk(
      "Moderate",
      "Open vulnerability alerts are not covered by all code and secret scanning controls",
      10
    );
  }
  if ((repository.pendingUpdatePulls ?? 0) > 0) {
    addRisk(
      "Low",
      `${repository.pendingUpdatePulls} update PR${repository.pendingUpdatePulls === 1 ? "" : "s"} with pending checks`,
      Math.min(10, repository.pendingUpdatePulls * 3)
    );
  }
  if (repository.securityAlerts === null) {
    addRisk("Low", "Dependabot alert visibility unavailable", 4);
  }
  const governance = scoreGovernance(repository.governance);
  if (governance.score !== null && governance.score < 50) {
    addRisk(
      "Moderate",
      `Governance score ${governance.score}/100: ${governance.gaps.join(", ")}`,
      15
    );
  } else if (governance.score !== null && governance.score < 75) {
    addRisk(
      "Low",
      `Governance score ${governance.score}/100: ${governance.gaps.join(", ")}`,
      8
    );
  }
  if ((repository.openUpdatePulls ?? 0) > 0 && reasons.length === 0) {
    addRisk("Low", "Dependency updates awaiting review", 2);
  }

  return {
    level,
    reasons,
    score: Math.max(0, 100 - penalty)
  };
}

export function calculateOrganizationScore(repositories) {
  if (!repositories.length) {
    return 100;
  }
  const total = repositories.reduce(
    (score, repository) => score + assessRepository(repository).score,
    0
  );
  return Math.round(total / repositories.length);
}

export function calculateGovernanceScore(repositories) {
  const scores = repositories
    .map((repository) => scoreGovernance(repository.governance).score)
    .filter((score) => score !== null);
  if (!scores.length) {
    return null;
  }
  return Math.round(scores.reduce((total, score) => total + score, 0) / scores.length);
}

export function parseNextLink(linkHeader) {
  if (!linkHeader) {
    return null;
  }

  for (const part of linkHeader.split(",")) {
    const match = part.match(/<https:\/\/api\.github\.com([^>]+)>;\s*rel="([^"]+)"/);
    if (match?.[2] === "next") {
      return match[1];
    }
  }
  return null;
}

function repositoryStatus(repository) {
  return assessRepository(repository).level;
}

function createActionQueue(repositories) {
  return repositories
    .map((repository) => ({
      repository,
      risk: assessRepository(repository)
    }))
    .filter(({ risk }) => riskRanks[risk.level] >= riskRanks.Moderate)
    .sort(
      (left, right) =>
        riskRanks[right.risk.level] - riskRanks[left.risk.level] ||
        left.risk.score - right.risk.score ||
        left.repository.name.localeCompare(right.repository.name)
    );
}

export function summarize(repositories) {
  const summary = repositories.reduce(
    (summary, repository) => {
      summary.repositories += 1;
      summary.dashboards += repository.dashboardUrl ? 1 : 0;
      summary.openDashboards += repository.dashboardState === "open" ? 1 : 0;
      summary.closedDashboards += repository.dashboardState === "closed" ? 1 : 0;
      summary.openUpdatePulls += repository.openUpdatePulls;
      summary.failedUpdatePulls += repository.failedUpdatePulls ?? 0;
      summary.pendingUpdatePulls += repository.pendingUpdatePulls ?? 0;
      summary.staleUpdatePulls += repository.staleUpdatePulls ?? 0;
      summary.overdueSecurityAlerts += repository.securitySla?.total ?? 0;
      if (repository.sbom?.available) {
        summary.sbomRepositories += 1;
        summary.trackedPackages += repository.sbom.packageCount ?? 0;
        summary.unknownPackageLicenses += repository.sbom.unknownLicenses ?? 0;
        summary.blockedPackageLicenses += repository.sbom.blockedLicenses ?? 0;
      }
      if (repository.governance?.codeql === true) {
        summary.codeqlRepositories += 1;
      }
      if (repository.governance?.canary === true) {
        summary.canaryRepositories += 1;
      }
      if (repository.governance?.secretScanning === true) {
        summary.secretScanningRepositories += 1;
      } else if (repository.governance?.secretScanning === null) {
        summary.secretScanningUnknown += 1;
      }
      if (repository.securityAlerts === null) {
        summary.securityUnknown += 1;
      } else {
        summary.securityAlerts += repository.securityAlerts;
        summary.criticalSecurityAlerts +=
          repository.securityBreakdown?.critical ?? 0;
        summary.highSecurityAlerts += repository.securityBreakdown?.high ?? 0;
      }
      if (
        (repository.securityAlerts ?? 0) > 0 &&
        (repository.governance?.codeql === false ||
          repository.governance?.secretScanning === false)
      ) {
        summary.securityControlGaps += 1;
      }
      if (repository.securityPriority?.level === "critical") {
        summary.criticalPriorityRepositories += 1;
      }
      if (repository.inspectionError) {
        summary.inspectionErrors += 1;
      }
      const risk = assessRepository(repository);
      if (riskRanks[risk.level] >= riskRanks.High) {
        summary.highRiskRepositories += 1;
      }
      const governance = scoreGovernance(repository.governance);
      if (governance.score !== null && governance.score < 75) {
        summary.governanceAttention += 1;
      }
      return summary;
    },
    {
      repositories: 0,
      dashboards: 0,
      openDashboards: 0,
      closedDashboards: 0,
      openUpdatePulls: 0,
      failedUpdatePulls: 0,
      pendingUpdatePulls: 0,
      staleUpdatePulls: 0,
      overdueSecurityAlerts: 0,
      sbomRepositories: 0,
      codeqlRepositories: 0,
      canaryRepositories: 0,
      secretScanningRepositories: 0,
      secretScanningUnknown: 0,
      trackedPackages: 0,
      unknownPackageLicenses: 0,
      blockedPackageLicenses: 0,
      criticalPriorityRepositories: 0,
      securityAlerts: 0,
      criticalSecurityAlerts: 0,
      highSecurityAlerts: 0,
      securityUnknown: 0,
      securityControlGaps: 0,
      highRiskRepositories: 0,
      governanceAttention: 0,
      inspectionErrors: 0
    }
  );
  summary.maintenanceScore = calculateOrganizationScore(repositories);
  summary.governanceScore = calculateGovernanceScore(repositories);
  return summary;
}

export function buildMarkdown({
  generatedAt,
  mode,
  organization,
  outcome,
  repositories,
  runUrl
}) {
  const summary = summarize(repositories);
  const performance = calculateWeeklyPerformance(repositories);
  const actionQueue = createActionQueue(repositories);
  const rows = [...repositories]
    .sort((left, right) => left.name.localeCompare(right.name))
    .map((repository) => {
      const dashboard = repository.dashboardUrl
        ? repository.dashboardState === "closed"
          ? `[Closed / up to date](${repository.dashboardUrl})`
          : `[Open](${repository.dashboardUrl})`
        : "Missing";
      const security =
        repository.securityAlerts === null
          ? "N/A"
          : repository.securityAlerts === 0
            ? "0"
            : [
                `C:${repository.securityBreakdown?.critical ?? 0}`,
                `H:${repository.securityBreakdown?.high ?? 0}`,
                `M:${repository.securityBreakdown?.medium ?? 0}`,
                `L:${repository.securityBreakdown?.low ?? 0}`
              ].join(" ");
      const checks = [
        `F:${repository.failedUpdatePulls ?? 0}`,
        `P:${repository.pendingUpdatePulls ?? 0}`
      ].join(" ");
      const governance = scoreGovernance(repository.governance);
      const sbom = repository.sbom?.available
        ? `${repository.sbom.packageCount}/${repository.sbom.unknownLicenses}/${repository.sbom.blockedLicenses ?? 0}`
        : repository.sbom?.available === false
          ? "Off"
          : "N/A";
      return [
        `[${escapeCell(repository.name)}](${repository.url})`,
        repositoryStatus(repository),
        assessRepository(repository).score,
        governance.score === null ? "N/A" : governance.score,
        repository.openUpdatePulls,
        checks,
        repository.staleUpdatePulls ?? 0,
        repository.securitySla?.total ?? 0,
        security,
        sbom,
        dashboard
      ]
        .map(escapeCell)
        .join(" | ");
    });

  return `# ${reportTitle}

Central dependency-maintenance status for \`${organization}\`.

## Executive summary

| Metric | Value |
| --- | ---: |
| Organization health score | ${summary.maintenanceScore}/100 |
| Governance score | ${summary.governanceScore === null ? "N/A" : `${summary.governanceScore}/100`} |
| Managed repositories | ${summary.repositories} |
| High-risk repositories | ${summary.highRiskRepositories} |
| Repositories needing governance attention | ${summary.governanceAttention} |
| Dependency dashboards | ${summary.dashboards} |
| Open dashboards | ${summary.openDashboards} |
| Closed / up-to-date dashboards | ${summary.closedDashboards} |
| Open maintainer pull requests | ${summary.openUpdatePulls} |
| Pull requests with failed checks | ${summary.failedUpdatePulls} |
| Pull requests with pending checks | ${summary.pendingUpdatePulls} |
| Stale pull requests | ${summary.staleUpdatePulls} |
| Open Dependabot alerts | ${summary.securityAlerts} |
| Critical / high security alerts | ${summary.criticalSecurityAlerts} / ${summary.highSecurityAlerts} |
| Critical-priority repositories | ${summary.criticalPriorityRepositories} |
| Repositories with security control gaps | ${summary.securityControlGaps} |
| Security alerts outside SLA | ${summary.overdueSecurityAlerts} |
| Repositories with SPDX SBOM | ${summary.sbomRepositories} |
| Tracked packages / unknown licenses | ${summary.trackedPackages} / ${summary.unknownPackageLicenses} |
| Blocked package license violations | ${summary.blockedPackageLicenses} |
| Repositories with static security analysis | ${summary.codeqlRepositories} |
| Repositories with secret scanning enabled | ${summary.secretScanningRepositories} |
| Repositories with unknown secret-scanning visibility | ${summary.secretScanningUnknown} |
| Repositories with HawkOps dependency canary | ${summary.canaryRepositories} |
| Repositories without alert visibility | ${summary.securityUnknown} |
| Repository inspection errors | ${summary.inspectionErrors} |
| Renovate outcome | ${escapeCell(outcome)} |
| Run mode | ${escapeCell(mode)} |

${renderWeeklyPerformance(performance)}

## Priority queue

${
  actionQueue.length
    ? `| Priority | Repository | Score | Action required |
| --- | --- | ---: | --- |
${actionQueue
  .map(
    ({ repository, risk }) =>
      `| ${risk.level} | [${escapeCell(repository.name)}](${repository.url}) | ${risk.score}/100 | ${escapeCell(risk.reasons.join("; "))} |`
  )
  .join("\n")}`
    : "No repositories currently require moderate, high, or critical maintenance action."
}

## Repository status

| Repository | Risk | Score | Governance | Update PRs | Checks | Stale | SLA | Security | SBOM | Dashboard |
| --- | --- | ---: | ---: | ---: | --- | ---: | ---: | --- | --- | --- |
${rows.map((row) => `| ${row} |`).join("\n")}

## Operating notes

- Major dependency versions require explicit approval in the repository dashboard.
- Lockfile maintenance and pinned GitHub Action digest updates may auto-merge only after repository checks pass.
- New package releases must pass a three-day stability window.
- Pull requests are considered stale after ${process.env.STALE_PR_DAYS || defaultStalePullRequestDays} days.
- Security SLAs are 24 hours for critical, 72 hours for high, 7 days for medium, and 30 days for low alerts.
- Governance checks cover branch protection, CI, CODEOWNERS, security policy, dependency policy, license, and contribution guidance.
- SBOM summary uses tracked package count, unknown licenses, and blocked license-policy violations.
- Check summary uses \`F\` for failed and \`P\` for pending.
- Security summary uses critical, high, medium, and low severity counts.
- \`N/A\` means Dependabot alert data is unavailable for that repository, not that zero alerts exist.

[Open workflow run](${runUrl})

Last generated: \`${generatedAt}\`
`;
}

export function buildCsv(repositories) {
  const header = [
    "Repository",
    "Risk",
    "Health score",
    "Governance score",
    "Open update PRs",
    "Failed checks",
    "Pending checks",
    "Stale PRs",
    "Open security alerts",
    "Security SLA breaches",
    "SBOM packages",
    "Unknown package licenses",
    "Blocked package licenses",
    "Policy profile",
    "Dashboard"
  ];
  const rows = [...repositories]
    .sort((left, right) => left.name.localeCompare(right.name))
    .map((repository) => {
      const governance = scoreGovernance(repository.governance);
      const risk = assessRepository(repository);
      return [
        repository.name,
        risk.level,
        risk.score,
        governance.score ?? "N/A",
        repository.openUpdatePulls,
        repository.failedUpdatePulls ?? 0,
        repository.pendingUpdatePulls ?? 0,
        repository.staleUpdatePulls ?? 0,
        repository.securityAlerts ?? "N/A",
        repository.securitySla?.total ?? 0,
        repository.sbom?.available ? repository.sbom.packageCount : "N/A",
        repository.sbom?.available ? repository.sbom.unknownLicenses : "N/A",
        repository.sbom?.available ? repository.sbom.blockedLicenses ?? 0 : "N/A",
        repository.policyProfile ?? "N/A",
        repository.dashboardUrl || ""
      ];
    });

  return [header, ...rows]
    .map((row) => row.map(csvCell).join(","))
    .join("\n")
    .concat("\n");
}

export function buildHtmlReport({
  generatedAt,
  mode,
  organization,
  outcome,
  repositories,
  runUrl
}) {
  const summary = summarize(repositories);
  const actionQueue = createActionQueue(repositories);
  const priorityRows = actionQueue.length
    ? actionQueue
        .map(
          ({ repository, risk }) => `<tr>
            <td><span class="risk risk-${risk.level.toLowerCase()}">${escapeHtml(risk.level)}</span></td>
            <td><a href="${escapeHtml(repository.url)}">${escapeHtml(repository.name)}</a></td>
            <td class="numeric">${risk.score}</td>
            <td>${escapeHtml(risk.reasons.join("; "))}</td>
          </tr>`
        )
        .join("")
    : `<tr><td colspan="4" class="empty">No moderate, high, or critical maintenance actions are open.</td></tr>`;
  const repositoryRows = [...repositories]
    .sort((left, right) => left.name.localeCompare(right.name))
    .map((repository) => {
      const risk = assessRepository(repository);
      const governance = scoreGovernance(repository.governance);
      const dashboard = repository.dashboardUrl
        ? `<a href="${escapeHtml(repository.dashboardUrl)}">${repository.dashboardState === "closed" ? "Up to date" : "Open"}</a>`
        : "Missing";
      return `<tr>
        <td><a href="${escapeHtml(repository.url)}">${escapeHtml(repository.name)}</a></td>
        <td><span class="risk risk-${risk.level.toLowerCase()}">${escapeHtml(risk.level)}</span></td>
        <td class="numeric">${risk.score}</td>
        <td class="numeric">${governance.score ?? "N/A"}</td>
        <td class="numeric">${repository.openUpdatePulls}</td>
        <td class="numeric">${repository.failedUpdatePulls ?? 0}/${repository.pendingUpdatePulls ?? 0}</td>
        <td class="numeric">${repository.staleUpdatePulls ?? 0}</td>
        <td class="numeric">${repository.securityAlerts ?? "N/A"}</td>
        <td class="numeric">${repository.securitySla?.total ?? 0}</td>
        <td class="numeric">${repository.sbom?.available ? `${repository.sbom.packageCount}/${repository.sbom.unknownLicenses}/${repository.sbom.blockedLicenses ?? 0}` : repository.sbom?.available === false ? "Off" : "N/A"}</td>
        <td>${dashboard}</td>
      </tr>`;
    })
    .join("");
  const metrics = [
    ["Health", `${summary.maintenanceScore}/100`, "primary"],
    [
      "Governance",
      summary.governanceScore === null ? "N/A" : `${summary.governanceScore}/100`,
      "secondary"
    ],
    ["Managed repos", summary.repositories, "secondary"],
    ["High risk", summary.highRiskRepositories, summary.highRiskRepositories ? "danger" : "success"],
    ["Failed checks", summary.failedUpdatePulls, summary.failedUpdatePulls ? "danger" : "success"],
    ["Security SLA", summary.overdueSecurityAlerts, summary.overdueSecurityAlerts ? "warning" : "success"],
    ["SBOM repos", `${summary.sbomRepositories}/${summary.repositories}`, "secondary"],
    ["Tracked packages", summary.trackedPackages, "secondary"]
  ]
    .map(
      ([label, value, tone]) => `<article class="metric metric-${tone}">
        <span>${escapeHtml(label)}</span>
        <strong>${escapeHtml(value)}</strong>
      </article>`
    )
    .join("");

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <meta name="color-scheme" content="light">
    <title>${escapeHtml(reportTitle)}</title>
    <style>
      :root {
        color-scheme: light;
        font-family: Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
        color: #0a1d37;
        background: #edf3fa;
      }
      * { box-sizing: border-box; }
      body { margin: 0; min-width: 320px; background: #edf3fa; }
      a { color: #0969da; font-weight: 650; text-decoration: none; }
      a:hover { text-decoration: underline; }
      header {
        display: flex;
        min-height: 88px;
        align-items: center;
        justify-content: space-between;
        gap: 24px;
        padding: 18px clamp(20px, 4vw, 64px);
        background: #071b35;
        color: #fff;
      }
      .brand { display: flex; min-width: 0; align-items: center; gap: 16px; }
      .brand img { width: 48px; height: 48px; object-fit: contain; }
      .brand h1 { margin: 0; font-size: 20px; letter-spacing: 0; }
      .brand p { margin: 4px 0 0; color: #b8c9de; font-size: 13px; }
      .run-link {
        display: inline-flex;
        min-height: 40px;
        align-items: center;
        padding: 0 14px;
        border: 1px solid #34506f;
        border-radius: 6px;
        color: #fff;
        white-space: nowrap;
      }
      main { width: min(1500px, 100%); margin: 0 auto; padding: 28px clamp(16px, 3vw, 48px) 56px; }
      .metrics {
        display: grid;
        grid-template-columns: repeat(4, minmax(140px, 1fr));
        gap: 12px;
        margin-bottom: 28px;
      }
      .metric {
        min-height: 92px;
        padding: 16px;
        border: 1px solid #cfdae8;
        border-top: 4px solid #71839a;
        border-radius: 6px;
        background: #fff;
      }
      .metric span { display: block; color: #5a6c83; font-size: 12px; font-weight: 750; text-transform: uppercase; }
      .metric strong { display: block; margin-top: 10px; font-size: 24px; }
      .metric-primary { border-top-color: #0877ff; }
      .metric-success { border-top-color: #17a673; }
      .metric-warning { border-top-color: #d99116; }
      .metric-danger { border-top-color: #d73a49; }
      section { margin-top: 30px; }
      h2 { margin: 0 0 12px; font-size: 18px; }
      .section-copy { margin: -4px 0 14px; color: #607189; font-size: 13px; }
      .table-wrap { overflow-x: auto; border: 1px solid #cfdae8; border-radius: 6px; background: #fff; }
      table { width: 100%; border-collapse: collapse; font-size: 13px; }
      th, td { padding: 11px 13px; border-bottom: 1px solid #e4eaf2; text-align: left; vertical-align: top; }
      th { background: #f5f8fc; color: #43556d; font-size: 11px; text-transform: uppercase; white-space: nowrap; }
      tr:last-child td { border-bottom: 0; }
      .numeric { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
      .risk {
        display: inline-flex;
        min-height: 24px;
        align-items: center;
        padding: 0 8px;
        border-radius: 999px;
        background: #e8edf4;
        color: #43556d;
        font-size: 11px;
        font-weight: 800;
      }
      .risk-healthy { background: #dff7eb; color: #08764f; }
      .risk-low { background: #e8f1ff; color: #0959b4; }
      .risk-moderate { background: #fff1cf; color: #875b00; }
      .risk-high, .risk-critical { background: #ffe3e7; color: #aa1e2d; }
      .empty { padding: 24px; color: #607189; text-align: center; }
      footer { margin-top: 28px; color: #607189; font-size: 12px; }
      @media (max-width: 900px) {
        .metrics { grid-template-columns: repeat(3, minmax(140px, 1fr)); }
      }
      @media (max-width: 640px) {
        header { align-items: flex-start; flex-direction: column; }
        .run-link { width: 100%; justify-content: center; }
        .metrics { grid-template-columns: repeat(2, minmax(0, 1fr)); }
        .metric { min-width: 0; }
      }
    </style>
  </head>
  <body>
    <header>
      <div class="brand">
        <img src="hawk.png" alt="">
        <div>
          <h1>${escapeHtml(reportTitle)}</h1>
          <p>${escapeHtml(organization)} / ${escapeHtml(mode)} / ${escapeHtml(outcome)}</p>
        </div>
      </div>
      <a class="run-link" href="${escapeHtml(runUrl)}">Open workflow run</a>
    </header>
    <main>
      <div class="metrics">${metrics}</div>
      <section>
        <h2>Priority queue</h2>
        <p class="section-copy">Risk-ranked actions that require engineering or security attention.</p>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Priority</th><th>Repository</th><th>Score</th><th>Action required</th></tr></thead>
            <tbody>${priorityRows}</tbody>
          </table>
        </div>
      </section>
      <section>
        <h2>Repository status</h2>
        <p class="section-copy">Checks use failed/pending order. Security SLA shows overdue visible alerts.</p>
        <div class="table-wrap">
          <table>
            <thead>
              <tr><th>Repository</th><th>Risk</th><th>Health</th><th>Governance</th><th>Updates</th><th>Checks</th><th>Stale</th><th>Alerts</th><th>SLA</th><th>SBOM</th><th>Dashboard</th></tr>
            </thead>
            <tbody>${repositoryRows}</tbody>
          </table>
        </div>
      </section>
      <footer>Generated ${escapeHtml(generatedAt)}. Unknown security visibility is reported as N/A, never as zero.</footer>
    </main>
  </body>
</html>
`;
}

function createGitHubClient(token) {
  async function requestWithMetadata(apiPath, options = {}) {
    const response = await fetch(`https://api.github.com${apiPath}`, {
      ...options,
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        "X-GitHub-Api-Version": apiVersion,
        "User-Agent": "cybrense-hawk",
        ...options.headers
      }
    });

    if (!response.ok) {
      const body = await response.text();
      const error = new Error(
        `GitHub API ${response.status} for ${apiPath}: ${body.slice(0, 300)}`
      );
      error.status = response.status;
      throw error;
    }

    return {
      data: response.status === 204 ? null : await response.json(),
      link: response.headers.get("link")
    };
  }

  async function request(apiPath, options = {}) {
    return (await requestWithMetadata(apiPath, options)).data;
  }

  async function paginate(apiPath) {
    const values = [];
    for (let page = 1; ; page += 1) {
      const separator = apiPath.includes("?") ? "&" : "?";
      const batch = await request(`${apiPath}${separator}per_page=100&page=${page}`);
      values.push(...batch);
      if (batch.length < 100) {
        return values;
      }
    }
  }

  async function paginateByLink(apiPath) {
    const separator = apiPath.includes("?") ? "&" : "?";
    let next = `${apiPath}${separator}per_page=100`;
    const values = [];

    while (next) {
      const response = await requestWithMetadata(next);
      values.push(...response.data);
      next = parseNextLink(response.link);
    }

    return values;
  }

  return { paginate, paginateByLink, request };
}

async function mapWithConcurrency(values, concurrency, mapper) {
  const results = new Array(values.length);
  let cursor = 0;

  async function worker() {
    while (cursor < values.length) {
      const index = cursor;
      cursor += 1;
      results[index] = await mapper(values[index]);
    }
  }

  await Promise.all(
    Array.from({ length: Math.min(concurrency, values.length) }, () => worker())
  );
  return results;
}

async function inspectPullRequest(client, base, pull, staleDays) {
  let checkRuns = [];
  let statuses = [];

  try {
    const [checksResponse, statusResponse] = await Promise.all([
      client.request(
        `${base}/commits/${encodeURIComponent(pull.head.sha)}/check-runs?filter=latest&per_page=100`
      ),
      client.request(
        `${base}/commits/${encodeURIComponent(pull.head.sha)}/status`
      )
    ]);
    checkRuns = checksResponse.check_runs || [];
    statuses =
      statusResponse.total_count > 0 ? [{ state: statusResponse.state }] : [];
  } catch (error) {
    if (![403, 404].includes(error.status)) {
      throw error;
    }
  }

  const createdAt = pull.created_at;
  const ageMilliseconds = Date.now() - Date.parse(createdAt);
  const ageDays = Number.isFinite(ageMilliseconds)
    ? Math.max(0, Math.floor(ageMilliseconds / 86_400_000))
    : 0;

  return {
    ageDays,
    branch: pull.head.ref,
    checkState: classifyPullChecks(checkRuns, statuses),
    createdAt,
    draft: pull.draft,
    number: pull.number,
    stale: ageDays >= staleDays,
    title: pull.title,
    url: pull.html_url
  };
}

async function contentExists(client, base, paths, ref) {
  let forbidden = false;
  for (const filePath of paths) {
    const encodedPath = filePath
      .split("/")
      .map((part) => encodeURIComponent(part))
      .join("/");
    try {
      await client.request(
        `${base}/contents/${encodedPath}?ref=${encodeURIComponent(ref)}`
      );
      return true;
    } catch (error) {
      if (error.status === 403) {
        forbidden = true;
        continue;
      }
      if (error.status !== 404) {
        throw error;
      }
    }
  }
  return forbidden ? null : false;
}

async function usesCentralDependencyPolicy(client, base, ref) {
  const paths = [
    "renovate.json",
    "renovate.json5",
    ".github/renovate.json",
    ".github/renovate.json5"
  ];
  let forbidden = false;

  for (const filePath of paths) {
    const encodedPath = filePath
      .split("/")
      .map((part) => encodeURIComponent(part))
      .join("/");
    try {
      const file = await client.request(
        `${base}/contents/${encodedPath}?ref=${encodeURIComponent(ref)}`
      );
      if (!file?.content) {
        return false;
      }
      const value = Buffer.from(file.content.replaceAll("\n", ""), "base64").toString(
        "utf8"
      );
      return contentUsesCentralPolicy(value);
    } catch (error) {
      if (error.status === 403) {
        forbidden = true;
        continue;
      }
      if (error.status !== 404) {
        throw error;
      }
    }
  }

  return forbidden ? null : false;
}

async function inspectGovernance(client, base, repository) {
  const defaultBranch = repository.default_branch;
  const protection = (async () => {
    try {
      await client.request(
        `${base}/branches/${encodeURIComponent(defaultBranch)}/protection`
      );
      return true;
    } catch (error) {
      if (error.status === 404) {
        return false;
      }
      if (error.status === 403) {
        return null;
      }
      throw error;
    }
  })();
  const [
    branchProtection,
    ci,
    codeowners,
    securityPolicy,
    contributing,
    dependencyPolicy,
    codeql,
    canary
  ] =
    await Promise.all([
      protection,
      contentExists(client, base, [".github/workflows"], defaultBranch),
      contentExists(
        client,
        base,
        [".github/CODEOWNERS", "CODEOWNERS", "docs/CODEOWNERS"],
        defaultBranch
      ),
      contentExists(
        client,
        base,
        [".github/SECURITY.md", "SECURITY.md", "docs/SECURITY.md"],
        defaultBranch
      ),
      contentExists(
        client,
        base,
        [
          ".github/CONTRIBUTING.md",
          "CONTRIBUTING.md",
          "docs/CONTRIBUTING.md"
        ],
        defaultBranch
      ),
      usesCentralDependencyPolicy(client, base, defaultBranch),
      contentExists(
        client,
        base,
        [
          ".github/workflows/codeql.yml",
          ".github/workflows/codeql.yaml",
          ".github/workflows/oss-security.yml",
          ".github/workflows/oss-security.yaml",
          ".github/workflows/semgrep.yml",
          ".github/workflows/semgrep.yaml",
          ".github/workflows/trivy.yml",
          ".github/workflows/trivy.yaml"
        ],
        defaultBranch
      ),
      contentExists(
        client,
        base,
        [".github/workflows/hawk-canary.yml"],
        defaultBranch
      )
    ]);
  const securityAnalysis = repository.security_and_analysis || {};
  const secretScanningStatus = securityAnalysis.secret_scanning?.status;
  const secretPushProtectionStatus =
    securityAnalysis.secret_scanning_push_protection?.status;

  return {
    branchProtection,
    ci,
    codeowners,
    codeql,
    contributing,
    canary,
    dependencyPolicy,
    license:
      Boolean(repository.license?.spdx_id) &&
      repository.license.spdx_id !== "NOASSERTION",
    secretPushProtection:
      secretPushProtectionStatus === undefined
        ? null
        : secretPushProtectionStatus === "enabled",
    secretScanning:
      secretScanningStatus === undefined
        ? null
        : secretScanningStatus === "enabled",
    securityPolicy
  };
}

async function inspectSbom(client, base, licensePolicy) {
  try {
    const response = await client.request(`${base}/dependency-graph/sbom`);
    const packages = response.sbom?.packages || [];
    const evaluation = evaluateLicensePolicy(packages, licensePolicy);
    return {
      available: true,
      blockedLicenses: evaluation.blocked.length,
      compliant: evaluation.compliant,
      packageCount: packages.length,
      unknownLicenses: evaluation.unknown,
      violations: evaluation.violations.slice(0, 25)
    };
  } catch (error) {
    if (error.status === 404) {
      return {
        available: false,
        blockedLicenses: 0,
        compliant: null,
        packageCount: 0,
        unknownLicenses: 0,
        violations: []
      };
    }
    if (error.status === 403) {
      return {
        available: null,
        blockedLicenses: 0,
        compliant: null,
        packageCount: 0,
        unknownLicenses: 0,
        violations: []
      };
    }
    throw error;
  }
}

async function inspectRepositoryPolicy(client, base, ref) {
  const catalog = loadPolicyProfiles();
  try {
    const file = await client.request(
      `${base}/contents/.github/hawk-policy.json?ref=${encodeURIComponent(ref)}`
    );
    const content = Buffer.from(
      String(file.content || "").replaceAll("\n", ""),
      "base64"
    ).toString("utf8");
    const normalized = normalizeRepositoryPolicy(JSON.parse(content), catalog);
    return {
      ...normalized,
      licensePolicy: catalog.profiles[normalized.profile].licensePolicy,
      valid: true
    };
  } catch (error) {
    if (error.status === 404) {
      const normalized = normalizeRepositoryPolicy({}, catalog);
      return {
        ...normalized,
        licensePolicy: catalog.profiles[normalized.profile].licensePolicy,
        valid: true
      };
    }
    if (error instanceof SyntaxError || /HawkOps policy/.test(error.message)) {
      const normalized = normalizeRepositoryPolicy({}, catalog);
      return {
        ...normalized,
        licensePolicy: catalog.profiles[normalized.profile].licensePolicy,
        valid: false
      };
    }
    throw error;
  }
}

async function inspectRepository(client, organization, repository, botLogin) {
  const owner = encodeURIComponent(organization);
  const name = encodeURIComponent(repository.name);
  const base = `/repos/${owner}/${name}`;
  const staleDays =
    Number.parseInt(process.env.STALE_PR_DAYS, 10) ||
    defaultStalePullRequestDays;

  try {
    const metadata = await client.request(base);
    const policy = await inspectRepositoryPolicy(
      client,
      base,
      metadata.default_branch
    );
    const [hawkIssues, legacyIssues, pulls, governance, sbom] = await Promise.all([
      client.paginate(`${base}/issues?state=all&labels=hawk`),
      client.paginate(`${base}/issues?state=all&labels=cybrense-maintainer`),
      client.request(
        `${base}/pulls?state=all&sort=updated&direction=desc&per_page=100`
      ),
      inspectGovernance(client, base, metadata),
      inspectSbom(client, base, policy.licensePolicy)
    ]);
    const issues = [
      ...new Map(
        [...hawkIssues, ...legacyIssues].map((issue) => [issue.id, issue])
      ).values()
    ];

    let securityAlerts = null;
    let alerts = [];
    let securityBreakdown = {
      critical: 0,
      high: 0,
      medium: 0,
      low: 0,
      unknown: 0
    };
    let securitySla = {
      bySeverity: { critical: 0, high: 0, medium: 0, low: 0, unknown: 0 },
      oldestAgeHours: 0,
      total: 0
    };
    try {
      alerts = await client.paginateByLink(
        `${base}/dependabot/alerts?state=open`
      );
      securityAlerts = alerts.length;
      securityBreakdown = countAlertSeverities(alerts);
      securitySla = evaluateSecuritySla(alerts);
    } catch (error) {
      if (![403, 404].includes(error.status)) {
        throw error;
      }
    }

    const dashboard = issues.find(
      (issue) => !issue.pull_request && dashboardTitles.has(issue.title)
    );
    const allUpdatePulls = pulls.filter(
      (pull) =>
        pull.user?.login === botLogin || pull.head?.ref?.startsWith("renovate/")
    );
    const updatePulls = allUpdatePulls.filter((pull) => pull.state === "open");
    const inspectedPulls = await mapWithConcurrency(updatePulls, 3, (pull) =>
      inspectPullRequest(client, base, pull, staleDays)
    );
    const performanceCutoff = Date.now() - 7 * 86_400_000;
    const performancePulls = allUpdatePulls
      .filter((pull) => Date.parse(pull.updated_at || "") >= performanceCutoff)
      .map((pull) => {
        const inspected = inspectedPulls.find(
          (value) => value.number === pull.number
        );
        return {
          checkState: inspected?.checkState || null,
          closedAt: pull.closed_at || null,
          createdAt: pull.created_at,
          greenAt: pull.merged_at || null,
          mergedAt: pull.merged_at || null,
          number: pull.number,
          repairStartedAt: pull.created_at,
          rollback: /rollback|revert/i.test(
            `${pull.title || ""} ${pull.head?.ref || ""}`
          ),
          url: pull.html_url
        };
      });

    return {
      dashboardState: dashboard?.state || null,
      dashboardUrl: dashboard?.html_url || null,
      dashboardRequired: policy.dashboardRequired,
      defaultBranch: metadata.default_branch,
      failedUpdatePulls: inspectedPulls.filter(
        (pull) => pull.checkState === "failed"
      ).length,
      governance,
      inspectionError: null,
      name: metadata.name,
      openUpdatePulls: inspectedPulls.length,
      performancePulls,
      pendingUpdatePulls: inspectedPulls.filter(
        (pull) => pull.checkState === "pending"
      ).length,
      securityBreakdown,
      securityPriority: alerts
        .map(classifyVulnerabilityPriority)
        .sort((left, right) => right.score - left.score)[0] || null,
      securityAlerts,
      securitySla,
      sbom,
      policyProfile: policy.profile,
      policyValid: policy.valid,
      staleUpdatePulls: inspectedPulls.filter((pull) => pull.stale).length,
      updatePulls: inspectedPulls,
      url: metadata.html_url
    };
  } catch (error) {
    return {
      dashboardState: null,
      dashboardUrl: null,
      defaultBranch: repository.default_branch,
      failedUpdatePulls: 0,
      governance: {
        branchProtection: null,
        ci: null,
        codeowners: null,
        codeql: null,
        contributing: null,
        canary: null,
        dependencyPolicy: null,
        license: null,
        secretPushProtection: null,
        secretScanning: null,
        securityPolicy: null
      },
      inspectionError: error.message,
      name: repository.name,
      openUpdatePulls: 0,
      performancePulls: [],
      pendingUpdatePulls: 0,
      securityBreakdown: {
        critical: 0,
        high: 0,
        medium: 0,
        low: 0,
        unknown: 0
      },
      securityAlerts: null,
      securitySla: {
        bySeverity: { critical: 0, high: 0, medium: 0, low: 0, unknown: 0 },
        oldestAgeHours: 0,
        total: 0
      },
      dashboardRequired: true,
      policyProfile: null,
      policyValid: null,
      securityPriority: null,
      sbom: {
        available: null,
        blockedLicenses: 0,
        compliant: null,
        packageCount: 0,
        unknownLicenses: 0,
        violations: []
      },
      staleUpdatePulls: 0,
      updatePulls: [],
      url: repository.html_url
    };
  }
}

async function ensureLabel(client, repository, label) {
  const base = `/repos/${repository}/labels`;
  try {
    await client.request(`${base}/${encodeURIComponent(label.name)}`);
  } catch (error) {
    if (error.status !== 404) {
      throw error;
    }
    await client.request(base, {
      body: JSON.stringify(label),
      method: "POST"
    });
  }
}

export function weeklyReportTitle(date = new Date()) {
  const value = new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate())
  );
  const day = value.getUTCDay() || 7;
  value.setUTCDate(value.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(value.getUTCFullYear(), 0, 1));
  const week = Math.ceil(((value - yearStart) / 86_400_000 + 1) / 7);
  return `HawkOps Weekly Dependency Digest - ${value.getUTCFullYear()}-W${String(week).padStart(2, "0")}`;
}

function issueHasLabel(issue, labelName) {
  return (issue.labels || []).some((label) =>
    typeof label === "string" ? label === labelName : label?.name === labelName
  );
}

export async function closeSupersededWeeklyDigests(
  client,
  repository,
  issues,
  currentIssueNumber
) {
  const superseded = issues.filter(
    (issue) =>
      !issue.pull_request &&
      issue.state === "open" &&
      issue.number !== currentIssueNumber &&
      issue.title?.startsWith("HawkOps Weekly Dependency Digest - ") &&
      issueHasLabel(issue, "weekly-digest")
  );
  await Promise.all(
    superseded.map((issue) =>
      client.request(`/repos/${repository}/issues/${issue.number}`, {
        body: JSON.stringify({
          state: "closed",
          state_reason: "completed"
        }),
        method: "PATCH"
      })
    )
  );
  return superseded.map((issue) => issue.number);
}

async function publishIssue(
  client,
  repository,
  body,
  {
    closeSupersededWeekly = false,
    extraLabels = [],
    title = reportTitle
  } = {}
) {
  const labels = [
    {
      color: "0969da",
      description: "Dependency maintenance generated by HawkOps",
      name: "hawk"
    },
    {
      color: "0366d6",
      description: "Dependency updates and package maintenance",
      name: "dependencies"
    },
    {
      color: "1d76db",
      description: "Organization-wide dependency health report",
      name: "maintenance-report"
    },
    ...extraLabels
  ];

  await Promise.all(labels.map((label) => ensureLabel(client, repository, label)));
  const issues = await client.paginate(
    `/repos/${repository}/issues?state=all&labels=maintenance-report`
  );
  const existing = issues.find(
    (issue) => !issue.pull_request && issue.title === title
  );

  let issue;
  if (existing) {
    issue = await client.request(
      `/repos/${repository}/issues/${existing.number}`,
      {
        body: JSON.stringify({
          body,
          labels: labels.map((label) => label.name),
          state: "open",
          title
        }),
        method: "PATCH"
      }
    );
  } else {
    issue = await client.request(`/repos/${repository}/issues`, {
      body: JSON.stringify({
        body,
        labels: labels.map((label) => label.name),
        title
      }),
      method: "POST"
    });
  }
  if (closeSupersededWeekly) {
    await closeSupersededWeeklyDigests(
      client,
      repository,
      issues,
      issue.number
    );
  }
  return issue.html_url;
}

async function notifySlack(webhookUrl, summary, runUrl, outcome) {
  if (!webhookUrl) {
    return;
  }

  const response = await fetch(webhookUrl, {
    body: JSON.stringify({
      text:
        `HawkOps finished with ${outcome}. ` +
        `Score ${summary.maintenanceScore}/100 across ${summary.repositories} repositories, ` +
        `${summary.highRiskRepositories} high-risk, ` +
        `${summary.failedUpdatePulls} failed update PRs, ` +
        `${summary.criticalSecurityAlerts}/${summary.highSecurityAlerts} critical/high alerts, ` +
        `${summary.blockedPackageLicenses} blocked licenses, ` +
        `${summary.overdueSecurityAlerts} security SLA breaches. ` +
        `${runUrl}`
    }),
    headers: { "Content-Type": "application/json" },
    method: "POST"
  });

  if (!response.ok) {
    throw new Error(`Slack webhook returned HTTP ${response.status}`);
  }
}

export function shouldNotifySlack(summary, alwaysNotify = false) {
  return (
    alwaysNotify ||
    summary.highRiskRepositories > 0 ||
    summary.failedUpdatePulls > 0 ||
    summary.criticalSecurityAlerts > 0 ||
    summary.highSecurityAlerts > 0 ||
    summary.overdueSecurityAlerts > 0 ||
    summary.blockedPackageLicenses > 0 ||
    summary.securityControlGaps > 0 ||
    summary.inspectionErrors > 0
  );
}

async function main() {
  const token = process.env.GITHUB_TOKEN;
  if (!token) {
    throw new Error("GITHUB_TOKEN is required to generate the health report.");
  }

  const organization =
    process.env.HAWK_ORG ||
    process.env.CYBRENSE_ORG ||
    "Cybrense-IT-Services";
  const botLogin =
    process.env.HAWK_BOT_LOGIN ||
    process.env.CYBRENSE_BOT_LOGIN ||
    "hawkops-maintainer[bot]";
  const reportRepository =
    process.env.GITHUB_REPOSITORY || `${organization}/HawkOps`;
  const mode = process.env.RUN_MODE || "manual";
  const outcome = process.env.RUN_OUTCOME || "unknown";
  const runUrl =
    process.env.RUN_URL ||
    `https://github.com/${reportRepository}/actions/workflows/renovate.yml`;
  const shouldPublish = process.env.REPORT_PUBLISH_ISSUE === "true";
  const client = createGitHubClient(token);
  const reportClient = createGitHubClient(
    process.env.REPORT_GITHUB_TOKEN || token
  );

  const repositories = (
    await client.paginate(`/orgs/${encodeURIComponent(organization)}/repos?type=all`)
  ).filter(
    (repository) =>
      !repository.archived &&
      !repository.fork &&
      !excludedRepositories.has(repository.name)
  );

  const inspected = await mapWithConcurrency(repositories, 4, (repository) =>
    inspectRepository(client, organization, repository, botLogin)
  );
  const generatedAt = new Date().toISOString();
  const markdown = buildMarkdown({
    generatedAt,
    mode,
    organization,
    outcome,
    repositories: inspected,
    runUrl
  });
  const html = buildHtmlReport({
    generatedAt,
    mode,
    organization,
    outcome,
    repositories: inspected,
    runUrl
  });
  const csv = buildCsv(inspected);
  const summary = summarize(inspected);
  const dashboardRepositories = inspected.map((repository) => ({
    ...repository,
    governanceScore: scoreGovernance(repository.governance).score,
    risk: assessRepository(repository)
  }));
  const reportDirectory = path.resolve(process.cwd(), "reports");

  fs.mkdirSync(reportDirectory, { recursive: true });
  fs.writeFileSync(path.join(reportDirectory, "health.md"), markdown);
  fs.writeFileSync(path.join(reportDirectory, "health.csv"), csv);
  fs.writeFileSync(path.join(reportDirectory, "index.html"), html);
  fs.copyFileSync(
    path.resolve(process.cwd(), "assets", "hawk.png"),
    path.join(reportDirectory, "hawk.png")
  );
  fs.writeFileSync(
    path.join(reportDirectory, "health.json"),
    `${JSON.stringify({ generatedAt, mode, organization, outcome, repositories: dashboardRepositories, summary }, null, 2)}\n`
  );
  fs.writeFileSync(
    path.join(reportDirectory, "compliance.json"),
    `${JSON.stringify(
      {
        generatedAt,
        organization,
        repositories: dashboardRepositories.map((repository) => ({
          codeql: repository.governance?.codeql ?? null,
          dependencyCanary: repository.governance?.canary ?? null,
          dependencyPolicy: repository.governance?.dependencyPolicy ?? null,
          dashboardRequired: repository.dashboardRequired,
          licenseRecognized: repository.governance?.license ?? null,
          name: repository.name,
          policyProfile: repository.policyProfile,
          policyValid: repository.policyValid,
          secretPushProtection:
            repository.governance?.secretPushProtection ?? null,
          secretScanning: repository.governance?.secretScanning ?? null,
          sbom: repository.sbom,
          securityAlerts: repository.securityAlerts,
          securityPriority: repository.securityPriority
        })),
        summary: {
          canaryRepositories: summary.canaryRepositories,
          blockedPackageLicenses: summary.blockedPackageLicenses,
          codeqlRepositories: summary.codeqlRepositories,
          criticalPriorityRepositories: summary.criticalPriorityRepositories,
          repositories: summary.repositories,
          sbomRepositories: summary.sbomRepositories,
          secretScanningRepositories: summary.secretScanningRepositories,
          secretScanningUnknown: summary.secretScanningUnknown,
          securityControlGaps: summary.securityControlGaps,
          trackedPackages: summary.trackedPackages,
          unknownPackageLicenses: summary.unknownPackageLicenses
        },
        version: 2
      },
      null,
      2
    )}\n`
  );

  if (process.env.GITHUB_STEP_SUMMARY) {
    fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, markdown);
  }

  let issueUrl = null;
  if (shouldPublish) {
    const weekly = process.env.REPORT_ISSUE_MODE === "weekly";
    issueUrl = await publishIssue(reportClient, reportRepository, markdown, {
      closeSupersededWeekly: weekly,
      extraLabels: weekly
        ? [
            {
              color: "8250df",
              description: "Weekly organization dependency digest",
              name: "weekly-digest"
            }
          ]
        : [],
      title: weekly ? weeklyReportTitle(new Date(generatedAt)) : reportTitle
    });
  }

  if (
    shouldPublish &&
    process.env.SLACK_WEBHOOK_URL &&
    shouldNotifySlack(summary, process.env.SLACK_ALWAYS_NOTIFY === "true")
  ) {
    try {
      await notifySlack(
        process.env.SLACK_WEBHOOK_URL,
        summary,
        issueUrl || runUrl,
        outcome
      );
    } catch (error) {
      console.warn(`Slack notification failed: ${error.message}`);
    }
  } else if (shouldPublish && process.env.SLACK_WEBHOOK_URL) {
    console.log("Slack notification skipped because no alert threshold was met.");
  }

  console.log(
    `Health report generated for ${summary.repositories} repositories` +
      (issueUrl ? `: ${issueUrl}` : ".")
  );
}

if (
  process.argv[1] &&
  pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url
) {
  main().catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}
