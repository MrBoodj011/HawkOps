import assert from "node:assert/strict";
import test from "node:test";

import {
  buildRepositoryPolicyRules,
  loadPolicyProfiles,
  normalizeRepositoryPolicy
} from "./policy-profiles.mjs";

test("policy catalog exposes strict, balanced, and fast profiles", () => {
  const catalog = loadPolicyProfiles();
  assert.equal(catalog.defaultProfile, "balanced");
  assert.deepEqual(Object.keys(catalog.profiles), ["strict", "balanced", "fast"]);
});

test("repository policy is normalized and rejects unknown fields", () => {
  assert.deepEqual(normalizeRepositoryPolicy({ profile: "strict" }), {
    dashboardRequired: true,
    profile: "strict",
    reviewers: [],
    securityReviewers: []
  });
  assert.throws(
    () => normalizeRepositoryPolicy({ profile: "balanced", surprise: true }),
    /Unknown Hawk policy field/
  );
});

test("repository policy creates scoped Renovate rules and reviewer routing", () => {
  const policy = buildRepositoryPolicyRules("Example/app", {
    dashboardRequired: false,
    profile: "fast",
    reviewers: ["maintainer"],
    securityReviewers: ["team:security"]
  });
  assert.equal(policy.dashboardRequired, false);
  assert.equal(policy.profile, "fast");
  assert.equal(policy.rules.length, 4);
  assert.deepEqual(policy.rules[0].matchRepositories, ["Example/app"]);
  assert.equal(policy.rules[0].minimumReleaseAge, "1 day");
  assert.deepEqual(policy.rules[2].additionalReviewers, ["maintainer"]);
  assert.deepEqual(policy.rules[3].additionalReviewers, ["team:security"]);
});
