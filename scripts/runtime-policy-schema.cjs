const repositoryPattern = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const reviewerPattern = /^(?:[A-Za-z0-9_.-]+|team:[A-Za-z0-9_.-]+)$/;

function hasExactKeys(rule, keys) {
  return (
    rule &&
    Object.keys(rule).sort().join(",") === [...keys].sort().join(",")
  );
}

function hasSingleRepository(rule) {
  return (
    Array.isArray(rule?.matchRepositories) &&
    rule.matchRepositories.length === 1 &&
    repositoryPattern.test(rule.matchRepositories[0])
  );
}

function hasValidReviewers(rule) {
  return (
    Array.isArray(rule?.additionalReviewers) &&
    rule.additionalReviewers.length > 0 &&
    rule.additionalReviewers.length <= 10 &&
    rule.additionalReviewers.every(
      (reviewer) =>
        typeof reviewer === "string" && reviewerPattern.test(reviewer)
    )
  );
}

function isSafeRuntimeRule(rule) {
  if (!hasSingleRepository(rule)) {
    return false;
  }
  const snoozeValid =
    hasExactKeys(rule, [
      "description",
      "enabled",
      "matchPackageNames",
      "matchRepositories"
    ]) &&
    rule.enabled === false &&
    Array.isArray(rule.matchPackageNames) &&
    rule.matchPackageNames.length === 1 &&
    typeof rule.matchPackageNames[0] === "string" &&
    rule.matchPackageNames[0].length > 0;
  const policyFreezeValid =
    hasExactKeys(rule, ["description", "enabled", "matchRepositories"]) &&
    rule.enabled === false &&
    rule.description ===
      "Hawk repository policy validation failed; dependency updates are frozen";
  const stabilityValid =
    hasExactKeys(rule, [
      "description",
      "matchRepositories",
      "minimumReleaseAge"
    ]) &&
    /^Hawk (strict|balanced|fast) stability policy for /.test(
      rule.description
    ) &&
    /^\d+ days?$/.test(rule.minimumReleaseAge);
  const majorGateValid =
    hasExactKeys(rule, [
      "dependencyDashboardApproval",
      "description",
      "matchRepositories",
      "matchUpdateTypes"
    ]) &&
    /^Hawk (strict|balanced|fast) major-update gate for /.test(
      rule.description
    ) &&
    typeof rule.dependencyDashboardApproval === "boolean" &&
    JSON.stringify(rule.matchUpdateTypes) === '["major"]';
  const reviewerRouteValid =
    hasExactKeys(rule, [
      "additionalReviewers",
      "description",
      "matchRepositories"
    ]) &&
    /^Hawk reviewer routing for /.test(rule.description) &&
    hasValidReviewers(rule);
  const securityRouteValid =
    hasExactKeys(rule, [
      "addLabels",
      "additionalReviewers",
      "description",
      "matchRepositories",
      "matchUpdateTypes"
    ]) &&
    /^Hawk security reviewer routing for /.test(rule.description) &&
    hasValidReviewers(rule) &&
    JSON.stringify(rule.addLabels) === '["security-review-required"]' &&
    JSON.stringify(rule.matchUpdateTypes) === '["major"]';
  return (
    snoozeValid ||
    policyFreezeValid ||
    stabilityValid ||
    majorGateValid ||
    reviewerRouteValid ||
    securityRouteValid
  );
}

module.exports = { isSafeRuntimeRule };
