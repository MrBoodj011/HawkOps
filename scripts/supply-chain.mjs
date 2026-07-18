const unknownLicenses = new Set(["", "NONE", "NOASSERTION", "UNKNOWN"]);
const severityScores = {
  critical: 90,
  high: 70,
  low: 20,
  medium: 45,
  moderate: 45,
  unknown: 35
};

function licenseTokens(value = "") {
  return String(value)
    .toUpperCase()
    .split(/[^A-Z0-9.+-]+/)
    .filter(Boolean);
}

export function evaluateLicensePolicy(packages = [], policy = {}) {
  const denied = new Set(
    (policy.denied || []).map((license) => String(license).toUpperCase())
  );
  const unknownMode = ["allow", "warn", "block"].includes(policy.unknown)
    ? policy.unknown
    : "warn";
  const violations = [];
  let unknown = 0;

  for (const packageEntry of packages) {
    const license = String(
      packageEntry.licenseConcluded || packageEntry.licenseDeclared || ""
    ).trim();
    const isUnknown = unknownLicenses.has(license.toUpperCase());
    const deniedLicense = licenseTokens(license).find((token) =>
      denied.has(token)
    );
    if (isUnknown) {
      unknown += 1;
      if (unknownMode !== "allow") {
        violations.push({
          action: unknownMode,
          license: license || "NOASSERTION",
          package: packageEntry.name || packageEntry.SPDXID || "unknown"
        });
      }
    } else if (deniedLicense) {
      violations.push({
        action: "block",
        license: deniedLicense,
        package: packageEntry.name || packageEntry.SPDXID || "unknown"
      });
    }
  }

  return {
    blocked: violations.filter((violation) => violation.action === "block"),
    compliant: violations.every((violation) => violation.action !== "block"),
    unknown,
    violations
  };
}

export function classifyVulnerabilityPriority(alert = {}) {
  const severity = String(
    alert.security_advisory?.severity ||
      alert.security_vulnerability?.severity ||
      "unknown"
  ).toLowerCase();
  let score = severityScores[severity] ?? severityScores.unknown;
  const knownExploited =
    alert.knownExploited === true ||
    alert.known_exploited === true ||
    alert.cisaKev === true;
  const epss = Number(alert.epss ?? alert.security_advisory?.epss);
  const patchAvailable = Boolean(
    alert.security_vulnerability?.first_patched_version?.identifier ||
      alert.fixed_at
  );
  if (knownExploited) {
    score += 15;
  }
  if (Number.isFinite(epss) && epss >= 0.7) {
    score += 10;
  }
  if (patchAvailable) {
    score += 5;
  }
  score = Math.min(100, score);
  return {
    knownExploited,
    level:
      score >= 90
        ? "critical"
        : score >= 70
          ? "high"
          : score >= 40
            ? "moderate"
            : "low",
    patchAvailable,
    score,
    severity
  };
}

export function assessPackageReputation(metadata = {}, now = Date.now()) {
  const reasons = [];
  let score = 100;
  const maintainers = Array.isArray(metadata.maintainers)
    ? metadata.maintainers.length
    : Number(metadata.maintainerCount || 0);
  const publishedAt = Date.parse(
    metadata.latestPublishedAt || metadata.publishedAt || ""
  );
  const ageDays = Number.isFinite(publishedAt)
    ? Math.max(0, Math.floor((now - publishedAt) / 86_400_000))
    : null;

  function penalize(points, reason) {
    score -= points;
    reasons.push(reason);
  }

  if (metadata.deprecated) {
    penalize(45, "Package is deprecated");
  }
  if (metadata.repositoryArchived) {
    penalize(30, "Source repository is archived");
  }
  if (maintainers === 0) {
    penalize(25, "No maintainer metadata is available");
  } else if (maintainers === 1) {
    penalize(10, "Package has a single maintainer");
  }
  if (ageDays !== null && ageDays < 2) {
    penalize(20, "Latest release is less than two days old");
  }
  if (metadata.provenance === false) {
    penalize(10, "Package provenance is unavailable");
  }
  if (
    Number.isFinite(Number(metadata.weeklyDownloads)) &&
    Number(metadata.weeklyDownloads) < 100
  ) {
    penalize(10, "Package has very low weekly usage");
  }

  score = Math.max(0, score);
  return {
    ageDays,
    level:
      score >= 80 ? "trusted" : score >= 55 ? "review" : "high-risk",
    maintainerCount: maintainers,
    reasons,
    score
  };
}
