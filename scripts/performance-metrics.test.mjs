import assert from "node:assert/strict";
import test from "node:test";

import {
  calculateWeeklyPerformance,
  renderWeeklyPerformance
} from "./performance-metrics.mjs";

test("weekly metrics calculate success, repair, rollback, blocking, and SLA", () => {
  const metrics = calculateWeeklyPerformance([
    {
      name: "api",
      securityAlerts: 4,
      securitySla: { total: 1 },
      performancePulls: [
        {
          createdAt: "2026-07-01T00:00:00Z",
          mergedAt: "2026-07-01T04:00:00Z",
          closedAt: "2026-07-01T04:00:00Z",
          rollback: false
        },
        {
          createdAt: "2026-07-02T00:00:00Z",
          mergedAt: "2026-07-02T08:00:00Z",
          closedAt: "2026-07-02T08:00:00Z",
          rollback: true
        },
        {
          createdAt: "2026-07-03T00:00:00Z",
          mergedAt: null,
          closedAt: "2026-07-03T02:00:00Z",
          rollback: false
        },
        {
          createdAt: "2026-07-04T00:00:00Z",
          mergedAt: null,
          closedAt: null,
          checkState: "failed",
          rollback: false
        }
      ]
    }
  ]);
  assert.equal(metrics.successRate, 0.667);
  assert.equal(metrics.medianRepairHours, 6);
  assert.equal(metrics.blockedPullRequests, 1);
  assert.equal(metrics.rollbackRate, 0.5);
  assert.equal(metrics.securitySlaCompliance, 0.75);
  assert.match(renderWeeklyPerformance(metrics), /Weekly performance/);
});

test("weekly metrics preserve unavailable evidence instead of inventing zeroes", () => {
  const metrics = calculateWeeklyPerformance([
    {
      name: "private",
      securityAlerts: null,
      securitySla: { total: 0 },
      performancePulls: []
    }
  ]);
  assert.equal(metrics.successRate, null);
  assert.equal(metrics.medianRepairHours, null);
  assert.equal(metrics.securitySlaCompliance, null);
  assert.match(metrics.evidence.security, /unavailable/);
});
