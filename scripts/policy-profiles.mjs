import fs from "node:fs";
import path from "node:path";

const profilePath = path.resolve(import.meta.dirname, "..", "policy-profiles.json");
const reviewerPattern = /^(?:[A-Za-z0-9_.-]+|team:[A-Za-z0-9_.-]+)$/;

export function loadPolicyProfiles(filePath = profilePath) {
  const document = JSON.parse(fs.readFileSync(filePath, "utf8"));
  if (
    document.version !== 1 ||
    typeof document.defaultProfile !== "string" ||
    !document.profiles?.[document.defaultProfile]
  ) {
    throw new Error("Invalid Hawk policy profile catalog.");
  }
  for (const [name, profile] of Object.entries(document.profiles)) {
    if (
      !/^[a-z][a-z0-9-]{1,31}$/.test(name) ||
      !/^\d+ days?$/.test(profile.minimumReleaseAge) ||
      typeof profile.majorApproval !== "boolean" ||
      !["allow", "warn", "block"].includes(profile.licensePolicy?.unknown) ||
      !Array.isArray(profile.licensePolicy?.denied)
    ) {
      throw new Error(`Invalid Hawk policy profile: ${name}.`);
    }
  }
  return document;
}

function normalizeReviewers(values = []) {
  if (!Array.isArray(values)) {
    throw new Error("Hawk policy reviewers must be an array.");
  }
  const reviewers = [...new Set(values.map(String).map((value) => value.trim()))];
  if (
    reviewers.length > 10 ||
    reviewers.some((reviewer) => !reviewerPattern.test(reviewer))
  ) {
    throw new Error("Hawk policy contains an invalid reviewer.");
  }
  return reviewers;
}

export function normalizeRepositoryPolicy(
  value = {},
  catalog = loadPolicyProfiles()
) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Hawk repository policy must be a JSON object.");
  }
  const allowedKeys = new Set([
    "dashboardRequired",
    "profile",
    "reviewers",
    "securityReviewers"
  ]);
  const unknownKeys = Object.keys(value).filter((key) => !allowedKeys.has(key));
  if (unknownKeys.length) {
    throw new Error(`Unknown Hawk policy field: ${unknownKeys[0]}.`);
  }
  const profile = value.profile || catalog.defaultProfile;
  if (!catalog.profiles[profile]) {
    throw new Error(`Unknown Hawk policy profile: ${profile}.`);
  }
  return {
    dashboardRequired: value.dashboardRequired !== false,
    profile,
    reviewers: normalizeReviewers(value.reviewers),
    securityReviewers: normalizeReviewers(value.securityReviewers)
  };
}

export function buildRepositoryPolicyRules(
  repository,
  repositoryPolicy,
  catalog = loadPolicyProfiles()
) {
  const normalized = normalizeRepositoryPolicy(repositoryPolicy, catalog);
  const profile = catalog.profiles[normalized.profile];
  const rules = [
    {
      description: `Hawk ${normalized.profile} stability policy for ${repository}`,
      matchRepositories: [repository],
      minimumReleaseAge: profile.minimumReleaseAge
    },
    {
      description: `Hawk ${normalized.profile} major-update gate for ${repository}`,
      dependencyDashboardApproval: profile.majorApproval,
      matchRepositories: [repository],
      matchUpdateTypes: ["major"]
    }
  ];
  if (normalized.reviewers.length) {
    rules.push({
      additionalReviewers: normalized.reviewers,
      description: `Hawk reviewer routing for ${repository}`,
      matchRepositories: [repository]
    });
  }
  if (normalized.securityReviewers.length) {
    rules.push({
      additionalReviewers: normalized.securityReviewers,
      addLabels: ["security-review-required"],
      description: `Hawk security reviewer routing for ${repository}`,
      matchRepositories: [repository],
      matchUpdateTypes: ["major"]
    });
  }
  return {
    dashboardRequired: normalized.dashboardRequired,
    licensePolicy: profile.licensePolicy,
    profile: normalized.profile,
    rules
  };
}
