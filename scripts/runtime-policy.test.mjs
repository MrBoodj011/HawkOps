import assert from "node:assert/strict";
import test from "node:test";

import {
  createFreezeRecord,
  createZeroDayRecord,
  createSnoozeRecord,
  encodeFreezeMarker,
  encodeZeroDayMarker,
  encodeSnoozeMarker
} from "./dependency-intelligence.mjs";
import {
  buildRuntimePolicy,
  createRemediationRule,
  createZeroDayRule
} from "./runtime-policy.mjs";

test("buildRuntimePolicy creates repository-scoped disabled package rules", () => {
  const record = createSnoozeRecord({
    actor: "maintainer",
    createdAt: "2026-07-17T00:00:00.000Z",
    days: 7,
    packageName: "@scope/package"
  });
  const policy = buildRuntimePolicy(
    [
      {
        comments: [{ body: encodeSnoozeMarker(record) }],
        repository: "Example/app"
      }
    ],
    Date.parse("2026-07-18T00:00:00.000Z")
  );

  assert.equal(policy.snoozes.length, 1);
  assert.equal(policy.version, 2);
  assert.equal(policy.repositories[0].profile, "balanced");
  assert.deepEqual(policy.packageRules.at(-1), {
    description:
      "HawkOps snooze for @scope/package in Example/app until 2026-07-24T00:00:00.000Z",
    enabled: false,
    matchPackageNames: ["@scope/package"],
    matchRepositories: ["Example/app"]
  });
});

test("buildRuntimePolicy omits expired snoozes", () => {
  const record = createSnoozeRecord({
    actor: "maintainer",
    createdAt: "2026-07-01T00:00:00.000Z",
    days: 1,
    packageName: "react"
  });
  const policy = buildRuntimePolicy(
    [
      {
        comments: [{ body: encodeSnoozeMarker(record) }],
        repository: "Example/app"
      }
    ],
    Date.parse("2026-07-03T00:00:00.000Z")
  );
  assert.deepEqual(policy.snoozes, []);
  assert.equal(policy.packageRules.length, 2);
});

test("buildRuntimePolicy freezes only a repository with an invalid policy", () => {
  const policy = buildRuntimePolicy([
    {
      comments: [],
      policyError: "Unknown HawkOps policy field: unsafeField.",
      repository: "Example/broken-policy"
    },
    {
      comments: [],
      repository: "Example/healthy"
    }
  ]);

  assert.equal(policy.repositories[0].policyValid, false);
  assert.equal(policy.repositories[1].policyValid, true);
  assert.deepEqual(
    policy.packageRules.find((rule) =>
      rule.description?.startsWith("HawkOps repository policy validation failed")
    ),
    {
      description:
        "HawkOps repository policy validation failed; dependency updates are frozen",
      enabled: false,
      matchRepositories: ["Example/broken-policy"]
    }
  );
  assert.equal(
    policy.packageRules.some(
      (rule) =>
        rule.enabled === false &&
        rule.matchRepositories?.[0] === "Example/healthy"
    ),
    false
  );
});

test("buildRuntimePolicy honors the latest authorized operator freeze", () => {
  const record = createFreezeRecord({
    actor: "maintainer",
    createdAt: "2026-07-18T10:00:00.000Z"
  });
  const policy = buildRuntimePolicy([
    {
      comments: [{ body: encodeFreezeMarker(record) }],
      repository: "Example/frozen"
    }
  ]);
  assert.deepEqual(
    policy.packageRules.find((rule) =>
      rule.description?.startsWith("HawkOps operator freeze")
    ),
    {
      description: "HawkOps operator freeze for Example/frozen",
      enabled: false,
      matchRepositories: ["Example/frozen"]
    }
  );
});

test("createRemediationRule scopes an exact fallback to one repository", () => {
  assert.deepEqual(
    createRemediationRule({
      datasource: "npm",
      packageName: "@scope/package",
      repository: "Example/app",
      version: "9.41.2"
    }),
    {
      allowedVersions: "9.41.2",
      description:
        "HawkOps remediation fallback for @scope/package in Example/app",
      matchDatasources: ["npm"],
      matchPackageNames: ["@scope/package"],
      matchRepositories: ["Example/app"]
    }
  );
});

test("zero-day runtime policy blocks vulnerable versions and allows a fixed floor", () => {
  const record = createZeroDayRecord({
    actor: "hawkops-maintainer[bot]",
    advisoryId: "CVE-2026-12345",
    affectedVersion: "3.1.0",
    ecosystem: "npm",
    fixedVersion: "3.1.4",
    packageName: "unsafe-package",
    remediationDispatched: true
  });
  const policy = buildRuntimePolicy([
    {
      comments: [{ body: encodeZeroDayMarker(record) }],
      repository: "Example/app"
    }
  ]);
  assert.equal(policy.zeroDayRecords.length, 1);
  assert.deepEqual(
    policy.packageRules.find((rule) =>
      rule.description?.startsWith("HawkOps zero-day")
    ),
    createZeroDayRule({
      advisoryId: "CVE-2026-12345",
      datasource: "npm",
      fixedVersion: "3.1.4",
      packageName: "unsafe-package",
      repository: "Example/app"
    })
  );
});

test("zero-day runtime policy fully freezes a package without a fix", () => {
  assert.deepEqual(
    createZeroDayRule({
      advisoryId: "GHSA-TEST-1234-5678",
      datasource: "composer",
      packageName: "vendor/package",
      repository: "Example/api"
    }),
    {
      description:
        "HawkOps zero-day GHSA-TEST-1234-5678 containment for vendor/package in Example/api",
      enabled: false,
      matchDatasources: ["composer"],
      matchPackageNames: ["vendor/package"],
      matchRepositories: ["Example/api"]
    }
  );
});
