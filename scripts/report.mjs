import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const apiVersion = "2022-11-28";
const dashboardTitle = "Cybrense Maintainer Dashboard";
const reportTitle = "Cybrense Organization Dependency Health";
const excludedRepositories = new Set([".github", "cybrense-maintainer"]);

function escapeCell(value) {
  return String(value).replaceAll("|", "\\|").replaceAll("\n", " ");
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
  if (repository.inspectionError) {
    return "Inspection error";
  }
  if ((repository.securityAlerts ?? 0) > 0) {
    return "Security attention";
  }
  if (!repository.dashboardUrl) {
    return "Dashboard missing";
  }
  if (repository.openUpdatePulls > 0) {
    return "Updates pending";
  }
  if (repository.dashboardState === "closed") {
    return "Up to date";
  }
  if (repository.securityAlerts === null) {
    return "Security visibility limited";
  }
  return "Healthy";
}

export function summarize(repositories) {
  return repositories.reduce(
    (summary, repository) => {
      summary.repositories += 1;
      summary.dashboards += repository.dashboardUrl ? 1 : 0;
      summary.openDashboards += repository.dashboardState === "open" ? 1 : 0;
      summary.closedDashboards += repository.dashboardState === "closed" ? 1 : 0;
      summary.openUpdatePulls += repository.openUpdatePulls;
      if (repository.securityAlerts === null) {
        summary.securityUnknown += 1;
      } else {
        summary.securityAlerts += repository.securityAlerts;
      }
      if (repository.inspectionError) {
        summary.inspectionErrors += 1;
      }
      return summary;
    },
    {
      repositories: 0,
      dashboards: 0,
      openDashboards: 0,
      closedDashboards: 0,
      openUpdatePulls: 0,
      securityAlerts: 0,
      securityUnknown: 0,
      inspectionErrors: 0
    }
  );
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
  const rows = [...repositories]
    .sort((left, right) => left.name.localeCompare(right.name))
    .map((repository) => {
      const dashboard = repository.dashboardUrl
        ? repository.dashboardState === "closed"
          ? `[Closed / up to date](${repository.dashboardUrl})`
          : `[Open](${repository.dashboardUrl})`
        : "Missing";
      const security =
        repository.securityAlerts === null ? "N/A" : repository.securityAlerts;
      return [
        `[${escapeCell(repository.name)}](${repository.url})`,
        repositoryStatus(repository),
        repository.openUpdatePulls,
        security,
        dashboard
      ]
        .map(escapeCell)
        .join(" | ");
    });

  return `# ${reportTitle}

Central dependency-maintenance status for \`${organization}\`.

| Metric | Value |
| --- | ---: |
| Managed repositories | ${summary.repositories} |
| Dependency dashboards | ${summary.dashboards} |
| Open dashboards | ${summary.openDashboards} |
| Closed / up-to-date dashboards | ${summary.closedDashboards} |
| Open maintainer pull requests | ${summary.openUpdatePulls} |
| Open Dependabot alerts | ${summary.securityAlerts} |
| Repositories without alert visibility | ${summary.securityUnknown} |
| Repository inspection errors | ${summary.inspectionErrors} |
| Renovate outcome | ${escapeCell(outcome)} |
| Run mode | ${escapeCell(mode)} |

## Repository status

| Repository | Status | Update PRs | Security alerts | Dashboard |
| --- | --- | ---: | ---: | --- |
${rows.map((row) => `| ${row} |`).join("\n")}

## Operating notes

- Major dependency versions require explicit approval in the repository dashboard.
- Lockfile maintenance and pinned GitHub Action digest updates may auto-merge only after repository checks pass.
- New package releases must pass a three-day stability window.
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

async function inspectRepository(client, organization, repository, botLogin) {
  const owner = encodeURIComponent(organization);
  const name = encodeURIComponent(repository.name);
  const base = `/repos/${owner}/${name}`;

  try {
    const [issues, pulls] = await Promise.all([
      client.paginate(`${base}/issues?state=all&labels=cybrense-maintainer`),
      client.paginate(`${base}/pulls?state=open`)
    ]);

    let securityAlerts = null;
    try {
      const alerts = await client.paginateByLink(
        `${base}/dependabot/alerts?state=open`
      );
      securityAlerts = alerts.length;
    } catch (error) {
      if (![403, 404].includes(error.status)) {
        throw error;
      }
    }

    const dashboard = issues.find(
      (issue) => !issue.pull_request && issue.title === dashboardTitle
    );
    const openUpdatePulls = pulls.filter(
      (pull) =>
        pull.user?.login === botLogin || pull.head?.ref?.startsWith("renovate/")
    ).length;

    return {
      dashboardState: dashboard?.state || null,
      dashboardUrl: dashboard?.html_url || null,
      inspectionError: null,
      name: repository.name,
      openUpdatePulls,
      securityAlerts,
      url: repository.html_url
    };
  } catch (error) {
    return {
      dashboardState: null,
      dashboardUrl: null,
      inspectionError: error.message,
      name: repository.name,
      openUpdatePulls: 0,
      securityAlerts: null,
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
        `${summary.repositories} repositories, ${summary.openUpdatePulls} open update PRs, ` +
        `${summary.securityAlerts} visible security alerts. ${runUrl}`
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
