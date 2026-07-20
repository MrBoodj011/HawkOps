import assert from "node:assert/strict";
import test from "node:test";

import {
  applyRepositorySettings,
  buildBranchProtection,
  buildSecurityPatch
} from "./repository-settings.mjs";

test("branch protection requires reviewed pull requests and passing checks", () => {
  const result = buildBranchProtection({
    branch: "main",
    dismissStaleReviews: true,
    enforceAdmins: true,
    requiredApprovingReviewCount: 1,
    requiredChecks: ["validate", "Analyze JavaScript"],
    requiredConversationResolution: true,
    requiredLinearHistory: true
  });

  assert.equal(result.required_status_checks.strict, true);
  assert.deepEqual(result.required_status_checks.checks, [
    { context: "validate" },
    { context: "Analyze JavaScript" }
  ]);
  assert.equal(
    result.required_pull_request_reviews.required_approving_review_count,
    1
  );
  assert.equal(result.required_conversation_resolution, true);
});

test("security policy enables Advanced Security and push protection", () => {
  assert.deepEqual(
    buildSecurityPatch({
      advancedSecurity: true,
      secretScanning: true,
      secretScanningNonProviderPatterns: true,
      secretScanningPushProtection: true,
      secretScanningValidityChecks: true
    }),
    {
      security_and_analysis: {
        advanced_security: { status: "enabled" },
        secret_scanning: { status: "enabled" },
        secret_scanning_non_provider_patterns: { status: "enabled" },
        secret_scanning_push_protection: { status: "enabled" },
        secret_scanning_validity_checks: { status: "enabled" }
      }
    }
  );
});

test("unsupported paid controls are reported as plan-blocked", async () => {
  const policy = {
    actions: {
      allowedActions: "selected",
      githubOwnedAllowed: true,
      patternsAllowed: [],
      shaPinningRequired: true,
      verifiedAllowed: false
    },
    branchProtection: {
      branch: "main",
      dismissStaleReviews: true,
      enforceAdmins: true,
      requiredApprovingReviewCount: 1,
      requiredChecks: ["validate"],
      requiredConversationResolution: true,
      requiredLinearHistory: true
    },
    security: {
      advancedSecurity: true,
      privateVulnerabilityReporting: true,
      secretScanning: true,
      secretScanningNonProviderPatterns: true,
      secretScanningPushProtection: true,
      secretScanningValidityChecks: true
    }
  };
  const fetchImplementation = async (url, options = {}) => {
    if (options.method === "PATCH") {
      return new Response(
        JSON.stringify({ message: "Advanced security has not been purchased." }),
        { status: 422 }
      );
    }
    if (url.endsWith("/protection")) {
      return new Response(JSON.stringify({ message: "Upgrade required." }), {
        status: 403
      });
    }
    return new Response(null, { status: 204 });
  };

  const results = await applyRepositorySettings({
    fetchImplementation,
    policy,
    repository: "Example/HawkOps",
    token: "test-token"
  });

  assert.deepEqual(
    results.map(({ name, status }) => ({ name, status })),
    [
      { name: "Dependabot alerts", status: "enabled" },
      { name: "private vulnerability reporting", status: "enabled" },
      {
        name: "Advanced Security and secret scanning",
        status: "plan-blocked"
      },
      { name: "Actions allowlist and SHA pinning", status: "enabled" },
      { name: "Actions selected policy", status: "enabled" },
      { name: "main branch protection", status: "plan-blocked" }
    ]
  );
});
