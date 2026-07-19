import { pathToFileURL } from "node:url";

import {
  isDependencyPull,
  validatePullOperation
} from "./pull-operations.mjs";

const apiVersion = "2022-11-28";
const failedCheckConclusions = new Set([
  "action_required",
  "cancelled",
  "failure",
  "startup_failure",
  "stale",
  "timed_out"
]);
const failedDeploymentStates = new Set(["error", "failure"]);
const markerPrefix = "<!-- hawk-post-merge-guardian:";
const repositoryPattern = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

function encodeRepository(repository) {
  return repository.split("/").map(encodeURIComponent).join("/");
}

function relevantChecks(checkRuns, mergeSha) {
  return checkRuns.filter(
    (check) => !check.head_sha || check.head_sha === mergeSha
  );
}

export function evaluatePostMergeSignals({
  checkRuns = [],
  deploymentStatuses = [],
  mergeSha,
  statuses = []
}) {
  const checks = relevantChecks(checkRuns, mergeSha);
  const failures = [
    ...checks
      .filter((check) => failedCheckConclusions.has(check.conclusion))
      .map((check) => ({
        kind: "check",
        name: check.name || "unnamed check",
        state: check.conclusion,
        url: check.html_url || check.details_url || null
      })),
    ...statuses
      .filter((status) => ["error", "failure"].includes(status.state))
      .map((status) => ({
        kind: "status",
        name: status.context || "commit status",
        state: status.state,
        url: status.target_url || null
      })),
    ...deploymentStatuses
      .filter(
        (status) =>
          (!status.sha || status.sha === mergeSha) &&
          failedDeploymentStates.has(status.state)
      )
      .map((status) => ({
        kind: "deployment",
        name: status.environment || "deployment",
        state: status.state,
        url: status.environment_url || status.target_url || null
      }))
  ];
  const pending =
    checks.some(
      (check) =>
        check.status !== "completed" ||
        (!check.conclusion && check.status !== "completed")
    ) ||
    statuses.some((status) => status.state === "pending") ||
    deploymentStatuses.some((status) =>
      ["in_progress", "pending", "queued", "waiting"].includes(status.state)
    );
  const signalCount =
    checks.length + statuses.length + deploymentStatuses.length;
  return {
    failures,
    healthy: signalCount > 0 && !pending && failures.length === 0,
    pending,
    signalCount
  };
}

export function guardianMarker({ mergeSha, pullNumber }) {
  return `${markerPrefix}${pullNumber}:${mergeSha} -->`;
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
        "User-Agent": "cybrense-hawk-post-merge-guardian",
        "X-GitHub-Api-Version": apiVersion,
        ...options.headers
      }
    });
    const text = await response.text();
    if (!response.ok) {
      const error = new Error(
        `${options.method || "GET"} ${endpoint}: ${response.status} ${text.slice(0, 300)}`
      );
      error.status = response.status;
      throw error;
    }
    return text ? JSON.parse(text) : null;
  }
}

async function collectDeploymentStatuses(client, repository, mergeSha) {
  const encoded = encodeRepository(repository);
  let deployments;
  try {
    deployments = await client.request(
      `/repos/${encoded}/deployments?sha=${encodeURIComponent(mergeSha)}&per_page=100`
    );
  } catch (error) {
    if ([403, 404].includes(error.status)) {
      console.warn(
        "Deployment visibility is unavailable; check-run and commit-status monitoring remains active."
      );
      return [];
    }
    throw error;
  }
  const values = [];
  for (const deployment of deployments) {
    const statuses = await client.request(
      `/repos/${encoded}/deployments/${encodeURIComponent(deployment.id)}/statuses?per_page=1`
    );
    values.push(
      ...statuses.map((status) => ({
        ...status,
        environment: deployment.environment,
        sha: deployment.sha
      }))
    );
  }
  return values;
}

async function collectSignals(client, repository, mergeSha) {
  const encoded = encodeRepository(repository);
  const [checks, status, deploymentStatuses] = await Promise.all([
    client.request(
      `/repos/${encoded}/commits/${encodeURIComponent(mergeSha)}/check-runs?per_page=100`
    ),
    client.request(
      `/repos/${encoded}/commits/${encodeURIComponent(mergeSha)}/status`
    ),
    collectDeploymentStatuses(client, repository, mergeSha)
  ]);
  return evaluatePostMergeSignals({
    checkRuns: checks.check_runs || [],
    deploymentStatuses,
    mergeSha,
    statuses: status.statuses || []
  });
}

async function alreadyProtected(client, repository, pullNumber, mergeSha) {
  const encoded = encodeRepository(repository);
  const [comments, pulls] = await Promise.all([
    client.request(
      `/repos/${encoded}/issues/${encodeURIComponent(pullNumber)}/comments?per_page=100`
    ),
    client.request(`/repos/${encoded}/pulls?state=open&per_page=100`)
  ]);
  const marker = guardianMarker({ mergeSha, pullNumber });
  return (
    comments.some((comment) => String(comment.body || "").includes(marker)) ||
    pulls.some((pull) =>
      String(pull.head?.ref || "").startsWith(
        `hawk/rollback-pr-${pullNumber}-`
      )
    )
  );
}

function regressionComment({ failures, mergeSha, pullNumber }) {
  return [
    "## Hawk Post-Merge Guardian detected a regression",
    "",
    `Hawk observed failing signals on merge commit \`${mergeSha}\` and dispatched a guarded rollback workflow.`,
    "",
    ...failures.map(
      (failure) =>
        `- **${failure.kind}** ${failure.name}: \`${failure.state}\`${failure.url ? ` ([evidence](${failure.url}))` : ""}`
    ),
    "",
    "The rollback is opened as a pull request. Required checks, review, and branch protection remain authoritative; Hawk never auto-merges it.",
    "",
    guardianMarker({ mergeSha, pullNumber })
  ].join("\n");
}

export async function runPostMergeGuardian({
  controlRef = "main",
  controlToken,
  fetchImplementation = fetch,
  maintainerRepository = "Cybrense-IT-Services/Hawk",
  maximumAttempts = 20,
  pullNumber,
  repository,
  sleep = (milliseconds) =>
    new Promise((resolve) => setTimeout(resolve, milliseconds)),
  stablePollsRequired = 3,
  targetToken,
  waitMs = 30_000
}) {
  if (
    !repositoryPattern.test(repository || "") ||
    !Number.isInteger(pullNumber) ||
    pullNumber < 1 ||
    !targetToken ||
    !controlToken
  ) {
    throw new Error(
      "A valid repository, pull request, target token, and control token are required."
    );
  }
  const target = new GitHubClient(targetToken, fetchImplementation);
  const control = new GitHubClient(controlToken, fetchImplementation);
  const encoded = encodeRepository(repository);
  const pull = await target.request(
    `/repos/${encoded}/pulls/${encodeURIComponent(pullNumber)}`
  );
  if (!isDependencyPull(pull)) {
    return { status: "ignored-untrusted-pull" };
  }
  const plan = validatePullOperation(pull, "rollback", repository);
  if (await alreadyProtected(
    target,
    repository,
    pullNumber,
    plan.mergeCommitSha
  )) {
    return { status: "rollback-already-protected" };
  }

  let stablePolls = 0;
  let latest = {
    failures: [],
    healthy: false,
    pending: true,
    signalCount: 0
  };
  for (let attempt = 1; attempt <= maximumAttempts; attempt += 1) {
    latest = await collectSignals(
      target,
      repository,
      plan.mergeCommitSha
    );
    if (latest.failures.length) {
      await control.request(
        `/repos/${encodeRepository(
          maintainerRepository
        )}/actions/workflows/rollback.yml/dispatches`,
        {
          body: JSON.stringify({
            inputs: {
              pull_number: String(pullNumber),
              repository,
              repository_name: repository.split("/")[1],
              repository_owner: repository.split("/")[0]
            },
            ref: controlRef
          }),
          method: "POST"
        }
      );
      await target.request(
        `/repos/${encoded}/issues/${encodeURIComponent(pullNumber)}/comments`,
        {
          body: JSON.stringify({
            body: regressionComment({
              failures: latest.failures,
              mergeSha: plan.mergeCommitSha,
              pullNumber
            })
          }),
          method: "POST"
        }
      );
      return {
        failures: latest.failures,
        mergeSha: plan.mergeCommitSha,
        status: "rollback-dispatched"
      };
    }
    stablePolls = latest.healthy ? stablePolls + 1 : 0;
    if (stablePolls >= stablePollsRequired) {
      return {
        mergeSha: plan.mergeCommitSha,
        signalCount: latest.signalCount,
        status: "healthy"
      };
    }
    if (attempt < maximumAttempts) {
      await sleep(waitMs);
    }
  }
  return {
    mergeSha: plan.mergeCommitSha,
    signalCount: latest.signalCount,
    status: latest.pending ? "monitoring-incomplete" : "insufficient-evidence"
  };
}

async function main() {
  const pullNumber = Number(process.env.HAWK_PULL_NUMBER);
  const result = await runPostMergeGuardian({
    controlRef: process.env.HAWK_CONTROL_REF || "main",
    controlToken: process.env.HAWK_CONTROL_TOKEN,
    maintainerRepository:
      process.env.HAWK_MAINTAINER_REPOSITORY ||
      "Cybrense-IT-Services/Hawk",
    maximumAttempts: Number(process.env.HAWK_GUARDIAN_ATTEMPTS || 20),
    pullNumber,
    repository: process.env.HAWK_REPOSITORY,
    stablePollsRequired: Number(
      process.env.HAWK_GUARDIAN_STABLE_POLLS || 3
    ),
    targetToken: process.env.HAWK_APP_TOKEN,
    waitMs: Number(process.env.HAWK_GUARDIAN_WAIT_MS || 30_000)
  });
  console.log(JSON.stringify(result, null, 2));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}
