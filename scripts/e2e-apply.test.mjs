import assert from "node:assert/strict";
import test from "node:test";

import {
  buildApplyComment,
  buildPollDispatch
} from "./e2e-apply.mjs";

test("E2E creates the exact GitHub-native Hawk apply comment", () => {
  assert.deepEqual(buildApplyComment(), { body: "/hawk apply" });
});

test("E2E dispatches the central GitHub event processor immediately", () => {
  assert.deepEqual(
    buildPollDispatch("Cybrense-IT-Services/CBS_WorkSpace"),
    {
      inputs: {
        mode: "commands",
        repositories: "Cybrense-IT-Services/CBS_WorkSpace"
      },
      ref: "main"
    }
  );
});
