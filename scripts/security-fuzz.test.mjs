import assert from "node:assert/strict";
import test from "node:test";
import fc from "fast-check";

import { parseDashboardCommand } from "./dependency-intelligence.mjs";
import { IdempotencyJournal } from "./fault-injection.mjs";
import { isSafeRepairPath } from "./remediation-repair.mjs";

test("1,500 untrusted command bodies never escape the exact command grammar", () => {
  const allowed = new Set([
    "apply",
    "cancel",
    "doctor",
    "explain",
    "freeze",
    "help",
    "preview",
    "remediate",
    "retry",
    "rollback",
    "rollback-last",
    "snooze",
    "status",
    "unfreeze",
    "unsnooze"
  ]);
  fc.assert(
    fc.property(fc.string({ maxLength: 180 }), (value) => {
      const command = parseDashboardCommand(value);
      if (command) {
        assert.equal(allowed.has(command.name), true);
        assert.equal(value.trim().startsWith("/hawk"), true);
      }
    }),
    { numRuns: 1_500, seed: 0x5eed1234 }
  );
});

test("1,500 untrusted repair paths never accept traversal or protected files", () => {
  fc.assert(
    fc.property(fc.string({ maxLength: 180 }), (value) => {
      const accepted = isSafeRepairPath(value);
      if (accepted) {
        assert.equal(value.includes("\0"), false);
        assert.equal(value.split(/[\\/]/).includes(".."), false);
        assert.equal(/(^|[\\/])\.github([\\/]|$)/i.test(value), false);
      }
    }),
    { numRuns: 1_500, seed: 0xc0ffee }
  );
});

test("1,000 untrusted delivery IDs are either bounded or rejected", () => {
  fc.assert(
    fc.property(fc.string({ maxLength: 180 }), (value) => {
      const journal = new IdempotencyJournal();
      try {
        assert.equal(journal.begin(value), true);
        assert.match(value, /^[A-Za-z0-9._:-]{1,160}$/);
      } catch (error) {
        assert.match(error.message, /bounded delivery/);
      }
    }),
    { numRuns: 1_000, seed: 0xbadc0de }
  );
});
