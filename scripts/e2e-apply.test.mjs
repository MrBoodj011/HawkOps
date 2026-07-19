import assert from "node:assert/strict";
import test from "node:test";

import {
  assertInstallationRepositoryScope,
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
  let scopeRequest;
  await assert.doesNotReject(() =>
    assertInstallationRepositoryScope(
      "token",
      "ViperQB/hawk-e2e",
      "ViperQB/public-repo",
      async (token, endpoint) => {
        scopeRequest = { endpoint, token };
        return {
          repositories: [{ full_name: "ViperQB/hawk-e2e" }]
        };
      }
    )
  );
  assert.deepEqual(scopeRequest, {
    endpoint: "/installation/repositories?per_page=100",
    token: "token"
  });
  await assert.rejects(
    () =>
      assertInstallationRepositoryScope(
        "token",
        "ViperQB/hawk-e2e",
        "ViperQB/public-repo",
        async () => ({
          repositories: [
            { full_name: "ViperQB/hawk-e2e" },
            { full_name: "ViperQB/public-repo" }
          ]
        })
      ),
    /Installation isolation failed/
  );
  await assert.rejects(
    () =>
      assertInstallationRepositoryScope(
        "token",
        "ViperQB/hawk-e2e",
        "ViperQB/public-repo",
        async () => ({ repositories: [] })
      ),
    /Installation scope failed/
  );
});
