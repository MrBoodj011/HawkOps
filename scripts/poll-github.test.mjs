import assert from "node:assert/strict";
import test from "node:test";

import {
  assertAllowedOrganization,
  isDependencyPullRequest,
  isHawkCommandComment,
  isReviewablePullRequest,
  normalizeAllowedOrganizations,
  wasClaimedByHawk
} from "./poll-github.mjs";

test("GitHub poller enforces the configured organization allowlist", () => {
  assert.deepEqual(
    [...normalizeAllowedOrganizations("Cybrense-IT-Services, ViperQB")],
    ["Cybrense-IT-Services", "ViperQB"]
  );
  assert.equal(
    assertAllowedOrganization(
      "ViperQB",
      "Cybrense-IT-Services,ViperQB"
    ),
    "ViperQB"
  );
  assert.throws(
    () =>
      assertAllowedOrganization(
        "Untrusted-Org",
        "Cybrense-IT-Services,ViperQB"
      ),
    /not present/
  );
});

test("GitHub poller recognizes exact HawkOps commands", () => {
  assert.equal(
    isHawkCommandComment({ body: "/hawk apply", id: 42 }),
    true
  );
  assert.equal(
    isHawkCommandComment({ body: "please /hawk apply", id: 42 }),
    false
  );
  assert.equal(isHawkCommandComment({ body: "/hawk apply" }), false);
});

test("GitHub poller retries interrupted claims and keeps terminal reactions idempotent", () => {
  assert.equal(
    wasClaimedByHawk([
      { content: "eyes", user: { login: "hawkops-maintainer[bot]" } }
    ]),
    false
  );
  assert.equal(
    wasClaimedByHawk([
      { content: "rocket", user: { login: "hawkops-maintainer[bot]" } }
    ]),
    true
  );
  assert.equal(
    wasClaimedByHawk([
      { content: "confused", user: { login: "hawkops-maintainer[bot]" } }
    ]),
    true
  );
  assert.equal(
    wasClaimedByHawk([
      { content: "eyes", user: { login: "another-bot[bot]" } }
    ]),
    false
  );
});

test("GitHub poller still identifies dependency pull requests", () => {
  assert.equal(
    isDependencyPullRequest({
      head: { ref: "renovate/react-19", sha: "abc" },
      number: 8,
      user: { login: "hawkops-maintainer[bot]" }
    }),
    true
  );
  assert.equal(
    isDependencyPullRequest({
      head: { ref: "feature/home", sha: "def" },
      labels: [],
      number: 9,
      user: { login: "developer" }
    }),
    false
  );
});

test("GitHub poller reviews every ready pull request", () => {
  assert.equal(
    isReviewablePullRequest({
      draft: false,
      head: { ref: "feature/home", sha: "def" },
      labels: [],
      number: 9,
      user: { login: "developer" }
    }),
    true
  );
  assert.equal(
    isReviewablePullRequest({
      draft: true,
      head: { sha: "def" },
      number: 9
    }),
    false
  );
  assert.equal(
    isReviewablePullRequest({
      head: {},
      number: 9
    }),
    false
  );
});
