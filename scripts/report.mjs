import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const apiVersion = "2022-11-28";
const dashboardTitle = "Cybrense Maintainer Dashboard";
const reportTitle = "Cybrense Organization Dependency Health";
const excludedRepositories = new Set([".github", "cybrense-maintainer"]);
const defaultStalePullRequestDays = 14;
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
      const severity = String(
        alert.security_advisory?.severity || alert.security_vulnerability?.severity || ""
      ).toLowerCase();
      const normalized = severity === "moderate" ? "medium" : severity;
      if (Object.hasOwn(counts, normalized)) {
        counts[normalized] += 1;
      } else {
        counts.unknown += 1;
      }
      return counts;
    },
    { critical: 0, high: 0, medium: 0, low: 0, unknown: 0 }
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
  if (!repository.dashboardUrl) {
    addRisk("Moderate", "Dependency Dashboard missing", 10);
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
      if (repository.securityAlerts === null) {
        summary.securityUnknown += 1;
      } else {
        summary.securityAlerts += repository.securityAlerts;
        summary.criticalSecurityAlerts +=
          repository.securityBreakdown?.critical ?? 0;
        summary.highSecurityAlerts += repository.securityBreakdown?.high ?? 0;
      }
      if (repository.inspectionError) {
        summary.inspectionErrors += 1;
      }
      const risk = assessRepository(repository);
      if (riskRanks[risk.level] >= riskRanks.High) {
        summary.highRiskRepositories += 1;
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
      securityAlerts: 0,
      criticalSecurityAlerts: 0,
      highSecurityAlerts: 0,
      securityUnknown: 0,
      highRiskRepositories: 0,
      inspectionErrors: 0
    }
  );
  summary.maintenanceScore = calculateOrganizationScore(repositories);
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
  const actionQueue = repositories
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
      return [
        `[${escapeCell(repository.name)}](${repository.url})`,
        repositoryStatus(repository),
        assessRepository(repository).score,
        repository.openUpdatePulls,
        checks,
        repository.staleUpdatePulls ?? 0,
        security,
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
| Maintenance score | ${summary.maintenanceScore}/100 |
| Managed repositories | ${summary.repositories} |
| High-risk repositories | ${summary.highRiskRepositories} |
| Dependency dashboards | ${summary.dashboards} |
| Open dashboards | ${summary.openDashboards} |
| Closed / up-to-date dashboards | ${summary.closedDashboards} |
| Open maintainer pull requests | ${summary.openUpdatePulls} |
| Pull requests with failed checks | ${summary.failedUpdatePulls} |
| Pull requests with pending checks | ${summary.pendingUpdatePulls} |
| Stale pull requests | ${summary.staleUpdatePulls} |
| Open Dependabot alerts | ${summary.securityAlerts} |
| Critical / high security alerts | ${summary.criticalSecurityAlerts} / ${summary.highSecurityAlerts} |
| Repositories without alert visibility | ${summary.securityUnknown} |
| Repository inspection errors | ${summary.inspectionErrors} |
| Renovate outcome | ${escapeCell(outcome)} |
| Run mode | ${escapeCell(mode)} |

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

| Repository | Risk | Score | Update PRs | Checks | Stale | Security | Dashboard |
| --- | --- | ---: | ---: | --- | ---: | --- | --- |
${rows.map((row) => `| ${row} |`).join("\n")}

## Operating notes

- Major dependency versions require explicit approval in the repository dashboard.
- Lockfile maintenance and pinned GitHub Action digest updates may auto-merge only after repository checks pass.
- New package releases must pass a three-day stability window.
- Pull requests are considered stale after ${process.env.STALE_PR_DAYS || defaultStalePullRequestDays} days.
- Check summary uses \`F\` for failed and \`P\` for pending.
- Security summary uses critical, high, medium, and low severity counts.
- \`N/A\` means Dependabot alert data is unavailable for that repository, not that zero alerts exist.

[Open workflow run](${runUrl})

Last generated: \`${generatedAt}\`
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
        "User-Agent": "cybrense-maintainer",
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

async function inspectRepository(client, organization, repository, botLogin) {
  const owner = encodeURIComponent(organization);
  const name = encodeURIComponent(repository.name);
  const base = `/repos/${owner}/${name}`;
  const staleDays =
    Number.parseInt(process.env.STALE_PR_DAYS, 10) ||
    defaultStalePullRequestDays;

  try {
    const [issues, pulls] = await Promise.all([
      client.paginate(`${base}/issues?state=all&labels=cybrense-maintainer`),
      client.paginate(`${base}/pulls?state=open`)
    ]);

    let securityAlerts = null;
    let securityBreakdown = {
      critical: 0,
      high: 0,
      medium: 0,
      low: 0,
      unknown: 0
    };
    try {
      const alerts = await client.paginateByLink(
        `${base}/dependabot/alerts?state=open`
      );
      securityAlerts = alerts.length;
      securityBreakdown = countAlertSeverities(alerts);
    } catch (error) {
      if (![403, 404].includes(error.status)) {
        throw error;
      }
    }

    const dashboard = issues.find(
      (issue) => !issue.pull_request && issue.title === dashboardTitle
    );
    const updatePulls = pulls.filter(
      (pull) =>
        pull.user?.login === botLogin || pull.head?.ref?.startsWith("renovate/")
    );
    const inspectedPulls = await mapWithConcurrency(updatePulls, 3, (pull) =>
      inspectPullRequest(client, base, pull, staleDays)
    );

    return {
      dashboardState: dashboard?.state || null,
      dashboardUrl: dashboard?.html_url || null,
      defaultBranch: repository.default_branch,
      failedUpdatePulls: inspectedPulls.filter(
        (pull) => pull.checkState === "failed"
      ).length,
      inspectionError: null,
      name: repository.name,
      openUpdatePulls: inspectedPulls.length,
      pendingUpdatePulls: inspectedPulls.filter(
        (pull) => pull.checkState === "pending"
      ).length,
      securityBreakdown,
      securityAlerts,
      staleUpdatePulls: inspectedPulls.filter((pull) => pull.stale).length,
      updatePulls: inspectedPulls,
      url: repository.html_url
    };
  } catch (error) {
    return {
      dashboardState: null,
      dashboardUrl: null,
      defaultBranch: repository.default_branch,
      failedUpdatePulls: 0,
      inspectionError: error.message,
      name: repository.name,
      openUpdatePulls: 0,
      pendingUpdatePulls: 0,
      securityBreakdown: {
        critical: 0,
        high: 0,
        medium: 0,
        low: 0,
        unknown: 0
      },
      securityAlerts: null,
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

async function publishIssue(client, repository, body) {
  const labels = [
    {
      color: "0969da",
      description: "Dependency maintenance generated by Cybrense Maintainer",
      name: "cybrense-maintainer"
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
    }
  ];

  await Promise.all(labels.map((label) => ensureLabel(client, repository, label)));
  const issues = await client.paginate(
    `/repos/${repository}/issues?state=open&labels=maintenance-report`
  );
  const existing = issues.find(
    (issue) => !issue.pull_request && issue.title === reportTitle
  );

  if (existing) {
    const issue = await client.request(
      `/repos/${repository}/issues/${existing.number}`,
      {
        body: JSON.stringify({
          body,
          labels: labels.map((label) => label.name),
          title: reportTitle
        }),
        method: "PATCH"
      }
    );
    return issue.html_url;
  }

  const issue = await client.request(`/repos/${repository}/issues`, {
    body: JSON.stringify({
      body,
      labels: labels.map((label) => label.name),
      title: reportTitle
    }),
    method: "POST"
  });
  return issue.html_url;
}

async function notifySlack(webhookUrl, summary, runUrl, outcome) {
  if (!webhookUrl) {
    return;
  }

  const response = await fetch(webhookUrl, {
    body: JSON.stringify({
      text:
        `Cybrense Maintainer finished with ${outcome}. ` +
        `Score ${summary.maintenanceScore}/100 across ${summary.repositories} repositories, ` +
        `${summary.highRiskRepositories} high-risk, ` +
        `${summary.failedUpdatePulls} failed update PRs, ` +
        `${summary.criticalSecurityAlerts}/${summary.highSecurityAlerts} critical/high alerts. ` +
        `${runUrl}`
    }),
    headers: { "Content-Type": "application/json" },
    method: "POST"
  });

  if (!response.ok) {
    throw new Error(`Slack webhook returned HTTP ${response.status}`);
  }
}

async function main() {
  const token = process.env.GITHUB_TOKEN;
  if (!token) {
    throw new Error("GITHUB_TOKEN is required to generate the health report.");
  }

  const organization = process.env.CYBRENSE_ORG || "Cybrense-IT-Services";
  const botLogin = process.env.CYBRENSE_BOT_LOGIN || "cybrense-maintainer[bot]";
  const reportRepository =
    process.env.GITHUB_REPOSITORY || `${organization}/cybrense-maintainer`;
  const mode = process.env.RUN_MODE || "manual";
  const outcome = process.env.RUN_OUTCOME || "unknown";
  const runUrl =
    process.env.RUN_URL ||
    `https://github.com/${reportRepository}/actions/workflows/renovate.yml`;
  const shouldPublish = process.env.REPORT_PUBLISH_ISSUE === "true";
  const client = createGitHubClient(token);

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
  const summary = summarize(inspected);
  const reportDirectory = path.resolve(process.cwd(), "reports");

  fs.mkdirSync(reportDirectory, { recursive: true });
  fs.writeFileSync(path.join(reportDirectory, "health.md"), markdown);
  fs.writeFileSync(
    path.join(reportDirectory, "health.json"),
    `${JSON.stringify({ generatedAt, mode, organization, outcome, repositories: inspected, summary }, null, 2)}\n`
  );

  if (process.env.GITHUB_STEP_SUMMARY) {
    fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, markdown);
  }

  let issueUrl = null;
  if (shouldPublish) {
    issueUrl = await publishIssue(client, reportRepository, markdown);
  }

  if (shouldPublish && process.env.SLACK_WEBHOOK_URL) {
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
