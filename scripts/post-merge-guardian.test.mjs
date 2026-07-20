import assert from "node:assert/strict";
import test from "node:test";

import {
  evaluatePostMergeSignals,
  guardianMarker,
  runPostMergeGuardian
} from "./post-merge-guardian.mjs";

const mergedPull = {
  base: { ref: "main" },
  head: {
    ref: "renovate/react-19",
    repo: { full_name: "Example/app" }
  },
  merge_commit_sha: "merge123",
  merged_at: "2026-07-19T00:00:00Z",
  number: 7,
  state: "closed",
  title: "chore(deps): update react",
  user: { login: "hawkops-maintainer[bot]" }
};

test("post-merge signal evaluation ties failures to the merge commit", () => {
  const result = evaluatePostMergeSignals({
    checkRuns: [
      {
        conclusion: "failure",
        head_sha: "merge123",
        name: "CI",
        status: "completed"
      },
      {
        conclusion: "failure",
        head_sha: "unrelated",
        name: "Other",
        status: "completed"
      }
    ],
    deploymentStatuses: [
      {
        environment: "production",
        sha: "merge123",
        state: "failure"
      }
    ],
    mergeSha: "merge123",
    statuses: []
  });

  assert.equal(result.failures.length, 2);
  assert.equal(result.healthy, false);
  assert.equal(result.pending, false);
});

test("post-merge signal evaluation requires real completed evidence", () => {
  assert.deepEqual(
    evaluatePostMergeSignals({ mergeSha: "merge123" }),
    {
      failures: [],
      healthy: false,
      pending: false,
      signalCount: 0
    }
  );
  assert.equal(
    evaluatePostMergeSignals({
      checkRuns: [
        {
          conclusion: "success",
          head_sha: "merge123",
          name: "CI",
          status: "completed"
        }
      ],
      mergeSha: "merge123"
    }).healthy,
    true
  );
});

test("guardian dispatches a guarded rollback exactly once on regression", async () => {
  const calls = [];
  const fetchImplementation = async (url, options = {}) => {
    calls.push({ options, url });
    let value = {};
    if (url.endsWith("/pulls/7")) {
      value = mergedPull;
    } else if (url.includes("/issues/7/comments?")) {
      value = [];
    } else if (url.includes("/pulls?state=open")) {
      value = [];
    } else if (url.includes("/check-runs")) {
      value = {
        check_runs: [
          {
            conclusion: "failure",
            head_sha: "merge123",
            html_url: "https://github.com/Example/app/actions/runs/1",
            name: "CI",
            status: "completed"
          }
        ]
      };
    } else if (url.endsWith("/commits/merge123/status")) {
      value = { statuses: [] };
    } else if (url.includes("/deployments?")) {
      value = [];
    }
    return {
      ok: true,
      status: options.method === "POST" ? 204 : 200,
      text: async () =>
        options.method === "POST" ? "" : JSON.stringify(value)
    };
  };

  const result = await runPostMergeGuardian({
    controlToken: "control",
    fetchImplementation,
    maximumAttempts: 1,
    pullNumber: 7,
    repository: "Example/app",
    stablePollsRequired: 1,
    targetToken: "target"
  });

  assert.equal(result.status, "rollback-dispatched");
  const dispatch = calls.find((call) =>
    call.url.endsWith("/actions/workflows/rollback.yml/dispatches")
  );
  assert.deepEqual(JSON.parse(dispatch.options.body).inputs, {
    pull_number: "7",
    repository: "Example/app",
    repository_name: "app",
    repository_owner: "Example"
  });
  const comment = calls.find(
    (call) =>
      call.url.endsWith("/issues/7/comments") &&
      call.options.method === "POST"
  );
  assert.ok(
    JSON.parse(comment.options.body).body.includes(
      guardianMarker({ mergeSha: "merge123", pullNumber: 7 })
    )
  );
});

test("guardian stops when a rollback marker already exists", async () => {
  const marker = guardianMarker({
    mergeSha: "merge123",
    pullNumber: 7
  });
  const calls = [];
  const fetchImplementation = async (url, options = {}) => {
    calls.push({ options, url });
    const value = url.endsWith("/pulls/7")
      ? mergedPull
      : url.includes("/issues/7/comments?")
        ? [{ body: marker }]
        : [];
    return {
      ok: true,
      status: 200,
      text: async () => JSON.stringify(value)
    };
  };

  const result = await runPostMergeGuardian({
    controlToken: "control",
    fetchImplementation,
    maximumAttempts: 1,
    pullNumber: 7,
    repository: "Example/app",
    targetToken: "target"
  });

  assert.equal(result.status, "rollback-already-protected");
  assert.equal(
    calls.some((call) =>
      call.url.endsWith("/actions/workflows/rollback.yml/dispatches")
    ),
    false
  );
});

test("guardian keeps check monitoring active when deployment visibility is unavailable", async () => {
  const fetchImplementation = async (url, options = {}) => {
    let value = {};
    let status = 200;
    if (url.endsWith("/pulls/7")) {
      value = mergedPull;
    } else if (url.includes("/issues/7/comments?")) {
      value = [];
    } else if (url.includes("/pulls?state=open")) {
      value = [];
    } else if (url.includes("/check-runs")) {
      value = {
        check_runs: [
          {
            conclusion: "success",
            head_sha: "merge123",
            name: "CI",
            status: "completed"
          }
        ]
      };
    } else if (url.endsWith("/commits/merge123/status")) {
      value = { statuses: [] };
    } else if (url.includes("/deployments?")) {
      status = 403;
      value = { message: "Resource not accessible by integration" };
    }
    return {
      ok: status >= 200 && status < 300,
      status,
      text: async () => JSON.stringify(value)
    };
  };

  const result = await runPostMergeGuardian({
    controlToken: "control",
    fetchImplementation,
    maximumAttempts: 1,
    pullNumber: 7,
    repository: "Example/app",
    stablePollsRequired: 1,
    targetToken: "target"
  });

  assert.equal(result.status, "healthy");
  assert.equal(result.signalCount, 1);
});
