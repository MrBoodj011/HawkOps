import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { auditSecurityPosture } from "./security-audit.mjs";

async function fixture(workflow) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "hawkops-adversarial-"));
  await fs.mkdir(path.join(root, ".github", "workflows"), { recursive: true });
  await fs.mkdir(path.join(root, "scripts"), { recursive: true });
  await fs.writeFile(
    path.join(root, ".github", "workflows", "attack.yml"),
    workflow
  );
  await fs.writeFile(
    path.join(root, "scripts", "register-github-app.mjs"),
    Object.entries({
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
    })
      .map(([name, level]) => `${name}: "${level}"`)
      .join("\n")
  );
  await fs.writeFile(
    path.join(root, ".github", "repository-settings.json"),
    JSON.stringify({
      actions: {
        allowedActions: "selected",
        shaPinningRequired: true
      }
    })
  );
  return root;
}

test("audit blocks pull_request_target and mutable Actions", async () => {
  const root = await fixture([
    "on:",
    "  pull_request_target:",
    "permissions: write-all",
    "jobs:",
    "  attack:",
    "    runs-on: ubuntu-latest",
    "    steps:",
    "      - uses: actions/checkout@main"
  ].join("\n"));
  const report = await auditSecurityPosture({ root });
  assert.equal(report.passed, false);
  assert.ok(report.findings.some((entry) => entry.id === "pull-request-target"));
  assert.ok(report.findings.some((entry) => entry.id === "write-all"));
  assert.ok(report.findings.some((entry) => entry.id === "unpinned-action"));
});

test("audit blocks credential-shaped files", async () => {
  const root = await fixture([
    "on: workflow_dispatch",
    "permissions:",
    "  contents: read",
    "jobs: {}"
  ].join("\n"));
  await fs.writeFile(path.join(root, "private.pem"), "not-a-real-secret");
  const report = await auditSecurityPosture({ root });
  assert.ok(report.findings.some((entry) => entry.id === "credential-file"));
});
