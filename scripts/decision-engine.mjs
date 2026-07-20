export const HAWK_VERDICTS = Object.freeze({
  BLOCKED: "Blocked",
  REVIEW_REQUIRED: "Review required",
  SAFE: "Safe"
});

function uniqueReasons(values = []) {
  return [...new Set(values.map(String).map((value) => value.trim()).filter(Boolean))];
}

export function decide({
  blockedReasons = [],
  reviewReasons = [],
  riskScore = 0
} = {}) {
  const normalizedRisk = Math.max(
    0,
    Math.min(100, Math.round(Number(riskScore) || 0))
  );
  const blockers = uniqueReasons(blockedReasons);
  const reviews = uniqueReasons(reviewReasons);

  if (normalizedRisk >= 90) {
    blockers.push("risk-critical");
  }
  if (normalizedRisk >= 55 && normalizedRisk < 90) {
    reviews.push("risk-review-threshold");
  }

  const verdict = blockers.length
    ? HAWK_VERDICTS.BLOCKED
    : reviews.length
      ? HAWK_VERDICTS.REVIEW_REQUIRED
      : HAWK_VERDICTS.SAFE;

  return {
    blockedReasons: uniqueReasons(blockers),
    conclusion:
      verdict === HAWK_VERDICTS.BLOCKED
        ? "failure"
        : verdict === HAWK_VERDICTS.REVIEW_REQUIRED
          ? "neutral"
          : "success",
    reviewReasons: uniqueReasons(reviews),
    riskScore: normalizedRisk,
    verdict
  };
}

export function isHawkVerdict(value) {
  return Object.values(HAWK_VERDICTS).includes(value);
}
