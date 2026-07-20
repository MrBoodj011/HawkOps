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
      "HawkOps repository policy validation failed; dependency updates are frozen";
  const operatorFreezeValid =
    hasExactKeys(rule, ["description", "enabled", "matchRepositories"]) &&
    rule.enabled === false &&
    /^HawkOps operator freeze for /.test(rule.description);
  const stabilityValid =
    hasExactKeys(rule, [
      "description",
      "matchRepositories",
      "minimumReleaseAge"
    ]) &&
    /^HawkOps (strict|balanced|fast) stability policy for /.test(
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
    /^HawkOps (strict|balanced|fast) major-update gate for /.test(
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
    /^HawkOps reviewer routing for /.test(rule.description) &&
    hasValidReviewers(rule);
  const securityRouteValid =
    hasExactKeys(rule, [
      "addLabels",
      "additionalReviewers",
      "description",
      "matchRepositories",
      "matchUpdateTypes"
    ]) &&
    /^HawkOps security reviewer routing for /.test(rule.description) &&
    hasValidReviewers(rule) &&
    JSON.stringify(rule.addLabels) === '["security-review-required"]' &&
    JSON.stringify(rule.matchUpdateTypes) === '["major"]';
  const remediationValid =
    hasExactKeys(rule, [
      "allowedVersions",
      "description",
      "matchDatasources",
      "matchPackageNames",
      "matchRepositories"
    ]) &&
    /^HawkOps remediation fallback for /.test(rule.description) &&
    typeof rule.allowedVersions === "string" &&
    /^\d+(?:\.\d+){1,3}(?:[-+][A-Za-z0-9.-]+)?$/.test(
      rule.allowedVersions
    ) &&
    Array.isArray(rule.matchDatasources) &&
    rule.matchDatasources.length === 1 &&
    /^[A-Za-z0-9@._:+\/-]+$/.test(rule.matchDatasources[0]) &&
    Array.isArray(rule.matchPackageNames) &&
    rule.matchPackageNames.length === 1 &&
    /^[A-Za-z0-9@._:+\/-]+$/.test(rule.matchPackageNames[0]);
  const zeroDayFreezeValid =
    hasExactKeys(rule, [
      "description",
      "enabled",
      "matchDatasources",
      "matchPackageNames",
      "matchRepositories"
    ]) &&
    rule.enabled === false &&
    /^HawkOps zero-day [A-Za-z0-9._:-]+ containment for /.test(
      rule.description
    ) &&
    Array.isArray(rule.matchDatasources) &&
    rule.matchDatasources.length === 1 &&
    /^[A-Za-z0-9@._:+\/-]+$/.test(rule.matchDatasources[0]) &&
    Array.isArray(rule.matchPackageNames) &&
    rule.matchPackageNames.length === 1 &&
    /^[A-Za-z0-9@._:+\/-]+$/.test(rule.matchPackageNames[0]);
  const zeroDayRemediationValid =
    hasExactKeys(rule, [
      "addLabels",
      "allowedVersions",
      "description",
      "matchDatasources",
      "matchPackageNames",
      "matchRepositories",
      "prBodyNotes",
      "semanticCommitType"
    ]) &&
    /^HawkOps zero-day [A-Za-z0-9._:-]+ containment for /.test(
      rule.description
    ) &&
    /^(?:>=)?\d+(?:\.\d+){1,3}(?:[-+][A-Za-z0-9.-]+)?$/.test(
      rule.allowedVersions
    ) &&
    JSON.stringify(rule.addLabels) ===
      '["security","hawk-zero-day","emergency","risk:critical","risk-score:95"]' &&
    Array.isArray(rule.matchDatasources) &&
    rule.matchDatasources.length === 1 &&
    /^[A-Za-z0-9@._:+\/-]+$/.test(rule.matchDatasources[0]) &&
    Array.isArray(rule.matchPackageNames) &&
    rule.matchPackageNames.length === 1 &&
    /^[A-Za-z0-9@._:+\/-]+$/.test(rule.matchPackageNames[0]) &&
    Array.isArray(rule.prBodyNotes) &&
    rule.prBodyNotes.length === 1 &&
    /^Emergency remediation for [A-Za-z0-9._:-]+\./.test(
      rule.prBodyNotes[0]
    ) &&
    rule.semanticCommitType === "fix";
  return (
    snoozeValid ||
    policyFreezeValid ||
    operatorFreezeValid ||
    stabilityValid ||
    majorGateValid ||
    reviewerRouteValid ||
    securityRouteValid ||
    remediationValid ||
    zeroDayFreezeValid ||
    zeroDayRemediationValid
  );
}

module.exports = { isSafeRuntimeRule };
