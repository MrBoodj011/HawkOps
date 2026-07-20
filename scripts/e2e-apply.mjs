import { pathToFileURL } from "node:url";

const apiVersion = "2022-11-28";

export function buildApplyComment() {
  return { body: "/hawk apply" };
}

const responseMarkers = {
  apply: "## HawkOps apply requested",
  doctor: "## HawkOps doctor:",
  retry: "## HawkOps retry requested",
  status: "## HawkOps repository status"
};

export function parseScenarios(value = "status,doctor,apply,retry") {
  const scenarios = [...new Set(
    String(value)
      .split(",")
      .map((entry) => entry.trim().toLowerCase())
      .filter(Boolean)
  )];
  if (
    scenarios.length === 0 ||
    scenarios.some((scenario) => !Object.hasOwn(responseMarkers, scenario))
  ) {
    throw new Error(
      "HAWK_E2E_SCENARIOS must contain status, doctor, apply, or retry."
    );
  }
  return scenarios;
}

export function buildScenarioComment(scenario) {
  if (!Object.hasOwn(responseMarkers, scenario)) {
    throw new Error(`Unsupported HawkOps E2E scenario: ${scenario}.`);
  }
  return { body: `/hawk ${scenario}` };
}

export function buildPollDispatch(repository) {
  const [organization] = repository.split("/");
  return {
    inputs: {
      organization,
      mode: "commands",
      repositories: repository
    },
    ref: "main"
  };
}

function encodeRepository(repository) {
  const parts = String(repository).split("/");
  if (parts.length !== 2 || parts.some((part) => !part)) {
    throw new Error(`Invalid GitHub repository: ${repository}.`);
  }
  return parts.map(encodeURIComponent).join("/");
}

async function githubResponse(token, endpoint, options = {}) {
  return fetch(`https://api.github.com${endpoint}`, {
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
}

async function githubRequest(token, endpoint, options = {}) {
  const response = await githubResponse(token, endpoint, options);
  const text = await response.text();
  if (!response.ok) {
    throw new Error(
      `${options.method || "GET"} ${endpoint}: ${response.status} ${text.slice(0, 300)}`
    );
  }
  return text ? JSON.parse(text) : null;
}

export async function assertInstallationRepositoryScope(
  token,
  selectedRepository,
  repository,
  request = githubRequest
) {
  const result = await request(
    token,
    "/installation/repositories?per_page=100"
  );
  const selected = new Set(
    (result?.repositories || []).map((entry) => entry.full_name)
  );
  if (!selected.has(selectedRepository)) {
    throw new Error(
      `Installation scope failed: ${selectedRepository} is not selected.`
    );
  }
  if (selected.has(repository)) {
    throw new Error(
      `Installation isolation failed: ${repository} is unexpectedly selected.`
    );
  }
}

export async function assertDeniedRepositoryAccess(
  token,
  repository,
  request = githubResponse
) {
  const response = await request(
    token,
    `/repos/${encodeRepository(repository)}`
  );
  if ([403, 404].includes(response.status)) {
    return;
  }
  if (response.status === 200) {
    const body =
      typeof response.json === "function" ? await response.json() : response.body;
    const permissions = body?.permissions || {};
    if (
      !permissions.admin &&
      !permissions.maintain &&
      !permissions.push
    ) {
      return;
    }
  }
  throw new Error(
    `Installation isolation failed: ${repository} exposed privileged repository access.`
  );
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
  const deniedRepository = process.env.HAWK_E2E_DENIED_REPOSITORY?.trim();
  const token = process.env.HAWK_APP_TOKEN;
  const workflowToken = process.env.HAWK_WORKFLOW_TOKEN;
  const scenarios = parseScenarios(process.env.HAWK_E2E_SCENARIOS);
  if (!token || !workflowToken) {
    throw new Error("HAWK_APP_TOKEN and HAWK_WORKFLOW_TOKEN are required.");
  }

  if (deniedRepository) {
    await assertInstallationRepositoryScope(
      token,
      repository,
      deniedRepository
    );
    await assertDeniedRepositoryAccess(token, deniedRepository);
    console.log(
      `Installation isolation passed: ${repository} is selected and ${deniedRepository} is inaccessible.`
    );
  }

  const encodedRepository = encodeRepository(repository);
  const issue = await githubRequest(
    token,
    `/repos/${encodedRepository}/issues/${issueNumber}`
  );
  if (
    issue.state !== "open" ||
    issue.title !== "HawkOps Dependency Dashboard"
  ) {
    throw new Error("The E2E target is not an open HawkOps Dependency Dashboard.");
  }
  for (const scenario of scenarios) {
    const startedAt = new Date().toISOString();
    const commandComment = await githubRequest(
      token,
      `/repos/${encodedRepository}/issues/${issueNumber}/comments`,
      {
        body: JSON.stringify(buildScenarioComment(scenario)),
        method: "POST"
      }
    );
    if (!commandComment?.id) {
      throw new Error("GitHub did not return the created command comment.");
    }
    await githubRequest(
      workflowToken,
      "/repos/MrBoodj011/HawkOps/actions/workflows/github-events.yml/dispatches",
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
          comment.id > commandComment.id &&
          comment.body?.includes(responseMarkers[scenario])
      );
    }, `the GitHub-native ${scenario} confirmation`);
    if (!["apply", "retry"].includes(scenario)) {
      console.log(`GitHub-native ${scenario} scenario passed.`);
      continue;
    }
    const run = await waitFor(async () => {
      const result = await githubRequest(
        workflowToken,
        "/repos/MrBoodj011/HawkOps/actions/workflows/renovate.yml/runs?event=workflow_dispatch&per_page=30"
      );
      return result.workflow_runs.find(
        (workflowRun) =>
          workflowRun.created_at >= startedAt &&
          workflowRun.display_title?.includes(repository)
      );
    }, `the targeted HawkOps ${scenario} workflow`);
    const completed = await waitFor(async () => {
      const result = await githubRequest(
        workflowToken,
        `/repos/MrBoodj011/HawkOps/actions/runs/${run.id}`
      );
      return result.status === "completed" ? result : null;
    }, `the targeted HawkOps ${scenario} workflow to finish`, 1_800_000);
    if (completed.conclusion !== "success") {
      throw new Error(
        `Targeted HawkOps ${scenario} concluded with ${completed.conclusion}: ${completed.html_url}`
      );
    }
    console.log(
      `GitHub-native ${scenario} scenario passed: ${completed.html_url}`
    );
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}
