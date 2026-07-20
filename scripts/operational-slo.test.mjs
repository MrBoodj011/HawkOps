import assert from "node:assert/strict";
import test from "node:test";

import {
  evaluateOperationalSlo,
  renderOperationalSlo
} from "./operational-slo.mjs";

const now = Date.parse("2026-07-20T12:00:00Z");

function run(index, conclusion = "success", overrides = {}) {
  const created = new Date(now - (index + 1) * 3_600_000);
  return {
    conclusion,
    created_at: created.toISOString(),
    run_started_at: new Date(created.getTime() + 60_000).toISOString(),
    status: "completed",
    updated_at: new Date(created.getTime() + 11 * 60_000).toISOString(),
    ...overrides
  };
}

test("healthy operational evidence produces a Safe verdict", () => {
  const report = evaluateOperationalSlo({
    now,
    pulls: [
      {
        created_at: "2026-07-18T09:00:00Z",
        merged_at: "2026-07-18T11:00:00Z"
      }
    ],
    runs: Array.from({ length: 20 }, (_, index) => run(index))
  });
  assert.equal(report.verdict, "Safe");
  assert.equal(report.metrics.successRate, 1);
  assert.equal(report.metrics.medianQueueMinutes, 1);
  assert.match(renderOperationalSlo(report, "owner/repo"), /Verdict: \*\*Safe\*\*/);
});

test("low workflow success requires review", () => {
  const runs = Array.from({ length: 20 }, (_, index) =>
    run(index, index === 0 ? "failure" : "success")
  );
  const report = evaluateOperationalSlo({ now, runs });
  assert.equal(report.metrics.successRate, 0.95);
  assert.equal(report.verdict, "Safe");

  runs[1] = run(1, "failure");
  const degraded = evaluateOperationalSlo({ now, runs });
  assert.equal(degraded.metrics.successRate, 0.9);
  assert.equal(degraded.verdict, "Review required");
});

test("missing evidence or a stalled job blocks readiness", () => {
  const report = evaluateOperationalSlo({
    now,
    runs: [
      {
        conclusion: null,
        created_at: new Date(now - 30 * 60_000).toISOString(),
        run_started_at: null,
        status: "queued",
        updated_at: null
      }
    ]
  });
  assert.equal(report.verdict, "Blocked");
  assert.equal(report.metrics.stalledRuns, 1);
});
