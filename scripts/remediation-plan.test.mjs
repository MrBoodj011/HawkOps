import assert from "node:assert/strict";
import test from "node:test";

import {
  buildAutonomousRemediationPlan,
  buildRemediationReport,
  parseRemediationRequest,
  planRemediation,
  selectFallbackVersion
} from "./remediation-plan.mjs";

test("fallback selection keeps a failed major update on the current major", () => {
  assert.equal(
    selectFallbackVersion({
      current: "9.39.0",
      target: "10.0.0",
      versions: ["9.39.0", "9.40.0", "9.41.2", "10.0.0"]
    }),
    "9.41.2"
  );
});

test("fallback selection keeps a failed minor update on the current minor", () => {
  assert.equal(
    selectFallbackVersion({
      current: "5.1.0",
      target: "5.3.0",
      versions: ["5.1.0", "5.1.4", "5.2.0", "5.3.0"]
    }),
    "5.1.4"
  );
});

test("remediation request parses trusted Renovate-style metadata", () => {
  assert.deepEqual(
    parseRemediationRequest({
      body: "Update dependency react from 18.3.0 to 19.1.0",
      labels: [{ name: "datasource:npm" }],
      title: "chore(deps): update dependency react"
    }),
    {
      current: "18.3.0",
      datasource: "npm",
      packageName: "react",
      target: "19.1.0"
    }
  );
});

test("planRemediation obtains registry versions and explains the fallback", async () => {
  const plan = await planRemediation({
    fetchImplementation: async () => ({
      json: async () => ({
        versions: {
          "18.3.0": {},
          "18.3.2": {},
          "19.1.0": {}
        }
      }),
      ok: true
    }),
    pull: {
      body: "Update dependency react from 18.3.0 to 19.1.0",
      title: "chore(deps): update dependency react"
    }
  });
  assert.equal(plan.available, true);
  assert.equal(plan.fallbackVersion, "18.3.2");
  assert.match(buildRemediationReport(plan, 7), /lower-risk fallback/);
});

test("autonomous remediation turns failure evidence into a guarded plan", () => {
  const value = buildAutonomousRemediationPlan({
    failedChecks: [
      "ERESOLVE peer dependency conflict",
      "Database migration validation failed"
    ],
    plan: {
      available: true,
      current: "18.3.0",
      datasource: "npm",
      fallbackVersion: "18.3.2",
      packageName: "react"
    },
    repositoryFiles: ["package.json", "package-lock.json"]
  });
  assert.equal(value.executable, true);
  assert.match(value.lockfileCommand, /--ignore-scripts/);
  assert.deepEqual(value.evidence.failureSignals, [
    "dependency-resolution",
    "schema-migration"
  ]);
  assert.match(value.rollback, /18\.3\.0/);
});
