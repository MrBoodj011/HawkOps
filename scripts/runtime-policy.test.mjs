import assert from "node:assert/strict";
import test from "node:test";

import {
  createSnoozeRecord,
  encodeSnoozeMarker
} from "./dependency-intelligence.mjs";
import { buildRuntimePolicy } from "./runtime-policy.mjs";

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
  assert.deepEqual(policy.packageRules[0], {
    description:
      "Hawk snooze for @scope/package in Example/app until 2026-07-24T00:00:00.000Z",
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
  assert.deepEqual(policy.packageRules, []);
});
