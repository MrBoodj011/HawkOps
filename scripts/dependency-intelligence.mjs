import { assessPackageReputation } from "./supply-chain.mjs";

const updateTypes = [
  ["critical", /\b(?:critical|vulnerab(?:ility|le)|security)\b/i, 95],
  ["high", /\b(?:major|breaking(?:\s+change)?)\b/i, 85],
  ["moderate", /\bminor\b/i, 50],
  ["low", /\b(?:patch|pin|digest|lock[\s-]?file)\b/i, 20]
];

const packagePattern = /^(?![./])(?!.*\.\.)[A-Za-z0-9@][A-Za-z0-9@._/:+-]{0,213}$/;

export function isPackageName(value = "") {
  return packagePattern.test(String(value));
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
      `## Hawk explanation: \`${packageName}\``,
      "",
      pending
        ? "This package is listed on the Dependency Dashboard, but Hawk has not opened a pull request yet."
        : "Hawk did not find an open update pull request or pending Dashboard entry for this package.",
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
    `## Hawk explanation: \`${packageName}\``,
    "",
    `- Risk: **${highest.risk.level} (${highest.risk.score}/100)**`,
    `- Matching update pull requests: **${matches.length}**`,
    `- Breaking-change indicators: **${breakingSignals.length ? "detected" : "not detected in the available PR metadata"}**`,
    ...(reputation?.available
      ? [
          `- Package reputation: **${reputation.level} (${reputation.score}/100)**`,
          `- Maintainers: **${reputation.maintainerCount}**`,
          `- Latest release age: **${reputation.ageDays ?? "unknown"} day(s)**`,
          `- Weekly downloads: **${reputation.weeklyDownloads ?? "unknown"}**`,
          ...(reputation.reasons.length
            ? [`- Reputation signals: ${reputation.reasons.join("; ")}`]
            : [])
        ]
      : []),
    "",
    ...assessments.map(
      ({ pull, risk }) =>
        `- [#${pull.number} ${escapeLinkText(pull.title)}](${pull.html_url}) - ${risk.level} risk (${risk.score}/100)`
    ),
    "",
    "Review the linked pull request checks and release notes before merging. Hawk reports only evidence available in GitHub and does not treat missing metadata as proof of safety."
  ].join("\n");
}

export async function fetchNpmPackageReputation(
  packageName,
  fetchImplementation = fetch,
  now = Date.now()
) {
  if (!/^(?:@[a-z0-9_.-]+\/)?[a-z0-9_.-]+$/i.test(String(packageName))) {
    return { available: false, reason: "unsupported-datasource" };
  }
  try {
    const metadataResponse = await fetchImplementation(
      `https://registry.npmjs.org/${encodeURIComponent(packageName)}`,
      {
        headers: { Accept: "application/json", "User-Agent": "cybrense-hawk" },
        signal: AbortSignal.timeout(4_000)
      }
    );
    if (!metadataResponse.ok) {
      return { available: false, reason: "registry-unavailable" };
    }
    const metadataText = await metadataResponse.text();
    const metadata = metadataText ? JSON.parse(metadataText) : {};
    const latest = metadata["dist-tags"]?.latest;
    if (!latest || !metadata.versions?.[latest]) {
      return { available: false, reason: "metadata-incomplete" };
    }
    const latestVersion = metadata.versions[latest];
    let weeklyDownloads = null;
    try {
      const downloadsResponse = await fetchImplementation(
        `https://api.npmjs.org/downloads/point/last-week/${encodeURIComponent(packageName)}`,
        {
          headers: {
            Accept: "application/json",
            "User-Agent": "cybrense-hawk"
          },
          signal: AbortSignal.timeout(4_000)
        }
      );
      if (downloadsResponse.ok) {
        const downloadsText = await downloadsResponse.text();
        weeklyDownloads = Number(JSON.parse(downloadsText).downloads);
      }
    } catch {
      // Registry metadata remains useful when download telemetry is unavailable.
    }
    const assessment = assessPackageReputation(
      {
        deprecated: latestVersion.deprecated,
        latestPublishedAt: metadata.time?.[latest],
        maintainers: metadata.maintainers,
        provenance: Boolean(
          latestVersion.dist?.attestations ||
            latestVersion.dist?.signatures?.length
        ),
        weeklyDownloads
      },
      now
    );
    return {
      ...assessment,
      available: true,
      deprecated: Boolean(latestVersion.deprecated),
      latest,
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
    throw new Error("Invalid Hawk snooze record.");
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
  reason = "Repository maintenance frozen by an authorized Hawk operator"
}) {
  const created = new Date(createdAt);
  if (!actor || Number.isNaN(created.getTime())) {
    throw new Error("Invalid Hawk freeze record.");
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
    throw new Error("Invalid Hawk zero-day record.");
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
