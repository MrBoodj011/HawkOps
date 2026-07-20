import assert from "node:assert/strict";
import test from "node:test";

import {
  DeadLetterQueue,
  executeResumableStages,
  IdempotencyJournal,
  runProductionFailureSimulation,
  withTokenRefresh
} from "./fault-injection.mjs";

test("the P0 failure simulation covers every required reliability scenario", async () => {
  const result = await runProductionFailureSimulation();
  assert.equal(result.passed, true);
  assert.deepEqual(
    result.scenarios.map((scenario) => scenario.name),
    [
      "api-outage",
      "expired-token",
      "duplicate-delivery",
      "rate-limit",
      "partial-rollout-replay",
      "rollback-failure-escalation"
    ]
  );
});

test("duplicate delivery IDs are rejected before side effects", () => {
  const journal = new IdempotencyJournal();
  assert.equal(journal.begin("github-delivery:123"), true);
  assert.equal(journal.begin("github-delivery:123"), false);
  assert.throws(() => journal.begin("../unsafe"), /bounded delivery/);
  assert.throws(() => journal.begin("github-delivery:123 "), /bounded delivery/);
});

test("token refresh happens once and does not hide permanent authorization errors", async () => {
  let refreshed = 0;
  assert.equal(
    await withTokenRefresh(
      async (token) => {
        if (token === "expired") {
          const error = new Error("expired");
          error.status = 401;
          throw error;
        }
        return token;
      },
      {
        refresh: async () => {
          refreshed += 1;
          return "new-token";
        },
        token: "expired"
      }
    ),
    "new-token"
  );
  assert.equal(refreshed, 1);
  await assert.rejects(
    withTokenRefresh(
      async () => {
        const error = new Error("forbidden");
        error.status = 403;
        throw error;
      },
      { refresh: async () => "unused", token: "valid" }
    ),
    /forbidden/
  );
});

test("resumable stages skip completed side effects", async () => {
  const calls = [];
  const state = await executeResumableStages({
    completed: new Set(["provider"]),
    stages: [
      { execute: async () => calls.push("provider"), id: "provider" },
      { execute: async () => calls.push("consumer"), id: "consumer" }
    ]
  });
  assert.deepEqual(calls, ["consumer"]);
  assert.deepEqual([...state], ["provider", "consumer"]);
});

test("dead-letter queue is bounded", () => {
  const queue = new DeadLetterQueue({ maximumEntries: 1 });
  queue.add({ error: new Error("one"), operation: "rollback" });
  assert.throws(
    () => queue.add({ error: new Error("two"), operation: "rollback" }),
    /capacity/
  );
});
