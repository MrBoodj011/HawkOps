import assert from "node:assert/strict";
import test from "node:test";

import {
  decide,
  HAWK_VERDICTS,
  isHawkVerdict
} from "./decision-engine.mjs";

test("clear decision returns exactly one canonical verdict", () => {
  assert.equal(decide({ riskScore: 20 }).verdict, HAWK_VERDICTS.SAFE);
  assert.equal(
    decide({ reviewReasons: ["breaking-change"], riskScore: 20 }).verdict,
    HAWK_VERDICTS.REVIEW_REQUIRED
  );
  assert.equal(
    decide({
      blockedReasons: ["licence-policy"],
      reviewReasons: ["breaking-change"],
      riskScore: 20
    }).verdict,
    HAWK_VERDICTS.BLOCKED
  );
});

test("risk thresholds cannot be downgraded by missing reason codes", () => {
  assert.deepEqual(decide({ riskScore: 60 }), {
    blockedReasons: [],
    conclusion: "neutral",
    reviewReasons: ["risk-review-threshold"],
    riskScore: 60,
    verdict: "Review required"
  });
  assert.equal(decide({ riskScore: 90 }).verdict, "Blocked");
});

test("decision reason codes are normalized and deduplicated", () => {
  const result = decide({
    blockedReasons: [" policy ", "policy", ""],
    riskScore: 10
  });
  assert.deepEqual(result.blockedReasons, ["policy"]);
  assert.equal(isHawkVerdict(result.verdict), true);
  assert.equal(isHawkVerdict("Review"), false);
});
