import assert from "node:assert/strict";
import test from "node:test";

import {
  assertRepositoryDenied,
  buildApplyComment,
  buildPollDispatch,
  buildScenarioComment,
  parseScenarios
} from "./e2e-apply.mjs";

test("E2E creates the exact GitHub-native Hawk apply comment", () => {
  assert.deepEqual(buildApplyComment(), { body: "/hawk apply" });
});

test("E2E dispatches the central GitHub event processor immediately", () => {
  assert.deepEqual(
    buildPollDispatch("Cybrense-IT-Services/CBS_WorkSpace"),
    {
      inputs: {
        organization: "Cybrense-IT-Services",
        mode: "commands",
        repositories: "Cybrense-IT-Services/CBS_WorkSpace"
      },
      ref: "main"
    }
  );
});

test("E2E scenario suite deduplicates and validates commands", () => {
  assert.deepEqual(parseScenarios("status,doctor,apply,retry,status"), [
    "status",
    "doctor",
    "apply",
    "retry"
  ]);
  assert.deepEqual(buildScenarioComment("doctor"), {
    body: "/hawk doctor"
  });
  assert.throws(() => parseScenarios("status,rollback"), /must contain/);
});

test("E2E requires an unselected repository to remain inaccessible", async () => {
  let deniedRequest;
  await assert.doesNotReject(() =>
    assertRepositoryDenied(
      "token",
      "ViperQB/public-repo",
      async (token, endpoint, options) => {
        deniedRequest = { endpoint, options, token };
        return { status: 404 };
      }
    )
  );
  assert.deepEqual(deniedRequest, {
    endpoint: "/repos/ViperQB/public-repo/issues",
    options: {
      body: "{}",
      method: "POST"
    },
    token: "token"
  });
  await assert.rejects(
    () =>
      assertRepositoryDenied("token", "ViperQB/public-repo", async () => ({
        status: 200
      })),
    /Installation isolation failed/
  );
});
