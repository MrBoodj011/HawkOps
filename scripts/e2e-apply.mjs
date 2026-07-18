import { pathToFileURL } from "node:url";

const apiVersion = "2022-11-28";

export function buildApplyComment() {
  return { body: "/hawk apply" };
}

export function buildPollDispatch(repository) {
  return {
    inputs: {
      mode: "commands",
      repositories: repository
    },
    ref: "main"
  };
}

async function githubRequest(token, endpoint, options = {}) {
  const response = await fetch(`https://api.github.com${endpoint}`, {
    ...options,
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      "User-Agent": "hawk-e2e",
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
  const issueNumber = Number(process.env.HAWK_E2E_ISSUE || 3);
  const repository =
    process.env.HAWK_E2E_REPOSITORY ||
    "Cybrense-IT-Services/CBS_WorkSpace";
  const token = process.env.HAWK_APP_TOKEN;
  const workflowToken = process.env.HAWK_WORKFLOW_TOKEN;
  if (!token || !workflowToken) {
    throw new Error("HAWK_APP_TOKEN and HAWK_WORKFLOW_TOKEN are required.");
  }

  const encodedRepository = repository
    .split("/")
    .map(encodeURIComponent)
    .join("/");
  const issue = await githubRequest(
    token,
    `/repos/${encodedRepository}/issues/${issueNumber}`
  );
  if (
    issue.state !== "open" ||
    issue.title !== "Hawk Dependency Dashboard"
  ) {
    throw new Error("The E2E target is not an open Hawk Dependency Dashboard.");
  }
  const startedAt = new Date().toISOString();
  const commandComment = await githubRequest(
    token,
    `/repos/${encodedRepository}/issues/${issueNumber}/comments`,
    {
      body: JSON.stringify(buildApplyComment()),
      method: "POST"
    }
  );
  if (!commandComment?.id) {
    throw new Error("GitHub did not return the created command comment.");
  }

  await githubRequest(
    workflowToken,
    "/repos/Cybrense-IT-Services/Hawk/actions/workflows/github-events.yml/dispatches",
    {
      body: JSON.stringify(buildPollDispatch(repository)),
      method: "POST"
    }
  );

  await waitFor(async () => {
    const comments = await githubRequest(
      token,
      `/repos/${encodedRepository}/issues/${issueNumber}/comments?per_page=100`
    );
    return comments.find(
      (comment) =>
        comment.id !== commandComment.id &&
        comment.body?.includes("Hawk apply requested") &&
        comment.body?.includes(repository)
    );
  }, "the GitHub-native dashboard confirmation");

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
  console.log(`GitHub-native end-to-end apply passed: ${completed.html_url}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}
