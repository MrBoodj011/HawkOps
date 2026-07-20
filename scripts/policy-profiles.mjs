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
    throw new Error("Invalid HawkOps policy profile catalog.");
  }
  for (const [name, profile] of Object.entries(document.profiles)) {
    if (
      !/^[a-z][a-z0-9-]{1,31}$/.test(name) ||
      !/^\d+ days?$/.test(profile.minimumReleaseAge) ||
      typeof profile.majorApproval !== "boolean" ||
      !Number.isInteger(profile.maximumRiskScore) ||
      profile.maximumRiskScore < 0 ||
      profile.maximumRiskScore > 100 ||
      typeof profile.reachabilityRequired !== "boolean" ||
      !Number.isFinite(profile.scorecardMinimum) ||
      profile.scorecardMinimum < 0 ||
      profile.scorecardMinimum > 10 ||
      !["allow", "warn", "block"].includes(profile.licensePolicy?.unknown) ||
      !Array.isArray(profile.licensePolicy?.denied)
    ) {
      throw new Error(`Invalid HawkOps policy profile: ${name}.`);
    }
  }
  return document;
}

function normalizeReviewers(values = []) {
  if (!Array.isArray(values)) {
    throw new Error("HawkOps policy reviewers must be an array.");
  }
  const reviewers = [...new Set(values.map(String).map((value) => value.trim()))];
  if (
    reviewers.length > 10 ||
    reviewers.some((reviewer) => !reviewerPattern.test(reviewer))
  ) {
    throw new Error("HawkOps policy contains an invalid reviewer.");
  }
  return reviewers;
}

function normalizeStringList(
  values,
  {
    field,
    maximum = 25,
    pattern = /^[^\r\n]{1,200}$/
  }
) {
  if (values === undefined) {
    return [];
  }
  if (!Array.isArray(values)) {
    throw new Error(`HawkOps policy ${field} must be an array.`);
  }
  const normalized = [...new Set(values.map(String).map((value) => value.trim()))];
  if (
    normalized.length > maximum ||
    normalized.some((value) => !pattern.test(value))
  ) {
    throw new Error(`HawkOps policy contains an invalid ${field} entry.`);
  }
  return normalized;
}

function boundedNumber(value, fallback, field, maximum) {
  const normalized = value === undefined ? fallback : Number(value);
  if (!Number.isFinite(normalized) || normalized < 0 || normalized > maximum) {
    throw new Error(`HawkOps policy ${field} must be between 0 and ${maximum}.`);
  }
  return normalized;
}

export function normalizeRepositoryPolicy(
  value = {},
  catalog = loadPolicyProfiles()
) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("HawkOps repository policy must be a JSON object.");
  }
  const allowedKeys = new Set([
    "dashboardRequired",
    "approvedRegistries",
    "deniedPackages",
    "incidentMode",
    "maintenanceWindows",
    "maximumRiskScore",
    "profile",
    "reachabilityRequired",
    "reviewers",
    "scorecardMinimum",
    "securityReviewers"
  ]);
  const unknownKeys = Object.keys(value).filter((key) => !allowedKeys.has(key));
  if (unknownKeys.length) {
    throw new Error(`Unknown HawkOps policy field: ${unknownKeys[0]}.`);
  }
  const profile = value.profile || catalog.defaultProfile;
  if (!catalog.profiles[profile]) {
    throw new Error(`Unknown HawkOps policy profile: ${profile}.`);
  }
  const profileDefaults = catalog.profiles[profile];
  return {
    approvedRegistries: normalizeStringList(value.approvedRegistries, {
      field: "approvedRegistries",
      pattern: /^https:\/\/[A-Za-z0-9.-]+(?::\d+)?(?:\/[^\s]*)?$/
    }),
    dashboardRequired: value.dashboardRequired !== false,
    deniedPackages: normalizeStringList(value.deniedPackages, {
      field: "deniedPackages",
      pattern: /^(?:@[A-Za-z0-9_.-]+\/)?[A-Za-z0-9_.-]+$/
    }),
    incidentMode: value.incidentMode === true,
    maintenanceWindows: normalizeStringList(value.maintenanceWindows, {
      field: "maintenanceWindows",
      maximum: 10
    }),
    maximumRiskScore: boundedNumber(
      value.maximumRiskScore,
      profileDefaults.maximumRiskScore,
      "maximumRiskScore",
      100
    ),
    profile,
    reachabilityRequired:
      value.reachabilityRequired ??
      profileDefaults.reachabilityRequired,
    reviewers: normalizeReviewers(value.reviewers),
    scorecardMinimum: boundedNumber(
      value.scorecardMinimum,
      profileDefaults.scorecardMinimum,
      "scorecardMinimum",
      10
    ),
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
      description: `HawkOps ${normalized.profile} stability policy for ${repository}`,
      matchRepositories: [repository],
      minimumReleaseAge: profile.minimumReleaseAge
    },
    {
      description: `HawkOps ${normalized.profile} major-update gate for ${repository}`,
      dependencyDashboardApproval: profile.majorApproval,
      matchRepositories: [repository],
      matchUpdateTypes: ["major"]
    }
  ];
  if (normalized.reviewers.length) {
    rules.push({
      additionalReviewers: normalized.reviewers,
      description: `HawkOps reviewer routing for ${repository}`,
      matchRepositories: [repository]
    });
  }
  if (normalized.securityReviewers.length) {
    rules.push({
      additionalReviewers: normalized.securityReviewers,
      addLabels: ["security-review-required"],
      description: `HawkOps security reviewer routing for ${repository}`,
      matchRepositories: [repository],
      matchUpdateTypes: ["major"]
    });
  }
  if (normalized.deniedPackages.length) {
    rules.push({
      description: `HawkOps blocked-package policy for ${repository}`,
      enabled: false,
      matchPackageNames: normalized.deniedPackages,
      matchRepositories: [repository]
    });
  }
  if (normalized.approvedRegistries.length) {
    rules.push({
      description: `HawkOps approved registries for ${repository}`,
      matchRepositories: [repository],
      registryUrls: normalized.approvedRegistries
    });
  }
  if (normalized.maintenanceWindows.length) {
    rules.push({
      description: `HawkOps maintenance windows for ${repository}`,
      matchRepositories: [repository],
      schedule: normalized.maintenanceWindows
    });
  }
  return {
    dashboardRequired: normalized.dashboardRequired,
    licensePolicy: profile.licensePolicy,
    profile: normalized.profile,
    rules,
    securityPolicy: {
      approvedRegistries: normalized.approvedRegistries,
      deniedPackages: normalized.deniedPackages,
      incidentMode: normalized.incidentMode,
      maximumRiskScore: normalized.maximumRiskScore,
      reachabilityRequired: normalized.reachabilityRequired,
      scorecardMinimum: normalized.scorecardMinimum
    }
  };
}
