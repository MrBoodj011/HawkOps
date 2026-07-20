import assert from "node:assert/strict";
import test from "node:test";

import {
  isDependencyPull,
  validatePullOperation
} from "./pull-operations.mjs";

const dependencyPull = {
  base: { ref: "main" },
  head: {
    ref: "renovate/eslint-10",
    repo: { full_name: "Example/app" },
    sha: "abc"
  },
  labels: [{ name: "dependencies" }],
  merge_commit_sha: "123",
  merged_at: "2026-07-18T00:00:00Z",
  number: 12,
  state: "open",
  title: "chore(deps): update eslint",
  user: { login: "hawkops-maintainer[bot]" }
};

test("dependency pull detection accepts HawkOps and Renovate evidence", () => {
  assert.equal(isDependencyPull(dependencyPull), true);
  assert.equal(
    isDependencyPull({
      head: { ref: "feature/user-code" },
      labels: [],
      user: { login: "developer" }
    }),
    false
  );
  assert.equal(
    isDependencyPull({
      head: { ref: "feature/user-code" },
      labels: [{ name: "dependencies" }],
      user: { login: "developer" }
    }),
    false
  );
});

test("rollback requires a merged trusted dependency pull", () => {
  assert.equal(
    validatePullOperation(dependencyPull, "rollback").mergeCommitSha,
    "123"
  );
  assert.throws(
    () =>
      validatePullOperation(
        { ...dependencyPull, merge_commit_sha: null, merged_at: null },
        "rollback"
      ),
    /merged/
  );
});

test("remediation requires an open trusted dependency pull", () => {
  assert.equal(
    validatePullOperation(dependencyPull, "remediate").headBranch,
    "renovate/eslint-10"
  );
  assert.throws(
    () => validatePullOperation({ ...dependencyPull, state: "closed" }, "remediate"),
    /open/
  );
  assert.throws(
    () =>
      validatePullOperation(
        {
          ...dependencyPull,
          head: {
            ...dependencyPull.head,
            repo: { full_name: "Outside/fork" }
          }
        },
        "remediate",
        "Example/app"
      ),
    /forks/
  );
});
