import assert from "node:assert/strict";
import test from "node:test";

import {
  classifyFailure,
  failureFingerprint,
  runFailureRepairLoop
} from "./failure-repair.mjs";

test("failure classifier covers every migration ecosystem", () => {
  const cases = [
    ["error TS5102: compiler option was removed", "typescript"],
    ["ESLint flat config could not be loaded", "eslint-config"],
    ["Next.js server component build failed", "react-next"],
    ["Composer autoload PSR-4 failure", "composer-php"],
    ["pytest traceback (most recent call last)", "python"],
    ["Dockerfile failed hadolint", "docker"],
    [".github/workflows/check.yml has yaml syntax error", "github-actions"],
    ["Prisma database schema migration failed", "database-schema"],
    ["ERESOLVE peer dependency conflict", "dependency-resolution"],
    ["AssertionError: tests failed", "test-regression"]
  ];
  for (const [message, expected] of cases) {
    assert.equal(classifyFailure(new Error(message)).category, expected);
  }
});

test("failure fingerprints remove volatile paths and timestamps", () => {
  assert.equal(
    failureFingerprint(
      new Error("TS5102 C:\\Users\\one\\repo\\tsconfig.json 2026-07-19T10:00:00Z")
    ),
    failureFingerprint(
      new Error("TS5102 C:\\Users\\two\\repo\\tsconfig.json 2026-07-19T10:00:03Z")
    )
  );
});

test("repair loop succeeds after a bounded repair", async () => {
  let verification = 0;
  const result = await runFailureRepairLoop({
    applyRepair: async () => ({ changed: true, operations: 1 }),
    initialFailure: new Error("TS5102 importsNotUsedAsValues was removed"),
    planRepair: async () => ({
      ecosystem: "typescript",
      files: ["tsconfig.json"],
      id: "typescript-removed-options"
    }),
    verify: async () => {
      verification += 1;
    }
  });
  assert.equal(result.status, "passed");
  assert.equal(result.stopReason, "checks-green");
  assert.equal(result.attempts.length, 1);
  assert.equal(verification, 1);
});

test("repair loop stops when the same failure repeats", async () => {
  const result = await runFailureRepairLoop({
    applyRepair: async () => ({ changed: true }),
    initialFailure: new Error("ESLint flat config invalid"),
    planRepair: async ({ attemptNumber }) => ({
      ecosystem: "eslint",
      id: `eslint-repair-${attemptNumber}`
    }),
    verify: async () => {
      throw new Error("ESLint flat config invalid");
    }
  });
  assert.equal(result.status, "blocked");
  assert.equal(result.stopReason, "repeated-failure");
  assert.equal(result.attempts.length, 1);
});

test("repair loop stops when no safe recipe exists", async () => {
  const result = await runFailureRepairLoop({
    applyRepair: async () => ({ changed: true }),
    initialFailure: new Error("Unknown application failure"),
    planRepair: async () => null,
    verify: async () => {}
  });
  assert.equal(result.status, "blocked");
  assert.equal(result.stopReason, "no-safe-repair");
});

test("repair loop enforces the attempt ceiling", async () => {
  let current = 0;
  const result = await runFailureRepairLoop({
    applyRepair: async () => ({ changed: true }),
    initialFailure: new Error("TS5102 option one"),
    maximumAttempts: 2,
    planRepair: async ({ attemptNumber }) => ({
      ecosystem: "typescript",
      id: `repair-${attemptNumber}`
    }),
    verify: async () => {
      current += 1;
      throw new Error(`TS5102 distinct failure ${current}`);
    }
  });
  assert.equal(result.status, "blocked");
  assert.equal(result.stopReason, "maximum-attempts");
  assert.equal(result.attempts.length, 2);
});
