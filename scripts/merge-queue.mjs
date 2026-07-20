import fs from "node:fs/promises";
import { pathToFileURL } from "node:url";

const excludedRepositories = new Set([".github", "HawkOps", "cybrense-maintainer"]);
const allowedCheckConclusions = new Set(["neutral", "skipped", "success"]);

function encodeRepository(repository) {
  return repository.split("/").map(encodeURIComponent).join("/");
}

function labelNames(pull) {
  return new Set(
    (pull.labels || []).map((label) =>
      String(typeof label === "string" ? label : label?.name || "").toLowerCase()
    )
  );
}

export function evaluateMergeCandidate({
  botLogin = "hawkops-maintainer[bot]",
  checkRuns = [],
  pull,
  requireApproval = true,
  reviews = [],
  statusState = null,
  statuses = []
}) {
  const labels = labelNames(pull);
  const reasons = [];
  if (
    pull.user?.login !== botLogin &&
    !String(pull.head?.ref || "").startsWith("renovate/")
  ) {
    reasons.push("author is not HawkOps or Renovate");
  }
  if (!labels.has("hawk-merge-queue") || !labels.has("risk:low")) {
    reasons.push("missing guarded low-risk labels");
  }
  if (
    labels.has("security") ||
    labels.has("risk:moderate") ||
    labels.has("risk:high") ||
    labels.has("risk:critical")
  ) {
    reasons.push("security or elevated-risk label is present");
  }
  if (pull.draft) {
    reasons.push("pull request is a draft");
  }
  if (pull.mergeable !== true || pull.mergeable_state !== "clean") {
    reasons.push("pull request is not cleanly mergeable");
  }

  const checkSignals = checkRuns.length + statuses.length;
  if (!checkSignals) {
    reasons.push("no CI status signal exists");
  }
  if (
    checkRuns.some(
      (check) =>
        check.status !== "completed" ||
        !allowedCheckConclusions.has(check.conclusion)
    )
  ) {
    reasons.push("one or more check runs are not green");
  }
  if (
    statuses.some((status) => status.state !== "success") ||
    (statuses.length > 0 && statusState && statusState !== "success")
  ) {
    reasons.push("one or more commit statuses are not green");
  }

  const orderedReviews = [...reviews].sort((left, right) => {
    const leftTime = Date.parse(left.submitted_at || "");
    const rightTime = Date.parse(right.submitted_at || "");
    if (Number.isFinite(leftTime) && Number.isFinite(rightTime)) {
      return leftTime - rightTime;
    }
    return Number(left.id || 0) - Number(right.id || 0);
  });
  const latestReviews = new Map();
  for (const review of orderedReviews) {
    if (review.user?.login) {
      latestReviews.set(review.user.login, review);
    }
  }
  const latestReviewValues = [...latestReviews.values()];
  if (
    latestReviewValues.some((review) => review.state === "CHANGES_REQUESTED")
  ) {
    reasons.push("a reviewer requested changes");
  }
  if (
    requireApproval &&
    !latestReviewValues.some(
      (review) =>
        review.state === "APPROVED" &&
        Boolean(pull.head?.sha) &&
        review.commit_id === pull.head.sha
    )
  ) {
    reasons.push("an approval for the current head commit is required");
  }

  return {
    eligible: reasons.length === 0,
    reasons
  };
}

export class GitHubClient {
  constructor(token, fetchImplementation = fetch) {
    this.token = token;
    this.fetch = fetchImplementation;
  }

  async request(endpoint, options = {}) {
    const response = await this.fetch(`https://api.github.com${endpoint}`, {
      ...options,
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${this.token}`,
        "Content-Type": "application/json",
        "User-Agent": "cybrense-hawk-merge-queue",
        "X-GitHub-Api-Version": "2022-11-28",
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

  async paginate(endpoint) {
    const values = [];
    for (let page = 1; ; page += 1) {
      const separator = endpoint.includes("?") ? "&" : "?";
      const current = await this.request(
        `${endpoint}${separator}per_page=100&page=${page}`
      );
      values.push(...current);
      if (current.length < 100) {
        return values;
      }
    }
  }
}

async function inspectCandidate(client, repository, pullNumber, options) {
  const encoded = encodeRepository(repository);
  const pull = await client.request(
    `/repos/${encoded}/pulls/${encodeURIComponent(pullNumber)}`
  );
  const sha = pull.head.sha;
  const [checks, status, reviews] = await Promise.all([
    client.request(`/repos/${encoded}/commits/${sha}/check-runs?per_page=100`),
    client.request(`/repos/${encoded}/commits/${sha}/status`),
    client.paginate(`/repos/${encoded}/pulls/${pullNumber}/reviews`)
  ]);
  return {
    evaluation: evaluateMergeCandidate({
      ...options,
      checkRuns: checks.check_runs || [],
      pull,
      reviews,
      statusState: status.state,
      statuses: status.statuses || []
    }),
    pull
  };
}

function summaryMarkdown(results, mode) {
  return [
    "# HawkOps guarded merge queue",
    "",
    `Mode: **${mode}**`,
    "",
    "| Repository | Pull request | Result | Detail |",
    "| --- | ---: | --- | --- |",
    ...(results.length
      ? results.map(
          (result) =>
            `| \`${result.repository}\` | [#${result.number}](${result.url}) | ${result.status} | ${result.detail.replaceAll("|", "\\|")} |`
        )
      : ["| - | - | idle | No labeled low-risk pull requests found. |"]),
    ""
  ].join("\n");
}

export async function run({ fetchImplementation = fetch } = {}) {
  const token = process.env.GITHUB_TOKEN;
  if (!token) {
    throw new Error("GITHUB_TOKEN is required.");
  }
  const organization = process.env.HAWK_ORG || "Cybrense-IT-Services";
  const botLogin = process.env.HAWK_BOT_LOGIN || "hawkops-maintainer[bot]";
  const mode = process.env.RUN_MODE === "apply" ? "apply" : "dry-run";
  const requireApproval = process.env.HAWK_MERGE_REQUIRE_APPROVAL !== "false";
  const requested = new Set(
    (process.env.HAWK_REPOSITORIES || "")
      .split(",")
      .map((value) => value.trim())
      .filter(Boolean)
  );
  const client = new GitHubClient(token, fetchImplementation);
  const repositories = await client.paginate(
    `/orgs/${encodeURIComponent(organization)}/repos?type=all`
  );
  const selected = repositories.filter(
    (repository) =>
      repository.owner?.login === organization &&
      !repository.archived &&
      !repository.fork &&
      !excludedRepositories.has(repository.name) &&
      (!requested.size || requested.has(repository.full_name))
  );
  const results = [];

  for (const repository of selected) {
    const encoded = encodeRepository(repository.full_name);
    const pulls = await client.paginate(
      `/repos/${encoded}/pulls?state=open`
    );
    const candidates = pulls.filter((pull) =>
      labelNames(pull).has("hawk-merge-queue")
    );
    for (const candidate of candidates) {
      try {
        const { evaluation, pull } = await inspectCandidate(
          client,
          repository.full_name,
          candidate.number,
          { botLogin, requireApproval }
        );
        if (!evaluation.eligible) {
          results.push({
            detail: evaluation.reasons.join("; "),
            number: candidate.number,
            repository: repository.full_name,
            status: "skipped",
            url: candidate.html_url
          });
          continue;
        }
        if (mode === "dry-run") {
          results.push({
            detail: "all guarded merge conditions passed",
            number: candidate.number,
            repository: repository.full_name,
            status: "would-merge",
            url: candidate.html_url
          });
          continue;
        }
        const merge = await client.request(
          `/repos/${encoded}/pulls/${candidate.number}/merge`,
          {
            body: JSON.stringify({
              commit_title: `${pull.title} (#${pull.number})`,
              merge_method: "squash",
              sha: pull.head.sha
            }),
            method: "PUT"
          }
        );
        results.push({
          detail: merge.message || "squash merge completed",
          number: candidate.number,
          repository: repository.full_name,
          status: merge.merged ? "merged" : "not-merged",
          url: candidate.html_url
        });
      } catch (error) {
        results.push({
          detail: error.message,
          number: candidate.number,
          repository: repository.full_name,
          status: "error",
          url: candidate.html_url
        });
      }
    }
  }

  const summary = summaryMarkdown(results, mode);
  console.log(summary);
  if (process.env.GITHUB_STEP_SUMMARY) {
    await fs.appendFile(process.env.GITHUB_STEP_SUMMARY, summary);
  }
  if (results.some((result) => result.status === "error")) {
    process.exitCode = 1;
  }
  return results;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  run().catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}
