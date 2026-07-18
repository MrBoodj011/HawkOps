import assert from "node:assert/strict";
import test from "node:test";

import { renderBenchmark } from "./benchmark-report.mjs";

test("benchmark report labels synthetic evidence and renders comparable metrics", () => {
  const report = renderBenchmark(
    [
      {
        f1: 0.9,
        medianTimeToMergeHours: 4,
        precision: 0.9,
        recall: 0.9,
        remediationSuccess: 0.85,
        tool: "Hawk"
      }
    ],
    "Synthetic, reproducible baseline scenarios."
  );
  assert.match(report, /Hawk dependency automation benchmark/);
  assert.match(report, /90\.0%/);
  assert.match(report, /independently reproducible production datasets/);
});
