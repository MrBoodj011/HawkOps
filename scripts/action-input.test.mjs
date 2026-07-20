import assert from "node:assert/strict";
import test from "node:test";

import { readActionInput, readAppIdentifier } from "./action-input.mjs";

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
    /HawkOps Action input "app-id" is required/
  );
});

test("readAppIdentifier prefers the current GitHub App client ID", () => {
  assert.equal(
    readAppIdentifier({
      env: {
        "INPUT_APP-ID": "4323504",
        "INPUT_CLIENT-ID": "Iv23liyL9fks4P9JJYQj"
      }
    }),
    "Iv23liyL9fks4P9JJYQj"
  );
});

test("readAppIdentifier accepts the legacy app ID", () => {
  assert.equal(
    readAppIdentifier({
      env: {
        "INPUT_APP-ID": "4323504"
      }
    }),
    "4323504"
  );
});

test("readAppIdentifier rejects a missing GitHub App identifier", () => {
  assert.throws(
    () => readAppIdentifier({ env: {} }),
    /HawkOps Action input "client-id" is required/
  );
});
