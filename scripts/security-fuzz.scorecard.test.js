const assert = require("node:assert/strict");
const test = require("node:test");
const fc = require("fast-check");

test("Scorecard-visible property fuzzing enforces the HawkOps command boundary", async () => {
  const { parseDashboardCommand } = await import("./dependency-intelligence.mjs");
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
