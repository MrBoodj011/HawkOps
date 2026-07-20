import assert from "node:assert/strict";
import test from "node:test";

import {
  buildAuditMarkdown,
  inspectInstallation
} from "./audit-installations.mjs";

const completePermissions = {
  actions: "write",
  administration: "read",
  checks: "write",
  contents: "write",
  deployments: "read",
  issues: "write",
  members: "read",
  metadata: "read",
  pull_requests: "write",
  statuses: "write",
  vulnerability_alerts: "read",
  workflows: "write"
};

test("installation audit accepts the reviewed permission set", () => {
  const result = inspectInstallation({
    account: { login: "Cybrense-IT-Services" },
    id: 42,
    permissions: completePermissions,
    repository_selection: "all",
    suspended_at: null
  });
  assert.equal(result.status, "healthy");
  assert.deepEqual(result.findings, []);
});

test("installation audit reports missing permissions", () => {
  const result = inspectInstallation({
    account: { login: "Example" },
    id: 43,
    permissions: { metadata: "read" },
    repository_selection: "selected",
    suspended_at: "2026-07-17T12:00:00Z"
  });
  assert.equal(result.status, "attention");
  assert.match(result.findings.join(" "), /suspended/);
  assert.match(result.findings.join(" "), /contents/);
  assert.match(
    buildAuditMarkdown({
      generatedAt: "2026-07-17",
      installations: [result],
      summary: { attention: 1, healthy: 0, total: 1 }
    }),
    /Example/
  );
});

test("installation audit rejects excessive and unexpected permissions", () => {
  const result = inspectInstallation({
    account: { login: "Example" },
    id: 44,
    permissions: {
      ...completePermissions,
      administration: "write",
      environments: "write"
    },
    repository_selection: "all",
    suspended_at: null
  });
  assert.equal(result.status, "attention");
  assert.match(result.findings.join(" "), /administration: over-privileged/);
  assert.match(result.findings.join(" "), /environments: unexpected write/);
});
