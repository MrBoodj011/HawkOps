import assert from "node:assert/strict";
import test from "node:test";

import { isTrustedCommandEvent } from "./github-events.mjs";
import { TenantVault } from "./platform-controls.mjs";

function commandPayload(owner = "External-Organization") {
  return {
    action: "created",
    comment: {
      author_association: "MEMBER",
      body: "/hawk status",
      user: { login: "external-maintainer" }
    },
    installation: { id: 9876 },
    issue: {
      labels: [{ name: "dependencies" }, { name: "hawk" }],
      state: "open",
      title: "HawkOps Dependency Dashboard"
    },
    repository: {
      full_name: `${owner}/hawk-e2e`,
      owner: { login: owner }
    }
  };
}

test("an explicitly allowed external organization can submit a trusted command", () => {
  assert.equal(
    isTrustedCommandEvent(commandPayload(), [
      "MrBoodj011",
      "External-Organization"
    ]),
    true
  );
});

test("an organization outside the allowlist is rejected", () => {
  assert.equal(
    isTrustedCommandEvent(commandPayload("Untrusted-Organization"), [
      "MrBoodj011",
      "External-Organization"
    ]),
    false
  );
});

test("a repository cannot cross an organization boundary through its full name", () => {
  const payload = commandPayload();
  payload.repository.full_name = "MrBoodj011/hawk-e2e";
  assert.equal(
    isTrustedCommandEvent(payload, ["External-Organization"]),
    false
  );
});

test("tenant envelopes remain isolated across organizations", () => {
  const vault = new TenantVault("multi-organization-test-key");
  const encrypted = vault.encrypt("External-Organization", {
    installationId: 9876
  });
  assert.deepEqual(vault.decrypt("External-Organization", encrypted), {
    installationId: 9876
  });
  assert.throws(
    () => vault.decrypt("MrBoodj011", encrypted),
    /Cross-tenant decryption is forbidden/
  );
});

