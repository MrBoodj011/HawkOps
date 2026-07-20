import assert from "node:assert/strict";
import test from "node:test";

import { parseDashboardCommand } from "./dependency-intelligence.mjs";
import { IdempotencyJournal } from "./fault-injection.mjs";
import { isSafeRepairPath } from "./remediation-repair.mjs";

function generator(seed = 0x5eed1234) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0x1_0000_0000;
  };
}

function fuzzString(random, maximum = 180) {
  const alphabet =
    "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789 ./\\:`'\"${}[]()_-\u0000";
  const length = Math.floor(random() * maximum);
  return Array.from(
    { length },
    () => alphabet[Math.floor(random() * alphabet.length)]
  ).join("");
}

test("1,500 untrusted command bodies never escape the exact command grammar", () => {
  const random = generator();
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
  for (let index = 0; index < 1_500; index += 1) {
    const value = fuzzString(random);
    const command = parseDashboardCommand(value);
    if (command) {
      assert.equal(allowed.has(command.name), true);
      assert.equal(value.trim().startsWith("/hawk"), true);
    }
  }
});

test("1,500 untrusted repair paths never accept traversal or protected files", () => {
  const random = generator(0xc0ffee);
  for (let index = 0; index < 1_500; index += 1) {
    const value = fuzzString(random);
    const accepted = isSafeRepairPath(value);
    if (accepted) {
      assert.equal(value.includes("\0"), false);
      assert.equal(value.split(/[\\/]/).includes(".."), false);
      assert.equal(/(^|[\\/])\.github([\\/]|$)/i.test(value), false);
    }
  }
});

test("1,000 untrusted delivery IDs are either bounded or rejected", () => {
  const random = generator(0xbadc0de);
  const journal = new IdempotencyJournal();
  for (let index = 0; index < 1_000; index += 1) {
    const value = fuzzString(random);
    try {
      assert.equal(journal.begin(value), true);
      assert.match(value, /^[A-Za-z0-9._:-]{1,160}$/);
    } catch (error) {
      assert.match(error.message, /bounded delivery/);
    }
  }
});
