import { assessPackageReputation } from "./supply-chain.mjs";
import { assessPackageThreats } from "./platform-controls.mjs";

const updateTypes = [
  ["critical", /\b(?:critical|vulnerab(?:ility|le)|security)\b/i, 95],
  ["high", /\b(?:major|breaking(?:\s+change)?)\b/i, 85],
  ["moderate", /\bminor\b/i, 50],
  ["low", /\b(?:patch|pin|digest|lock[\s-]?file)\b/i, 20]
];

const packagePattern = /^(?![./])(?!.*\.\.)[A-Za-z0-9@][A-Za-z0-9@._/:+-]{0,213}$/;
const npmPackagePattern = /^(?:@[a-z0-9_.-]+\/)?[a-z0-9_.-]+$/i;
const replacementStopWords = new Set([
  "another",
  "alternative",
  "different",
  "package",
  "this",
  "the"
]);
const intelligenceSeverityRisk = {
  high: 45,
  info: 0,
  low: 10,
  moderate: 25
};
const maximumRegistryBytes = 5_000_000;

export function isPackageName(value = "") {
  return packagePattern.test(String(value));
}

function normalizedMaintainers(maintainers = []) {
  return [...new Set(
    (Array.isArray(maintainers) ? maintainers : [])
      .map((maintainer) =>
        typeof maintainer === "string"
          ? maintainer
          : maintainer?.name || maintainer?.email || ""
      )
      .map((maintainer) => String(maintainer).trim().toLowerCase())
      .filter(Boolean)
  )].sort();
}

function boundedEvidence(value = "") {
  return String(value)
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 240);
}

function dependencySignal({
  confidence,
  evidence,
  recommendation,
  severity,
  type
}) {
  return {
    confidence: Math.max(0, Math.min(100, Number(confidence) || 0)),
    evidence: boundedEvidence(evidence),
    recommendation: boundedEvidence(recommendation),
    severity,
    type
  };
}

export function replacementFromDeprecation(value = "") {
  const match = String(value).match(
    /\b(?:use|migrate\s+to|switch\s+to|replaced\s+by|renamed\s+to)\s+[`'"]?((?:@[a-z0-9_.-]+\/)?[a-z0-9][a-z0-9_.-]*)/i
  );
  const candidate = match?.[1]?.toLowerCase();
  return candidate &&
    npmPackagePattern.test(candidate) &&
    !replacementStopWords.has(candidate)
    ? candidate
    : null;
}

export function assessNpmPackageIntelligence({
  deprecated = "",
  knownPackages = [],
  latestPublishedAt,
  maintainers = [],
  now = Date.now(),
  packageName,
  previousMaintainers = [],
  provenance = false,
  repositoryArchived = false,
  scripts = {},
  weeklyDownloads = null
}) {
  const replacement = replacementFromDeprecation(deprecated);
  const reputation = assessPackageReputation(
    {
      deprecated,
      latestPublishedAt,
      maintainers,
      provenance,
      repositoryArchived,
      weeklyDownloads
    },
    now
  );
  const threat = assessPackageThreats({
    knownPackages,
    metadata: {
      maintainers: normalizedMaintainers(maintainers),
      publishedAt: latestPublishedAt,
      scripts,
      weeklyDownloads
    },
    now,
    packageName,
    previousMetadata: {
      maintainers: normalizedMaintainers(previousMaintainers)
    }
  });
  const signals = threat.findings.map((finding) =>
    dependencySignal({
      confidence: finding.confidence,
      evidence: finding.evidence,
      recommendation:
        finding.type === "typosquatting"
          ? "Verify the package name and registry source before installation"
          : finding.type === "maintainer-takeover"
            ? "Require provenance, release-note, and owner review before updating"
            : finding.type === "malicious-install-script"
              ? "Block installation scripts and inspect the published tarball"
              : "Hold the release until registry evidence has stabilized",
      severity:
        finding.risk >= 40
          ? "high"
          : finding.risk >= 25
            ? "moderate"
            : "low",
      type: finding.type
    })
  );
  if (deprecated) {
    signals.push(
      dependencySignal({
        confidence: 100,
        evidence: replacement
          ? `The npm deprecation notice recommends ${replacement}`
          : "The latest npm version is marked as deprecated",
        recommendation: replacement
          ? `Plan a reviewed migration to ${replacement}`
          : "Replace the package or document an accepted maintenance exception",
        severity: "high",
        type: "abandoned"
      })
    );
  }
  if (repositoryArchived) {
    signals.push(
      dependencySignal({
        confidence: 100,
        evidence: "The package source repository is archived",
        recommendation: "Select an actively maintained replacement",
        severity: "high",
        type: "abandoned"
      })
    );
  }
  if (
    reputation.ageDays !== null &&
    reputation.ageDays >= 730 &&
    Number.isFinite(Number(weeklyDownloads)) &&
    Number(weeklyDownloads) < 1_000
  ) {
    signals.push(
      dependencySignal({
        confidence: 75,
        evidence: `No release for ${reputation.ageDays} days and fewer than 1,000 weekly downloads`,
        recommendation: "Confirm maintenance activity or adopt a supported replacement",
        severity: "moderate",
        type: "abandoned"
      })
    );
  }
  if (
    Number.isFinite(Number(weeklyDownloads)) &&
    Number(weeklyDownloads) < 100
  ) {
    signals.push(
      dependencySignal({
        confidence: 90,
        evidence: `Only ${Math.max(0, Number(weeklyDownloads))} weekly npm downloads`,
        recommendation: "Review package ownership, provenance, and alternatives",
        severity: "moderate",
        type: "weak-reputation"
      })
    );
  }
  if (replacement && !signals.some((signal) => signal.type === "replacement")) {
    signals.push(
      dependencySignal({
        confidence: 95,
        evidence: `Registry metadata identifies ${replacement} as a replacement`,
        recommendation: `Preview and test migration to ${replacement}`,
        severity: "info",
        type: "replacement"
      })
    );
  }
  const riskScore = Math.min(
    100,
    Math.max(
      100 - reputation.score,
      threat.riskScore,
      signals.reduce(
        (highest, signal) =>
          Math.max(highest, intelligenceSeverityRisk[signal.severity] || 0),
        0
      )
    )
  );
  return {
    ...reputation,
    currentMaintainers: normalizedMaintainers(maintainers),
    previousMaintainers: normalizedMaintainers(previousMaintainers),
    replacement,
    riskScore,
    signals,
    verdict:
      threat.verdict === "blocked" || riskScore >= 80
        ? "blocked"
        : signals.length
          ? "review"
          : "clear"
  };
}

export function npmPackagesFromSbom(sbom = {}, maximum = 5) {
  const packages = Array.isArray(sbom.packages) ? sbom.packages : [];
  const npmPackages = packages
    .filter((entry) =>
      (entry.externalRefs || []).some((reference) =>
        String(
          reference.referenceLocator || reference.referenceType || ""
        )
          .toLowerCase()
          .includes("pkg:npm/")
      )
    )
    .map((entry) => String(entry.name || "").trim())
    .filter((name) => npmPackagePattern.test(name));
  return [...new Set(npmPackages)].sort().slice(0, maximum);
}

export function parseDashboardCommand(body = "") {
  const tokens = String(body).trim().split(/\s+/);
  if (tokens[0]?.toLowerCase() !== "/hawk") {
    return null;
  }

  const name = tokens[1]?.toLowerCase();
  if (
    [
      "apply",
      "cancel",
      "doctor",
      "freeze",
      "retry",
      "rollback-last",
      "status",
      "unfreeze"
    ].includes(name) &&
    tokens.length === 2
  ) {
    return { name };
  }
  if (
    ["explain", "preview"].includes(name) &&
    tokens.length === 3 &&
    isPackageName(tokens[2])
  ) {
    return { name, packageName: tokens[2] };
  }
  if (
    name === "snooze" &&
    tokens.length === 4 &&
    isPackageName(tokens[2]) &&
    /^\d+$/.test(tokens[3])
  ) {
    const days = Number(tokens[3]);
    if (days >= 1 && days <= 90) {
      return { days, name, packageName: tokens[2] };
    }
  }
  if (
    name === "unsnooze" &&
    tokens.length === 3 &&
    isPackageName(tokens[2])
  ) {
    return { name, packageName: tokens[2] };
  }
  if (
    ["remediate", "rollback"].includes(name) &&
    tokens.length === 3 &&
    /^[1-9]\d*$/.test(tokens[2])
  ) {
    return { name, pullNumber: Number(tokens[2]) };
  }
  return null;
}

function pullText(pull) {
  return [
    pull.title,
    pull.body,
    ...(pull.labels || []).map((label) =>
      typeof label === "string" ? label : label?.name
    )
  ]
    .filter(Boolean)
    .join("\n");
}

function withoutNonMajor(value = "") {
  return String(value).replace(/\bnon[-\s]?major\b/gi, "");
}

function hasBreakingSignal(value = "") {
  return /\b(?:major|breaking(?:\s+change)?|migration required)\b/i.test(
    withoutNonMajor(value)
  );
}

function escapeLinkText(value = "") {
  return String(value).replaceAll("\\", "\\\\").replaceAll("[", "\\[").replaceAll("]", "\\]");
}

function escapeInlineMarkdown(value = "") {
  return boundedEvidence(value).replace(/[\\`*_[\]<>|]/g, "\\$&");
}

function reputationLines(reputation) {
  if (!reputation?.available) {
    return [];
  }
  return [
    `- Package reputation: **${reputation.level} (${reputation.score}/100)**`,
    `- Dependency intelligence: **${reputation.verdict || "review"} (${reputation.riskScore ?? 100 - reputation.score}/100 risk)**`,
    `- Maintainers: **${reputation.maintainerCount}**`,
    `- Latest release age: **${reputation.ageDays ?? "unknown"} day(s)**`,
    `- Weekly downloads: **${reputation.weeklyDownloads ?? "unknown"}**`,
    ...(reputation.replacement
      ? [`- Better replacement: **\`${reputation.replacement}\`**`]
      : []),
    ...((reputation.reasons || []).length
      ? [`- Reputation signals: ${reputation.reasons.join("; ")}`]
      : []),
    ...(reputation.signals?.length
      ? [
          "",
          "### Registry and supply-chain signals",
          ...reputation.signals.slice(0, 8).map(
            (signal) =>
              `- **${signal.severity.toUpperCase()} / ${signal.confidence}%** \`${signal.type}\`: ${escapeInlineMarkdown(signal.evidence)}. ${escapeInlineMarkdown(signal.recommendation)}.`
          )
        ]
      : [])
  ];
}

export function pullMatchesPackage(pull, packageName) {
  const normalizedPackage = packageName.toLowerCase();
  return pullText(pull).toLowerCase().includes(normalizedPackage);
}

export function assessDependencyPull(pull) {
  const text = pullText(pull);
  const explicitScores = (pull.labels || [])
    .map((label) => (typeof label === "string" ? label : label?.name || ""))
    .map((label) => label.match(/^risk-score:(\d{1,3})$/i)?.[1])
    .filter(Boolean)
    .map(Number);
  if (explicitScores.length) {
    const score = Math.min(100, Math.max(...explicitScores));
    return {
      level:
        score >= 90
          ? "critical"
          : score >= 70
            ? "high"
            : score >= 40
              ? "moderate"
              : "low",
      score
    };
  }

  for (const [level, pattern, score] of updateTypes) {
    const candidateText = level === "high" ? withoutNonMajor(text) : text;
    if (pattern.test(candidateText)) {
      return { level, score };
    }
  }
  return { level: "moderate", score: 60 };
}

export function buildDependencyExplanation({
  dashboardBody = "",
  packageName,
  pulls = [],
  reputation = null
}) {
  const matches = pulls.filter((pull) => pullMatchesPackage(pull, packageName));
  if (!matches.length) {
    const pending = dashboardBody.toLowerCase().includes(packageName.toLowerCase());
    return [
      `## HawkOps explanation: \`${packageName}\``,
      "",
      pending
        ? "This package is listed on the Dependency Dashboard, but HawkOps has not opened a pull request yet."
        : "HawkOps did not find an open update pull request or pending Dashboard entry for this package.",
      ...(reputation?.available ? ["", ...reputationLines(reputation)] : []),
      "",
      "No breaking-change claim is made until an update pull request and its release notes are available."
    ].join("\n");
  }

  const assessments = matches.map((pull) => ({
    pull,
    risk: assessDependencyPull(pull)
  }));
  const highest = assessments.reduce((current, candidate) =>
    candidate.risk.score > current.risk.score ? candidate : current
  );
  const breakingSignals = assessments.filter(({ pull }) =>
    hasBreakingSignal(pullText(pull))
  );

  return [
    `## HawkOps explanation: \`${packageName}\``,
    "",
    `- Risk: **${highest.risk.level} (${highest.risk.score}/100)**`,
    `- Matching update pull requests: **${matches.length}**`,
    `- Breaking-change indicators: **${breakingSignals.length ? "detected" : "not detected in the available PR metadata"}**`,
    ...reputationLines(reputation),
    "",
    ...assessments.map(
      ({ pull, risk }) =>
        `- [#${pull.number} ${escapeLinkText(pull.title)}](${pull.html_url}) - ${risk.level} risk (${risk.score}/100)`
    ),
    "",
    "Review the linked pull request checks and release notes before merging. HawkOps reports only evidence available in GitHub and does not treat missing metadata as proof of safety."
  ].join("\n");
}

async function fetchJsonOrNull(
  url,
  fetchImplementation,
  headers = { Accept: "application/json", "User-Agent": "cybrense-hawk" }
) {
  try {
    const response = await fetchImplementation(url, {
      headers,
      signal: AbortSignal.timeout(4_000)
    });
    if (!response.ok) {
      return null;
    }
    const text = await response.text();
    if (!text || text.length > maximumRegistryBytes) {
      return null;
    }
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function githubRepositoryCoordinates(repository) {
  const value =
    typeof repository === "string" ? repository : repository?.url || "";
  const match = String(value).match(
    /github\.com[/:]([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?(?:[#/?]|$)/i
  );
  return match ? `${match[1]}/${match[2]}` : null;
}

function previousVersionMetadata(metadata, latest) {
  const candidates = Object.entries(metadata.time || {})
    .filter(
      ([version, publishedAt]) =>
        !["created", "modified", latest].includes(version) &&
        metadata.versions?.[version] &&
        Number.isFinite(Date.parse(publishedAt))
    )
    .sort((left, right) => Date.parse(right[1]) - Date.parse(left[1]));
  return candidates.length ? metadata.versions[candidates[0][0]] : {};
}

function similarPackageNames(search, packageName) {
  const normalizedPackageName = String(packageName).toLowerCase();
  return (search?.objects || [])
    .filter(
      (entry) =>
        Number(entry.score?.detail?.popularity || 0) >= 0.5 &&
        String(entry.package?.name || "").toLowerCase() !==
          normalizedPackageName
    )
    .map((entry) => entry.package?.name)
    .filter((name) => npmPackagePattern.test(String(name)));
}

export async function fetchNpmPackageReputation(
  packageName,
  fetchImplementation = fetch,
  now = Date.now()
) {
  if (!npmPackagePattern.test(String(packageName))) {
    return { available: false, reason: "unsupported-datasource" };
  }
  try {
    const metadata = await fetchJsonOrNull(
      `https://registry.npmjs.org/${encodeURIComponent(packageName)}`,
      fetchImplementation
    );
    if (!metadata) {
      return { available: false, reason: "registry-unavailable" };
    }
    const latest = metadata["dist-tags"]?.latest;
    if (!latest || !metadata.versions?.[latest]) {
      return { available: false, reason: "metadata-incomplete" };
    }
    const latestVersion = metadata.versions[latest];
    const repository = githubRepositoryCoordinates(
      latestVersion.repository || metadata.repository
    );
    const [downloads, repositoryMetadata, search] = await Promise.all([
      fetchJsonOrNull(
        `https://api.npmjs.org/downloads/point/last-week/${encodeURIComponent(packageName)}`,
        fetchImplementation
      ),
      repository
        ? fetchJsonOrNull(
            `https://api.github.com/repos/${repository
              .split("/")
              .map(encodeURIComponent)
              .join("/")}`,
            fetchImplementation,
            {
              Accept: "application/vnd.github+json",
              "User-Agent": "cybrense-hawk"
            }
          )
        : null,
      fetchJsonOrNull(
        `https://registry.npmjs.org/-/v1/search?text=${encodeURIComponent(
          packageName
        )}&size=20`,
        fetchImplementation
      )
    ]);
    const weeklyDownloads = Number(downloads?.downloads);
    const previousVersion = previousVersionMetadata(metadata, latest);
    const assessment = assessNpmPackageIntelligence({
      deprecated: latestVersion.deprecated,
      knownPackages: similarPackageNames(search, packageName),
      latestPublishedAt: metadata.time?.[latest],
      maintainers: latestVersion.maintainers || metadata.maintainers,
      now,
      packageName,
      previousMaintainers: previousVersion.maintainers,
      provenance: Boolean(
        latestVersion.dist?.attestations ||
          latestVersion.dist?.signatures?.length
      ),
      repositoryArchived: repositoryMetadata?.archived === true,
      scripts: latestVersion.scripts,
      weeklyDownloads: Number.isFinite(weeklyDownloads)
        ? weeklyDownloads
        : null
    });
    return {
      ...assessment,
      available: true,
      deprecated: Boolean(latestVersion.deprecated),
      latest,
      repositoryArchived: repositoryMetadata?.archived === true,
      weeklyDownloads: Number.isFinite(weeklyDownloads)
        ? weeklyDownloads
        : null
    };
  } catch {
    return { available: false, reason: "registry-unavailable" };
  }
}

export function createSnoozeRecord({
  active = true,
  actor,
  createdAt = new Date().toISOString(),
  days,
  packageName
}) {
  const created = new Date(createdAt);
  if (
    !isPackageName(packageName) ||
    !actor ||
    Number.isNaN(created.getTime()) ||
    (active && (!Number.isInteger(days) || days < 1 || days > 90))
  ) {
    throw new Error("Invalid HawkOps snooze record.");
  }
  return {
    active,
    actor: String(actor),
    createdAt: created.toISOString(),
    packageName,
    until: active
      ? new Date(created.getTime() + days * 86_400_000).toISOString()
      : null,
    version: 1
  };
}

export function encodeSnoozeMarker(record) {
  return `<!-- hawk-snooze:${Buffer.from(JSON.stringify(record)).toString("base64url")} -->`;
}

export function decodeSnoozeMarkers(body = "") {
  const records = [];
  const pattern = /<!--\s*hawk-snooze:([A-Za-z0-9_-]+)\s*-->/g;
  for (const match of String(body).matchAll(pattern)) {
    try {
      const value = JSON.parse(Buffer.from(match[1], "base64url").toString());
      const created = Date.parse(value.createdAt);
      const until = value.until === null ? null : Date.parse(value.until);
      if (
        value.version === 1 &&
        typeof value.active === "boolean" &&
        isPackageName(value.packageName) &&
        typeof value.actor === "string" &&
        Number.isFinite(created) &&
        (value.active ? Number.isFinite(until) : value.until === null)
      ) {
        records.push(value);
      }
    } catch {
      // Ignore malformed or manually edited markers.
    }
  }
  return records;
}

export function resolveActiveSnoozes(comments = [], now = Date.now()) {
  const latest = new Map();
  for (const comment of comments) {
    for (const record of decodeSnoozeMarkers(comment.body)) {
      const current = latest.get(record.packageName);
      if (!current || Date.parse(record.createdAt) > Date.parse(current.createdAt)) {
        latest.set(record.packageName, record);
      }
    }
  }
  return [...latest.values()]
    .filter(
      (record) =>
        record.active &&
        Number.isFinite(Date.parse(record.until)) &&
        Date.parse(record.until) > now
    )
    .sort((left, right) => left.packageName.localeCompare(right.packageName));
}

export function createFreezeRecord({
  active = true,
  actor,
  createdAt = new Date().toISOString(),
  reason = "Repository maintenance frozen by an authorized HawkOps operator"
}) {
  const created = new Date(createdAt);
  if (!actor || Number.isNaN(created.getTime())) {
    throw new Error("Invalid HawkOps freeze record.");
  }
  return {
    active: Boolean(active),
    actor: String(actor),
    createdAt: created.toISOString(),
    reason: String(reason).slice(0, 240),
    version: 1
  };
}

export function encodeFreezeMarker(record) {
  return `<!-- hawk-freeze:${Buffer.from(JSON.stringify(record)).toString("base64url")} -->`;
}

export function decodeFreezeMarkers(body = "") {
  const records = [];
  const pattern = /<!--\s*hawk-freeze:([A-Za-z0-9_-]+)\s*-->/g;
  for (const match of String(body).matchAll(pattern)) {
    try {
      const value = JSON.parse(Buffer.from(match[1], "base64url").toString());
      if (
        value.version === 1 &&
        typeof value.active === "boolean" &&
        typeof value.actor === "string" &&
        typeof value.reason === "string" &&
        Number.isFinite(Date.parse(value.createdAt))
      ) {
        records.push(value);
      }
    } catch {
      // Ignore malformed or manually edited markers.
    }
  }
  return records;
}

export function resolveRepositoryFreeze(comments = []) {
  return (
    comments
      .flatMap((comment) => decodeFreezeMarkers(comment.body))
      .sort(
        (left, right) =>
          Date.parse(right.createdAt) - Date.parse(left.createdAt)
      )[0] || null
  );
}

const advisoryPattern =
  /^(?:CVE-\d{4}-\d{4,}|GHSA-[A-Za-z0-9-]+|[A-Za-z0-9][A-Za-z0-9._:-]{2,63})$/i;
const dependencyVersionPattern = /^[A-Za-z0-9][A-Za-z0-9._+:-]{0,127}$/;

export function createZeroDayRecord({
  active = true,
  actor,
  advisoryId,
  affectedVersion,
  createdAt = new Date().toISOString(),
  ecosystem = "unknown",
  fixedVersion = null,
  packageName,
  remediationDispatched = false,
  severity = "critical"
}) {
  const created = new Date(createdAt);
  if (
    !actor ||
    !advisoryPattern.test(String(advisoryId || "")) ||
    !isPackageName(packageName) ||
    !dependencyVersionPattern.test(String(affectedVersion || "")) ||
    (fixedVersion !== null &&
      !dependencyVersionPattern.test(String(fixedVersion))) ||
    Number.isNaN(created.getTime())
  ) {
    throw new Error("Invalid HawkOps zero-day record.");
  }
  return {
    active: Boolean(active),
    actor: String(actor),
    advisoryId: String(advisoryId).toUpperCase(),
    affectedVersion: String(affectedVersion),
    createdAt: created.toISOString(),
    ecosystem: String(ecosystem || "unknown").slice(0, 80),
    fixedVersion: fixedVersion === null ? null : String(fixedVersion),
    packageName: String(packageName),
    remediationDispatched: Boolean(remediationDispatched),
    severity: String(severity || "critical").toLowerCase().slice(0, 20),
    version: 1
  };
}

export function encodeZeroDayMarker(record) {
  return `<!-- hawk-zero-day:${Buffer.from(JSON.stringify(record)).toString("base64url")} -->`;
}

export function decodeZeroDayMarkers(body = "") {
  const records = [];
  const pattern = /<!--\s*hawk-zero-day:([A-Za-z0-9_-]+)\s*-->/g;
  for (const match of String(body).matchAll(pattern)) {
    try {
      const value = JSON.parse(Buffer.from(match[1], "base64url").toString());
      if (
        value.version === 1 &&
        typeof value.active === "boolean" &&
        typeof value.actor === "string" &&
        advisoryPattern.test(String(value.advisoryId || "")) &&
        isPackageName(value.packageName) &&
        dependencyVersionPattern.test(String(value.affectedVersion || "")) &&
        (value.fixedVersion === null ||
          dependencyVersionPattern.test(String(value.fixedVersion))) &&
        typeof value.remediationDispatched === "boolean" &&
        Number.isFinite(Date.parse(value.createdAt))
      ) {
        records.push(value);
      }
    } catch {
      // Ignore malformed or manually edited incident markers.
    }
  }
  return records;
}

export function resolveActiveZeroDayRecords(comments = []) {
  const latest = new Map();
  for (const comment of comments) {
    for (const record of decodeZeroDayMarkers(comment.body)) {
      const key = `${record.advisoryId}:${record.packageName.toLowerCase()}`;
      const current = latest.get(key);
      if (
        !current ||
        Date.parse(record.createdAt) > Date.parse(current.createdAt)
      ) {
        latest.set(key, record);
      }
    }
  }
  return [...latest.values()]
    .filter((record) => record.active)
    .sort(
      (left, right) =>
        left.advisoryId.localeCompare(right.advisoryId) ||
        left.packageName.localeCompare(right.packageName)
    );
}
