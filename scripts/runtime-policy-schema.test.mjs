import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

import { buildRuntimePolicy } from "./runtime-policy.mjs";

const require = createRequire(import.meta.url);
const { isSafeRuntimeRule } = require("./runtime-policy-schema.cjs");

test("runtime policy schema accepts only generated repository-scoped rules", () => {
  const policy = buildRuntimePolicy([
    {
      comments: [],
      policy: {
        profile: "strict",
        reviewers: ["maintainer"],
        securityReviewers: ["team:security"]
      },
      repository: "Example/app"
    },
    {
      comments: [],
      policyError: "Invalid policy",
      repository: "Example/frozen"
    }
  ]);

  assert.equal(policy.packageRules.every(isSafeRuntimeRule), true);
});

test("runtime policy schema rejects null, extra keys, and enabled injection", () => {
  assert.equal(isSafeRuntimeRule(null), false);
  assert.equal(
    isSafeRuntimeRule({
      description: "HawkOps balanced stability policy for Example/app",
      enabled: true,
      matchRepositories: ["Example/app"],
      minimumReleaseAge: "1 day"
    }),
    false
  );
  assert.equal(
    isSafeRuntimeRule({
      description: "HawkOps reviewer routing for Example/app",
      additionalReviewers: ["maintainer", "bad reviewer"],
      matchRepositories: ["Example/app"]
    }),
    false
  );
});
