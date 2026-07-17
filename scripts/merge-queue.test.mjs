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
      user: { login: "cybrense-hawk[bot]" }
    },
    reviews: [{ state: "APPROVED", user: { login: "reviewer" } }],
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
  assert.match(result.reasons.join(" "), /approving review/);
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

test("evaluateMergeCandidate refuses non-Hawk authors", () => {
  const value = candidate();
  value.pull.user.login = "random-user";
  value.pull.head.ref = "feature/manual";
  const result = evaluateMergeCandidate(value);
  assert.equal(result.eligible, false);
  assert.match(result.reasons.join(" "), /author is not Hawk/);
});
