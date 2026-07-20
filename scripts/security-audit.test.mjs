import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import {
  auditSecurityPosture,
  securityAuditMarkdown
} from "./security-audit.mjs";

async function fixture(workflow) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "hawk-audit-"));
  await fs.mkdir(path.join(root, ".github", "workflows"), { recursive: true });
  await fs.mkdir(path.join(root, "scripts"));
  await fs.writeFile(
    path.join(root, ".github", "workflows", "test.yml"),
    workflow
  );
  await fs.writeFile(
    path.join(root, ".github", "repository-settings.json"),
    JSON.stringify({
      actions: { allowedActions: "selected", shaPinningRequired: true }
    })
  );
  await fs.writeFile(
    path.join(root, "scripts", "register-github-app.mjs"),
    [
      "const permissions = {",
      'actions: "write", administration: "read", checks: "write",',
      'contents: "write", deployments: "read", issues: "write",',
      'members: "read", metadata: "read", pull_requests: "write",',
      'statuses: "write", vulnerability_alerts: "read", workflows: "write"',
      "};"
    ].join("\n")
  );
  return root;
}

test("security audit accepts pinned least-privilege workflows", async () => {
  const root = await fixture(
    [
      "name: test",
      "on: push",
      "permissions:",
      "  contents: read",
      "jobs:",
      "  test:",
      "    runs-on: ubuntu-latest",
      "    steps:",
      "      - uses: actions/checkout@9c091bb21b7c1c1d1991bb908d89e4e9dddfe3e0"
    ].join("\n")
  );
  const result = await auditSecurityPosture({ root });
  assert.equal(result.passed, true);
  assert.equal(result.findings.length, 0);
});

test("security audit blocks mutable actions and pull_request_target", async () => {
  const root = await fixture(
    [
      "name: unsafe",
      "on:",
      "  pull_request_target:",
      "permissions: write-all",
      "jobs:",
      "  unsafe:",
      "    runs-on: ubuntu-latest",
      "    steps:",
      "      - uses: actions/checkout@main"
    ].join("\n")
  );
  const result = await auditSecurityPosture({ root });
  assert.equal(result.passed, false);
  assert.deepEqual(
    result.findings.map((entry) => entry.id).sort(),
    ["pull-request-target", "unpinned-action", "write-all"]
  );
  assert.match(securityAuditMarkdown(result), /does not replace/);
});

test("security audit detects credential-shaped files", async () => {
  const root = await fixture("name: test\non: push\njobs: {}\n");
  await fs.writeFile(path.join(root, "private.pem"), "not-a-real-key");
  const result = await auditSecurityPosture({ root });
  assert.equal(result.findings[0].id, "credential-file");
});
