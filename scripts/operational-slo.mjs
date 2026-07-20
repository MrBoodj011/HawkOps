import fs from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

const defaultThresholds = Object.freeze({
  maximumMedianDurationMinutes: 30,
  maximumMedianMergeLeadHours: 72,
  maximumMedianQueueMinutes: 5,
  maximumStalledRuns: 0,
  minimumCompletedRuns: 10,
  minimumSuccessRate: 0.95
});

function finiteNumber(value, fallback) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function timestamp(value) {
  const parsed = Date.parse(value || "");
  return Number.isFinite(parsed) ? parsed : null;
}

function median(values) {
  const sorted = values
    .filter(Number.isFinite)
    .sort((left, right) => left - right);
  if (!sorted.length) {
    return null;
  }
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2
    ? sorted[middle]
    : (sorted[middle - 1] + sorted[middle]) / 2;
}

function rounded(value, digits = 2) {
  return Number.isFinite(value) ? Number(value.toFixed(digits)) : null;
}

function durationMinutes(start, end) {
  const startAt = timestamp(start);
  const endAt = timestamp(end);
  return startAt !== null && endAt !== null && endAt >= startAt
    ? (endAt - startAt) / 60_000
    : null;
}

function clean(value, limit = 300) {
  return String(value || "")
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, limit);
}

function thresholdConfiguration(value = {}) {
  return {
    maximumMedianDurationMinutes: finiteNumber(
      value.maximumMedianDurationMinutes,
      defaultThresholds.maximumMedianDurationMinutes
    ),
    maximumMedianMergeLeadHours: finiteNumber(
      value.maximumMedianMergeLeadHours,
      defaultThresholds.maximumMedianMergeLeadHours
    ),
    maximumMedianQueueMinutes: finiteNumber(
      value.maximumMedianQueueMinutes,
      defaultThresholds.maximumMedianQueueMinutes
    ),
    maximumStalledRuns: finiteNumber(
      value.maximumStalledRuns,
      defaultThresholds.maximumStalledRuns
    ),
    minimumCompletedRuns: finiteNumber(
      value.minimumCompletedRuns,
      defaultThresholds.minimumCompletedRuns
    ),
    minimumSuccessRate: finiteNumber(
      value.minimumSuccessRate,
      defaultThresholds.minimumSuccessRate
    )
  };
}

export function evaluateOperationalSlo({
  now = Date.now(),
  pulls = [],
  runs = [],
  thresholds = {},
  windowDays = 30
} = {}) {
  const policy = thresholdConfiguration(thresholds);
  const cutoff = now - Math.max(1, Number(windowDays) || 30) * 86_400_000;
  const recentRuns = runs.filter(
    (run) => (timestamp(run.created_at) ?? 0) >= cutoff
  );
  const completedRuns = recentRuns.filter(
    (run) =>
      run.status === "completed" &&
      !["neutral", "skipped"].includes(run.conclusion)
  );
  const successfulRuns = completedRuns.filter(
    (run) => run.conclusion === "success"
  );
  const queueMinutes = recentRuns
    .map((run) => durationMinutes(run.created_at, run.run_started_at))
    .filter(Number.isFinite);
  const durationValues = completedRuns
    .map((run) => durationMinutes(run.run_started_at, run.updated_at))
    .filter(Number.isFinite);
  const stalledRuns = recentRuns.filter((run) => {
    if (run.status !== "queued") {
      return false;
    }
    const createdAt = timestamp(run.created_at);
    return createdAt !== null && now - createdAt > 20 * 60_000;
  });
  const mergedPulls = pulls.filter((pull) => {
    const mergedAt = timestamp(pull.merged_at);
    return mergedAt !== null && mergedAt >= cutoff;
  });
  const mergeLeadHours = mergedPulls
    .map((pull) => {
      const minutes = durationMinutes(pull.created_at, pull.merged_at);
      return Number.isFinite(minutes) ? minutes / 60 : null;
    })
    .filter(Number.isFinite);
  const successRate = completedRuns.length
    ? successfulRuns.length / completedRuns.length
    : 0;
  const metrics = {
    completedRuns: completedRuns.length,
    failedRuns: completedRuns.length - successfulRuns.length,
    medianDurationMinutes: rounded(median(durationValues)),
    medianMergeLeadHours: rounded(median(mergeLeadHours)),
    medianQueueMinutes: rounded(median(queueMinutes)),
    mergedPulls: mergedPulls.length,
    stalledRuns: stalledRuns.length,
    successRate: rounded(successRate, 4),
    windowDays: Math.max(1, Number(windowDays) || 30)
  };
  const checks = [
    {
      actual: metrics.completedRuns,
      id: "evidence-volume",
      passed: metrics.completedRuns >= policy.minimumCompletedRuns,
      required: policy.minimumCompletedRuns
    },
    {
      actual: metrics.successRate,
      id: "workflow-success-rate",
      passed: metrics.successRate >= policy.minimumSuccessRate,
      required: policy.minimumSuccessRate
    },
    {
      actual: metrics.medianQueueMinutes,
      id: "median-queue-minutes",
      passed:
        metrics.medianQueueMinutes !== null &&
        metrics.medianQueueMinutes <= policy.maximumMedianQueueMinutes,
      required: policy.maximumMedianQueueMinutes
    },
    {
      actual: metrics.medianDurationMinutes,
      id: "median-duration-minutes",
      passed:
        metrics.medianDurationMinutes !== null &&
        metrics.medianDurationMinutes <= policy.maximumMedianDurationMinutes,
      required: policy.maximumMedianDurationMinutes
    },
    {
      actual: metrics.medianMergeLeadHours,
      id: "median-merge-lead-hours",
      passed:
        metrics.medianMergeLeadHours === null ||
        metrics.medianMergeLeadHours <= policy.maximumMedianMergeLeadHours,
      required: policy.maximumMedianMergeLeadHours
    },
    {
      actual: metrics.stalledRuns,
      id: "stalled-runs",
      passed: metrics.stalledRuns <= policy.maximumStalledRuns,
      required: policy.maximumStalledRuns
    }
  ];
  const failed = checks.filter((check) => !check.passed);
  let verdict = "Safe";
  if (
    failed.some((check) =>
      ["evidence-volume", "stalled-runs"].includes(check.id)
    ) ||
    metrics.successRate < Math.min(0.9, policy.minimumSuccessRate)
  ) {
    verdict = "Blocked";
  } else if (failed.length) {
    verdict = "Review required";
  }
  return {
    checks,
    generatedAt: new Date(now).toISOString(),
    metrics,
    policy,
    schemaVersion: 1,
    verdict
  };
}

export function renderOperationalSlo(report, repository = "unknown") {
  const percentage = (value) =>
    Number.isFinite(value) ? `${(value * 100).toFixed(1)}%` : "N/A";
  return [
    "<!-- hawkops-operational-slo:v1 -->",
    "# HawkOps operational SLO",
    "",
    `Repository: \`${clean(repository)}\``,
    `Verdict: **${report.verdict}**`,
    `Window: **${report.metrics.windowDays} days**`,
    "",
    "| Signal | Actual | Objective | Result |",
    "| --- | ---: | ---: | --- |",
    `| Completed workflow runs | ${report.metrics.completedRuns} | >= ${report.policy.minimumCompletedRuns} | ${report.checks[0].passed ? "pass" : "fail"} |`,
    `| Workflow success rate | ${percentage(report.metrics.successRate)} | >= ${percentage(report.policy.minimumSuccessRate)} | ${report.checks[1].passed ? "pass" : "fail"} |`,
    `| Median queue time | ${report.metrics.medianQueueMinutes ?? "N/A"} min | <= ${report.policy.maximumMedianQueueMinutes} min | ${report.checks[2].passed ? "pass" : "fail"} |`,
    `| Median workflow duration | ${report.metrics.medianDurationMinutes ?? "N/A"} min | <= ${report.policy.maximumMedianDurationMinutes} min | ${report.checks[3].passed ? "pass" : "fail"} |`,
    `| Median PR merge lead time | ${report.metrics.medianMergeLeadHours ?? "N/A"} h | <= ${report.policy.maximumMedianMergeLeadHours} h | ${report.checks[4].passed ? "pass" : "fail"} |`,
    `| Stalled queued runs | ${report.metrics.stalledRuns} | <= ${report.policy.maximumStalledRuns} | ${report.checks[5].passed ? "pass" : "fail"} |`,
    "",
    `Failed workflow runs: **${report.metrics.failedRuns}**`,
    `Merged pull requests observed: **${report.metrics.mergedPulls}**`,
    "",
    `Generated: \`${report.generatedAt}\``
  ].join("\n");
}

async function githubRequest(route, token, options = {}) {
  const response = await fetch(`https://api.github.com${route}`, {
    ...options,
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      "X-GitHub-Api-Version": "2022-11-28",
      ...options.headers
    }
  });
  if (!response.ok) {
    throw new Error(
      `GitHub request failed (${response.status}): ${clean(await response.text(), 1_000)}`
    );
  }
  return response.status === 204 ? null : response.json();
}

async function publishIssue({ body, repository, token }) {
  const issues = await githubRequest(
    `/repos/${repository}/issues?state=open&per_page=100`,
    token
  );
  const title = "HawkOps Operational SLO";
  const existing = issues.find(
    (issue) => !issue.pull_request && issue.title === title
  );
  if (existing) {
    await githubRequest(`/repos/${repository}/issues/${existing.number}`, token, {
      body: JSON.stringify({ body }),
      method: "PATCH"
    });
    return existing.number;
  }
  const created = await githubRequest(`/repos/${repository}/issues`, token, {
    body: JSON.stringify({ body, title }),
    method: "POST"
  });
  return created.number;
}

async function main() {
  const repository = process.env.HAWK_REPOSITORY || process.env.GITHUB_REPOSITORY;
  const token = process.env.GITHUB_TOKEN;
  if (!repository || !token) {
    throw new Error("HAWK_REPOSITORY/GITHUB_REPOSITORY and GITHUB_TOKEN are required.");
  }
  const [runResponse, pulls] = await Promise.all([
    githubRequest(`/repos/${repository}/actions/runs?per_page=100`, token),
    githubRequest(
      `/repos/${repository}/pulls?state=closed&sort=updated&direction=desc&per_page=100`,
      token
    )
  ]);
  const report = evaluateOperationalSlo({
    pulls,
    runs: runResponse.workflow_runs || [],
    thresholds: {
      maximumMedianDurationMinutes: process.env.HAWK_SLO_MAX_DURATION_MINUTES,
      maximumMedianMergeLeadHours: process.env.HAWK_SLO_MAX_MERGE_HOURS,
      maximumMedianQueueMinutes: process.env.HAWK_SLO_MAX_QUEUE_MINUTES,
      maximumStalledRuns: process.env.HAWK_SLO_MAX_STALLED_RUNS,
      minimumCompletedRuns: process.env.HAWK_SLO_MIN_RUNS,
      minimumSuccessRate: process.env.HAWK_SLO_MIN_SUCCESS_RATE
    },
    windowDays: process.env.HAWK_SLO_WINDOW_DAYS || 30
  });
  const markdown = renderOperationalSlo(report, repository);
  const directory = path.resolve("reports", "operational-slo");
  await fs.mkdir(directory, { recursive: true });
  await Promise.all([
    fs.writeFile(
      path.join(directory, "slo.json"),
      `${JSON.stringify(report, null, 2)}\n`
    ),
    fs.writeFile(path.join(directory, "slo.md"), `${markdown}\n`)
  ]);
  if (process.env.GITHUB_STEP_SUMMARY) {
    await fs.appendFile(process.env.GITHUB_STEP_SUMMARY, `${markdown}\n`);
  }
  if (process.env.HAWK_SLO_PUBLISH === "true") {
    const issue = await publishIssue({
      body: markdown,
      repository,
      token
    });
    console.log(`Operational SLO issue #${issue} updated.`);
  }
  console.log(
    `Operational SLO: ${report.verdict}; ${(report.metrics.successRate * 100).toFixed(1)}% workflow success.`
  );
  if (
    process.env.HAWK_ENFORCE_SLO === "true" &&
    report.verdict !== "Safe"
  ) {
    process.exitCode = 2;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}
