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
    approvedRegistries: [],
    dashboardRequired: true,
    deniedPackages: [],
    incidentMode: false,
    maintenanceWindows: [],
    maximumRiskScore: 60,
    profile: "strict",
    reachabilityRequired: true,
    reviewers: [],
    scorecardMinimum: 8,
    securityReviewers: []
  });
  assert.throws(
    () => normalizeRepositoryPolicy({ profile: "balanced", surprise: true }),
    /Unknown HawkOps policy field/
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
  assert.equal(policy.securityPolicy.maximumRiskScore, 90);
});

test("repository policy supports registries, maintenance windows, and blocked packages", () => {
  const policy = buildRepositoryPolicyRules("Example/app", {
    approvedRegistries: ["https://registry.npmjs.org"],
    deniedPackages: ["unsafe-package"],
    maintenanceWindows: ["after 10pm every weekday"],
    maximumRiskScore: 45,
    profile: "balanced",
    reachabilityRequired: true,
    scorecardMinimum: 8.5
  });
  assert.equal(policy.rules.at(-3).enabled, false);
  assert.deepEqual(policy.rules.at(-2).registryUrls, [
    "https://registry.npmjs.org"
  ]);
  assert.deepEqual(policy.rules.at(-1).schedule, [
    "after 10pm every weekday"
  ]);
  assert.deepEqual(policy.securityPolicy, {
    approvedRegistries: ["https://registry.npmjs.org"],
    deniedPackages: ["unsafe-package"],
    incidentMode: false,
    maximumRiskScore: 45,
    reachabilityRequired: true,
    scorecardMinimum: 8.5
  });
});
