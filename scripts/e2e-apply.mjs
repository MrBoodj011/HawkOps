import crypto from "node:crypto";
import { pathToFileURL } from "node:url";

const apiVersion = "2022-11-28";

export function signWebhookPayload(secret, body) {
  return `sha256=${crypto.createHmac("sha256", secret).update(body).digest("hex")}`;
}

export function buildApplyEvent({
  actor,
  installationId,
  issue,
  repository
}) {
  const [owner] = repository.split("/");
  return {
    action: "created",
    comment: {
      author_association: "MEMBER",
      body: "/hawk apply",
      user: { login: actor }
    },
    installation: { id: Number(installationId) },
    issue: {
      labels: issue.labels,
      number: issue.number,
      state: issue.state,
      title: issue.title
    },
    repository: {
      full_name: repository,
      owner: { login: owner }
    }
  };
}

async function githubRequest(token, endpoint) {
  const response = await fetch(`https://api.github.com${endpoint}`, {
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${token}`,
      "User-Agent": "hawk-e2e",
      "X-GitHub-Api-Version": apiVersion
    }
  });
  const text = await response.text();
  if (!response.ok) {
    throw new Error(`GET ${endpoint}: ${response.status} ${text.slice(0, 300)}`);
  }
  return text ? JSON.parse(text) : null;
}

async function waitFor(check, description, timeoutMs = 600_000) {
  const startedAt = Date.now();
  while (Date.now() - startedAt < timeoutMs) {
    const result = await check();
    if (result) {
      return result;
    }
    await new Promise((resolve) => setTimeout(resolve, 10_000));
  }
  throw new Error(`Timed out waiting for ${description}.`);
}

export async function main() {
  const actor = process.env.HAWK_E2E_ACTOR || "MrBoodj011";
  const issueNumber = Number(process.env.HAWK_E2E_ISSUE || 3);
  const installationId = process.env.HAWK_INSTALLATION_ID;
  const repository =
    process.env.HAWK_E2E_REPOSITORY ||
    "Cybrense-IT-Services/CBS_WorkSpace";
  const token = process.env.HAWK_APP_TOKEN;
  const workflowToken = process.env.HAWK_WORKFLOW_TOKEN;
  const webhookSecret = process.env.HAWK_WEBHOOK_SECRET;
  const webhookUrl =
    process.env.HAWK_WEBHOOK_URL ||
    "https://mail.cybrense.com/hawk/webhooks/github";
  if (!installationId || !token || !webhookSecret || !workflowToken) {
    throw new Error(
      "HAWK_INSTALLATION_ID, HAWK_APP_TOKEN, HAWK_WEBHOOK_SECRET, and HAWK_WORKFLOW_TOKEN are required."
    );
  }

  const encodedRepository = repository
    .split("/")
    .map(encodeURIComponent)
    .join("/");
  const issue = await githubRequest(
    token,
    `/repos/${encodedRepository}/issues/${issueNumber}`
  );
  const deliveryId = crypto.randomUUID();
  const payload = buildApplyEvent({
    actor,
    installationId,
    issue,
    repository
  });
  const body = Buffer.from(JSON.stringify(payload));
  const startedAt = new Date().toISOString();
  const response = await fetch(webhookUrl, {
    body,
    headers: {
      "Content-Type": "application/json",
      "X-GitHub-Delivery": deliveryId,
      "X-GitHub-Event": "issue_comment",
      "X-Hub-Signature-256": signWebhookPayload(webhookSecret, body)
    },
    method: "POST"
  });
  if (response.status !== 202) {
    throw new Error(
      `Webhook returned HTTP ${response.status}: ${(await response.text()).slice(0, 300)}`
    );
  }

  await waitFor(async () => {
    const comments = await githubRequest(
      token,
      `/repos/${encodedRepository}/issues/${issueNumber}/comments?per_page=100`
    );
    return comments.find((comment) =>
      comment.body?.includes(`hawk-delivery:${deliveryId}`)
    );
  }, "the target dashboard confirmation");

  const run = await waitFor(async () => {
    const result = await githubRequest(
      workflowToken,
      "/repos/Cybrense-IT-Services/Hawk/actions/workflows/renovate.yml/runs?event=workflow_dispatch&per_page=30"
    );
    return result.workflow_runs.find(
      (workflowRun) =>
        workflowRun.created_at >= startedAt &&
        workflowRun.display_title?.includes(repository)
    );
  }, "the targeted Hawk workflow");

  const completed = await waitFor(async () => {
    const result = await githubRequest(
      workflowToken,
      `/repos/Cybrense-IT-Services/Hawk/actions/runs/${run.id}`
    );
    return result.status === "completed" ? result : null;
  }, "the targeted Hawk workflow to finish", 1_800_000);

  if (completed.conclusion !== "success") {
    throw new Error(
      `Targeted Hawk run concluded with ${completed.conclusion}: ${completed.html_url}`
    );
  }
  console.log(`End-to-end apply passed: ${completed.html_url}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}
