import fs from "node:fs/promises";
import { pathToFileURL } from "node:url";

const apiVersion = "2022-11-28";
const alertLabel = {
  color: "d1242f",
  description: "HawkOps automation requires operator attention",
  name: "hawk-alert"
};

function encodeRepository(repository) {
  return repository.split("/").map(encodeURIComponent).join("/");
}

function markerForSource(source) {
  const normalized = source.toLowerCase().replaceAll(/[^a-z0-9]+/g, "-");
  // Keep pre-HawkOps alert markers stable so existing issues are updated.
  return `hawk-alert:${normalized.replace(/^hawkops(?=-|$)/, "hawk")}`;
}

export function buildAlertBody({
  details = "",
  detectedAt,
  source,
  sourceUrl
}) {
  return [
    "## HawkOps automation alert",
    "",
    `**Source:** ${source}`,
    `**Detected:** ${detectedAt}`,
    sourceUrl ? `**Run / endpoint:** ${sourceUrl}` : null,
    "",
    details || "The automation did not complete successfully.",
    "",
    "### Operator checklist",
    "",
    "- Open the linked run or endpoint.",
    "- Review the first failing step and its logs.",
    "- Retry only after the root cause is understood.",
    "- Close this issue after the service is healthy.",
    "",
    `<!-- ${markerForSource(source)} -->`
  ]
    .filter((line) => line !== null)
    .join("\n");
}

class GitHubClient {
  constructor(token, fetchImplementation = fetch) {
    this.fetch = fetchImplementation;
    this.token = token;
  }

  async request(endpoint, options = {}) {
    const response = await this.fetch(`https://api.github.com${endpoint}`, {
      ...options,
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${this.token}`,
        "Content-Type": "application/json",
        "User-Agent": "hawk-alerts",
        "X-GitHub-Api-Version": apiVersion,
        ...options.headers
      }
    });
    const text = await response.text();
    if (!response.ok) {
      throw new Error(
        `${options.method || "GET"} ${endpoint}: ${response.status} ${text.slice(0, 300)}`
      );
    }
    return text ? JSON.parse(text) : null;
  }
}

async function ensureLabel(client, repository) {
  const base = `/repos/${encodeRepository(repository)}/labels`;
  try {
    await client.request(`${base}/${encodeURIComponent(alertLabel.name)}`);
  } catch (error) {
    if (!error.message.includes(": 404 ")) {
      throw error;
    }
    await client.request(base, {
      body: JSON.stringify(alertLabel),
      method: "POST"
    });
  }
}

export async function publishAlert({
  details,
  detectedAt = new Date().toISOString(),
  fetchImplementation = fetch,
  repository,
  source,
  sourceUrl,
  token
}) {
  const client = new GitHubClient(token, fetchImplementation);
  const encodedRepository = encodeRepository(repository);
  const marker = markerForSource(source);
  const body = buildAlertBody({ details, detectedAt, source, sourceUrl });
  await ensureLabel(client, repository);
  const issues = await client.request(
    `/repos/${encodedRepository}/issues?state=open&labels=${alertLabel.name}&per_page=100`
  );
  const existing = issues.find(
    (issue) => !issue.pull_request && issue.body?.includes(marker)
  );
  const title = `HawkOps alert: ${source}`;

  if (existing) {
    const issue = await client.request(
      `/repos/${encodedRepository}/issues/${existing.number}`,
      {
        body: JSON.stringify({
          body,
          labels: [alertLabel.name],
          title
        }),
        method: "PATCH"
      }
    );
    return { action: "updated", url: issue.html_url };
  }

  const issue = await client.request(`/repos/${encodedRepository}/issues`, {
    body: JSON.stringify({
      body,
      labels: [alertLabel.name],
      title
    }),
    method: "POST"
  });
  return { action: "created", url: issue.html_url };
}

export async function resolveAlert({
  fetchImplementation = fetch,
  repository,
  source,
  sourceUrl,
  token
}) {
  const client = new GitHubClient(token, fetchImplementation);
  const encodedRepository = encodeRepository(repository);
  const marker = markerForSource(source);
  const issues = await client.request(
    `/repos/${encodedRepository}/issues?state=open&labels=${alertLabel.name}&per_page=100`
  );
  const matchingIssues = issues.filter(
    (issue) => !issue.pull_request && issue.body?.includes(marker)
  );

  if (matchingIssues.length === 0) {
    return { action: "unchanged", urls: [] };
  }

  const resolution = [
    "HawkOps detected a successful workflow run and resolved this alert automatically.",
    sourceUrl ? `Successful run: ${sourceUrl}` : null
  ]
    .filter(Boolean)
    .join("\n\n");
  const urls = [];
  for (const issue of matchingIssues) {
    await client.request(
      `/repos/${encodedRepository}/issues/${issue.number}/comments`,
      {
        body: JSON.stringify({ body: resolution }),
        method: "POST"
      }
    );
    const closedIssue = await client.request(
      `/repos/${encodedRepository}/issues/${issue.number}`,
      {
        body: JSON.stringify({
          state: "closed",
          state_reason: "completed"
        }),
        method: "PATCH"
      }
    );
    urls.push(closedIssue.html_url);
  }
  return { action: "resolved", urls };
}

async function notifySlack(webhookUrl, source, sourceUrl) {
  if (!webhookUrl) {
    return;
  }
  const response = await fetch(webhookUrl, {
    body: JSON.stringify({
      text: `HawkOps alert: ${source}. ${sourceUrl || ""}`.trim()
    }),
    headers: { "Content-Type": "application/json" },
    method: "POST"
  });
  if (!response.ok) {
    throw new Error(`Slack webhook returned HTTP ${response.status}`);
  }
}

export async function main() {
  const token = process.env.HAWK_APP_TOKEN || process.env.GITHUB_TOKEN;
  const repository =
    process.env.HAWK_ALERT_REPOSITORY ||
    process.env.GITHUB_REPOSITORY ||
    "MrBoodj011/HawkOps";
  const source = process.env.HAWK_ALERT_SOURCE;
  if (!token || !source) {
    throw new Error("HAWK_APP_TOKEN/GITHUB_TOKEN and HAWK_ALERT_SOURCE are required.");
  }
  const conclusion = process.env.HAWK_ALERT_CONCLUSION || "failure";
  const details = process.env.HAWK_ALERT_DETAILS_PATH
    ? await fs.readFile(process.env.HAWK_ALERT_DETAILS_PATH, "utf8")
    : process.env.HAWK_ALERT_DETAILS || "";
  const sourceUrl = process.env.HAWK_ALERT_URL;
  const result =
    conclusion === "success"
      ? await resolveAlert({
          repository,
          source,
          sourceUrl,
          token
        })
      : await publishAlert({
          details,
          repository,
          source,
          sourceUrl,
          token
        });
  if (conclusion !== "success") {
    try {
      await notifySlack(
        process.env.HAWK_SLACK_WEBHOOK,
        source,
        sourceUrl
      );
    } catch (error) {
      console.warn(`Slack alert failed: ${error.message}`);
    }
  }
  const resultUrls = result.urls || (result.url ? [result.url] : []);
  console.log(
    `HawkOps alert ${result.action}${resultUrls.length ? `: ${resultUrls.join(", ")}` : ""}`
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}
