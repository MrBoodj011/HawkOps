import assert from "node:assert/strict";
import test from "node:test";

import {
  renderBenchmark,
  scoreBenchmark,
  validateBenchmark
} from "./benchmark-report.mjs";

const corpus = {
  schemaVersion: 2,
  id: "test-corpus",
  version: "1.0.0",
  cases: [
    { id: "positive-case", expected: { finding: true, remediation: "success" } },
    { id: "negative-case", expected: { finding: false, remediation: "not-required" } }
  ]
};
const execution = {
  schemaVersion: 2,
  qualification: "engineering-baseline",
  runs: [
    {
      tool: "HawkOps",
      version: "1.0.0",
      observations: [
        {
          caseId: "positive-case",
          detected: true,
          remediation: "success",
          timeToGreenMinutes: 4
        },
        {
          caseId: "negative-case",
          detected: false,
          remediation: "not-required",
          timeToGreenMinutes: null
        }
      ]
    }
  ]
};

test("versioned benchmark scores case-level observations", () => {
  assert.equal(validateBenchmark(corpus, execution), true);
  assert.deepEqual(scoreBenchmark(corpus, execution), [
    {
      falsePositiveRate: 0,
      f1: 1,
      medianTimeToGreenMinutes: 4,
      precision: 1,
      recall: 1,
      remediationSuccess: 1,
      tool: "HawkOps",
      version: "1.0.0"
    }
  ]);
});

test("benchmark report labels non-independent evidence", () => {
  const report = renderBenchmark(
    [
      {
        falsePositiveRate: 0.1,
        f1: 0.9,
        medianTimeToGreenMinutes: 4,
        precision: 0.9,
        recall: 0.9,
        remediationSuccess: 0.85,
        tool: "HawkOps",
        version: "1.0.0"
      }
    ],
    {
      corpus,
      description: "Deterministic baseline.",
      qualification: "engineering-baseline"
    }
  );
  assert.match(report, /HawkOps dependency automation benchmark/);
  assert.match(report, /90\.0%/);
  assert.match(report, /not independently verified/);
});

test("benchmark rejects incomplete tool coverage", () => {
  assert.throws(
    () =>
      validateBenchmark(corpus, {
        ...execution,
        runs: [
          {
            ...execution.runs[0],
            observations: execution.runs[0].observations.slice(0, 1)
          }
        ]
      }),
    /complete corpus/
  );
});
