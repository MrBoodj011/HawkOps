import assert from "node:assert/strict";
import test from "node:test";

import { OrganizationGovernanceRegistry } from "./organization-governance.mjs";

function registry() {
  return new OrganizationGovernanceRegistry({
    schemaVersion: 1,
    defaults: {
      policyProfile: "balanced",
      repositoryPatterns: ["*"],
      retentionDays: 30
    },
    organizations: {
      Alpha: {
        delegatedAdmins: ["alice"],
        policyProfile: "strict",
        repositoryPatterns: ["api-*"],
        retentionDays: 120
      },
      Beta: {
        delegatedAdmins: ["bob"]
      }
    }
  });
}

test("organization governance resolves isolated policies and retention", () => {
  const value = registry().resolve("Alpha", "api-orders");
  assert.equal(value.policyProfile, "strict");
  assert.equal(value.retentionDays, 120);
  assert.deepEqual(value.delegatedAdmins, ["alice"]);
  assert.throws(
    () => registry().resolve("Alpha", "website"),
    /outside the organization policy scope/
  );
});

test("delegated administration remains organization scoped", () => {
  const value = registry();
  assert.equal(value.canAdminister("Alpha", "alice", "MEMBER"), true);
  assert.equal(value.canAdminister("Beta", "alice", "MEMBER"), false);
  assert.equal(value.canAdminister("Beta", "owner", "OWNER"), true);
});

test("a resolved policy cannot cross an organization boundary", () => {
  const value = registry();
  const alpha = value.resolve("Alpha", "api-orders");
  assert.equal(value.assertIsolation("Alpha", alpha), true);
  assert.throws(
    () => value.assertIsolation("Beta", alpha),
    /Cross-organization/
  );
});

test("governance rejects unsafe retention and duplicate tenant assumptions", () => {
  assert.throws(
    () =>
      new OrganizationGovernanceRegistry({
        schemaVersion: 1,
        defaults: {
          policyProfile: "balanced",
          repositoryPatterns: ["*"],
          retentionDays: 2
        },
        organizations: {}
      }),
    /between 7 and 400/
  );
});
