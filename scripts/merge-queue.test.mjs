import assert from "node:assert/strict";
import test from "node:test";

import { evaluateMergeCandidate } from "./merge-queue.mjs";

function candidate(overrides = {}) {
  return {
    checkRuns: [
      { conclusion: "success", name: "test", status: "completed" }
    ],
    pull: {
      draft: false,
      head: { ref: "renovate/react-19", sha: "abc" },
      labels: [
        { name: "hawk-merge-queue" },
        { name: "risk:low" },
        { name: "risk-score:20" }
      ],
      mergeable: true,
      mergeable_state: "clean",
      user: { login: "hawkops-maintainer[bot]" }
    },
    reviews: [
      {
        commit_id: "abc",
        id: 1,
        state: "APPROVED",
        submitted_at: "2026-07-17T00:00:00.000Z",
        user: { login: "reviewer" }
      }
    ],
    statusState: "success",
    statuses: [],
    ...overrides
  };
}

test("evaluateMergeCandidate accepts only fully green approved low-risk PRs", () => {
  assert.deepEqual(evaluateMergeCandidate(candidate()), {
    eligible: true,
    reasons: []
  });
});

test("evaluateMergeCandidate refuses absent checks and approval", () => {
  const result = evaluateMergeCandidate(
    candidate({
      checkRuns: [],
      reviews: [],
      statusState: null
    })
  );
  assert.equal(result.eligible, false);
  assert.match(result.reasons.join(" "), /no CI status signal/);
  assert.match(result.reasons.join(" "), /approval for the current head commit/);
});

test("evaluateMergeCandidate refuses security and failed checks", () => {
  const value = candidate();
  value.pull.labels.push({ name: "security" });
  value.checkRuns[0].conclusion = "failure";
  value.statusState = "failure";
  const result = evaluateMergeCandidate(value);
  assert.equal(result.eligible, false);
  assert.match(result.reasons.join(" "), /elevated-risk/);
  assert.match(result.reasons.join(" "), /not green/);
});

test("evaluateMergeCandidate refuses non-HawkOps authors", () => {
  const value = candidate();
  value.pull.user.login = "random-user";
  value.pull.head.ref = "feature/manual";
  const result = evaluateMergeCandidate(value);
  assert.equal(result.eligible, false);
  assert.match(result.reasons.join(" "), /author is not HawkOps/);
});

test("evaluateMergeCandidate refuses an approval for an older commit", () => {
  const value = candidate();
  value.reviews[0].commit_id = "older-head";
  const result = evaluateMergeCandidate(value);
  assert.equal(result.eligible, false);
  assert.match(result.reasons.join(" "), /current head commit/);
});

test("evaluateMergeCandidate uses each reviewer's latest decision", () => {
  const value = candidate();
  value.reviews = [
    {
      commit_id: "abc",
      id: 2,
      state: "APPROVED",
      submitted_at: "2026-07-17T02:00:00.000Z",
      user: { login: "reviewer" }
    },
    {
      commit_id: "abc",
      id: 1,
      state: "CHANGES_REQUESTED",
      submitted_at: "2026-07-17T01:00:00.000Z",
      user: { login: "reviewer" }
    }
  ];
  assert.deepEqual(evaluateMergeCandidate(value), {
    eligible: true,
    reasons: []
  });
});
