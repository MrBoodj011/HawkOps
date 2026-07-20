import assert from "node:assert/strict";
import test from "node:test";

import {
  buildAutonomousRemediationPlan,
  buildRemediationReport,
  collectPullEvidence,
  inferRemediationRequestFromFiles,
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

test("remediation request reads exact npm versions from a manifest patch", () => {
  const files = [
    {
      filename: "package.json",
      patch: [
        "@@ -73,7 +73,7 @@",
        '-    "recharts": "^2.15.4",',
        '+    "recharts": "^3.0.0",'
      ].join("\n"),
      status: "modified"
    }
  ];
  assert.deepEqual(
    inferRemediationRequestFromFiles(
      { title: "fix(deps): update dependency recharts to v3" },
      files
    ),
    {
      current: "2.15.4",
      datasource: "npm",
      packageName: "recharts",
      target: "3.0.0"
    }
  );
  assert.deepEqual(
    parseRemediationRequest(
      { title: "fix(deps): update dependency recharts to v3" },
      files
    ),
    {
      current: "2.15.4",
      datasource: "npm",
      packageName: "recharts",
      target: "3.0.0"
    }
  );
});

test("manifest inference refuses ambiguous multi-package patches", () => {
  assert.equal(
    inferRemediationRequestFromFiles(
      { title: "fix(deps): update dependencies" },
      [
        {
          filename: "package.json",
          patch: [
            '-    "alpha": "^1.0.0",',
            '+    "alpha": "^2.0.0",',
            '-    "beta": "^3.0.0",',
            '+    "beta": "^4.0.0",'
          ].join("\n")
        }
      ]
    ),
    null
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
    changedFiles: [
      { filename: "package.json", status: "modified" },
      { filename: "src/client.js", status: "modified" }
    ],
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
    repositoryFiles: ["package.json", "package-lock.json", "src/client.js"]
  });
  assert.equal(value.executable, true);
  assert.match(value.lockfileCommand, /--ignore-scripts/);
  assert.deepEqual(value.evidence.failureSignals, [
    "dependency-resolution",
    "schema-migration"
  ]);
  assert.match(value.rollback, /18\.3\.0/);
  assert.equal(value.testGeneration.candidates.length, 1);
  assert.equal(
    value.allowedFiles.includes(value.testGeneration.candidates[0].testFile),
    true
  );
  assert.equal(value.migrationEngine.maximumAttempts, 3);
  assert.equal(
    value.migrationEngine.ecosystems.includes("database-schema"),
    true
  );
  assert.deepEqual(value.migrationEngine.operations.sort(), [
    "json-delete",
    "json-set",
    "replace-exact"
  ]);
  assert.match(value.tests.at(-1), /node --test hawk-tests/);
});

test("autonomous remediation refuses execution without failed-check evidence", () => {
  const value = buildAutonomousRemediationPlan({
    failedChecks: [],
    plan: {
      available: true,
      current: "18.3.0",
      datasource: "npm",
      fallbackVersion: "18.3.2",
      packageName: "react"
    }
  });
  assert.equal(value.executable, false);
  assert.match(value.reason, /No failed check/);
});

test("autonomous remediation keeps a verified target for source repair", () => {
  const value = buildAutonomousRemediationPlan({
    failedChecks: [
      "src/client.ts(4,12): error TS2551: Property 'sendAsync' does not exist. Did you mean 'send'?"
    ],
    plan: {
      available: false,
      current: "1.0.0",
      datasource: "npm",
      packageName: "client-sdk",
      reason: "No lower fallback.",
      target: "2.0.0",
      targetVerified: true
    },
    repositoryFiles: ["package.json", "package-lock.json"]
  });
  assert.equal(value.executable, true);
  assert.equal(value.mode, "source-repair");
  assert.equal(value.targetVersion, "2.0.0");
  assert.equal(value.autoFix.maxAttempts, 2);
  assert.deepEqual(value.evidence.failureSignals, [
    "semantic-compatibility"
  ]);
});

test("dependency resolution failures remain on a lower-risk fallback", () => {
  const value = buildAutonomousRemediationPlan({
    failedChecks: [
      "npm error ERESOLVE unable to resolve peer dependency"
    ],
    plan: {
      available: true,
      current: "1.0.0",
      datasource: "npm",
      fallbackVersion: "1.4.2",
      packageName: "client-sdk",
      target: "2.0.0",
      targetVerified: true
    },
    repositoryFiles: ["package.json", "package-lock.json"]
  });
  assert.equal(value.mode, "version-fallback");
  assert.equal(value.targetVersion, "1.4.2");
});

test("source repair never promotes an unstable target", () => {
  const value = buildAutonomousRemediationPlan({
    failedChecks: [
      "src/client.ts(1,8): error TS2551: Property 'old' does not exist. Did you mean 'next'?"
    ],
    plan: {
      available: true,
      current: "1.0.0",
      datasource: "npm",
      fallbackVersion: "1.4.2",
      packageName: "client-sdk",
      target: "2.0.0-beta.1",
      targetVerified: true
    },
    repositoryFiles: ["package.json"]
  });
  assert.equal(value.mode, "version-fallback");
  assert.equal(value.targetVersion, "1.4.2");
});

test("pull evidence combines failed checks, annotations, statuses, and files", async () => {
  const request = async (_token, endpoint) => {
    if (endpoint.includes("/pulls/7/files")) {
      return [
        {
          filename: "package.json",
          patch: '-    "react": "^18.3.0"\n+    "react": "^19.1.0"',
          status: "modified"
        }
      ];
    }
    if (endpoint.includes("/check-runs/7/annotations")) {
      return [
        {
          annotation_level: "failure",
          message: "Type mismatch",
          path: "src/app.ts",
          start_line: 4
        }
      ];
    }
    if (endpoint.includes("/check-runs?")) {
      return {
        check_runs: [
          {
            conclusion: "failure",
            id: 7,
            name: "validate",
            output: { summary: "Tests failed" }
          },
          {
            conclusion: "success",
            id: 8,
            name: "lint"
          }
        ]
      };
    }
    if (endpoint.endsWith("/status")) {
      return {
        statuses: [
          {
            context: "deployment",
            description: "Canary failed",
            state: "error"
          }
        ]
      };
    }
    return {
      tree: [
        { path: "package.json", type: "blob" },
        { path: "src", type: "tree" }
      ]
    };
  };
  const value = await collectPullEvidence({
    pull: {
      base: { ref: "main" },
      head: { sha: "abc" },
      number: 7
    },
    repository: "Example/app",
    request,
    token: "token"
  });
  assert.equal(value.failedChecks.length, 2);
  assert.match(value.failedChecks[0].log, /Type mismatch/);
  assert.equal(value.changedFiles[0].filename, "package.json");
  assert.deepEqual(value.repositoryFiles, ["package.json"]);
});
