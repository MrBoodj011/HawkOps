import assert from "node:assert/strict";
import test from "node:test";

import {
  assertAllowedOrganization,
  isDependencyPullRequest,
  isHawkCommandComment,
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

test("GitHub poller recognizes exact Hawk commands", () => {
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
      { content: "eyes", user: { login: "cybrense-hawk[bot]" } }
    ]),
    false
  );
  assert.equal(
    wasClaimedByHawk([
      { content: "rocket", user: { login: "cybrense-hawk[bot]" } }
    ]),
    true
  );
  assert.equal(
    wasClaimedByHawk([
      { content: "confused", user: { login: "cybrense-hawk[bot]" } }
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

test("GitHub poller limits PR intelligence to dependency pull requests", () => {
  assert.equal(
    isDependencyPullRequest({
      head: { ref: "renovate/react-19", sha: "abc" },
      number: 8,
      user: { login: "cybrense-hawk[bot]" }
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
