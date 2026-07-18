import assert from "node:assert/strict";
import test from "node:test";

import { readActionInput } from "./action-input.mjs";

test("readActionInput follows GitHub's hyphenated input environment naming", () => {
  assert.equal(
    readActionInput("app-id", {
      env: {
        "INPUT_APP-ID": "4323504"
      },
      required: true
    }),
    "4323504"
  );
});

test("readActionInput accepts normalized input names for local runners", () => {
  assert.equal(
    readActionInput("private-key", {
      env: {
        INPUT_PRIVATE_KEY: "secret"
      },
      required: true
    }),
    "secret"
  );
});

test("readActionInput rejects a missing required input", () => {
  assert.throws(
    () => readActionInput("app-id", { env: {}, required: true }),
    /Hawk Action input "app-id" is required/
  );
});
