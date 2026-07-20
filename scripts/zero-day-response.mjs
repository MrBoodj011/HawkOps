import fs from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

import {
  createZeroDayRecord,
  encodeZeroDayMarker,
  resolveActiveZeroDayRecords
} from "./dependency-intelligence.mjs";
import {
  extractCveIds,
  fetchEpssScores,
  fetchKnownExploitedCves,
  queryOsvPackages
} from "./advanced-intelligence.mjs";
import {
  createSignedAuditRecord,
  encodeAuditMarker
} from "./audit-trail.mjs";

const apiVersion = "2022-11-28";
const botLogin = "hawkops-maintainer[bot]";
const dashboardTitles = new Set([
  "HawkOps Dependency Dashboard",
  "Cybrense Maintainer Dashboard"
]);
const advisoryIdPattern =
  /^(?:CVE-\d{4}-\d{4,}|GHSA-[A-Za-z0-9-]+|[A-Za-z0-9][A-Za-z0-9._:-]{2,63})$/i;
const organizationPattern = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
const repositoryPattern =
  /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/[A-Za-z0-9_.-]{1,100}$/;
const supportedModes = new Set(["dry-run", "contain"]);
const criticalEpssThreshold = 0.7;
const maximumDiscoveredAdvisories = 20;

function encodeRepository(repository) {
  return repository.split("/").map(encodeURIComponent).join("/");
}

function cleanText(value, limit = 500) {
  return String(value || "")
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, limit);
}

function markdownInline(value, limit = 500) {
  return cleanText(value, limit)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll("`", "&#96;")
    .replaceAll("|", "&#124;");
}

function unique(values = []) {
  return [...new Set(values.filter(Boolean).map(String))];
}

function normalizeEcosystem(value = "") {
  const normalized = String(value).trim().toLowerCase();
  return (
    {
      composer: "packagist",
      cratesio: "cargo",
      "crates.io": "cargo",
      golang: "go",
      maven: "maven",
      npm: "npm",
      nuget: "nuget",
      packagist: "packagist",
      pip: "pypi",
      pypi: "pypi",
      rubygems: "rubygems"
    }[normalized] || normalized || "unknown"
  );
}

function purlForPackage(packageEntry = {}) {
  return String(
    packageEntry.purl ||
      (packageEntry.externalRefs || []).find(
        (entry) =>
          String(entry.referenceType || "").toLowerCase() === "purl" ||
          String(entry.referenceLocator || "").startsWith("pkg:")
      )?.referenceLocator ||
      ""
  );
}

function ecosystemFromPurl(purl = "") {
  return normalizeEcosystem(String(purl).match(/^pkg:([^/]+)\//i)?.[1] || "");
}

function numericVersion(value = "") {
  const match = String(value)
    .trim()
    .replace(/^v/i, "")
    .match(/^(\d+(?:\.\d+){0,3})(?:[-+][0-9A-Za-z.-]+)?$/);
  return match ? match[1].split(".").map(Number) : null;
}

export function compareDependencyVersions(left, right) {
  const leftParts = numericVersion(left);
  const rightParts = numericVersion(right);
  if (!leftParts || !rightParts) {
    return null;
  }
  const length = Math.max(leftParts.length, rightParts.length);
  for (let index = 0; index < length; index += 1) {
    const difference = (leftParts[index] || 0) - (rightParts[index] || 0);
    if (difference !== 0) {
      return difference;
    }
  }
  return 0;
}

function rangeEvaluation(range = {}, version) {
  if (!Array.isArray(range.events) || !range.events.length) {
    return "unknown";
  }
  let active = false;
  let comparable = true;
  for (const event of range.events) {
    if (event.introduced !== undefined) {
      if (String(event.introduced) === "0") {
        active = true;
        continue;
      }
      const comparison = compareDependencyVersions(version, event.introduced);
      if (comparison === null) {
        comparable = false;
      } else if (comparison >= 0) {
        active = true;
      }
    }
    if (event.fixed !== undefined) {
      const comparison = compareDependencyVersions(version, event.fixed);
      if (comparison === null) {
        comparable = false;
      } else if (comparison >= 0) {
        active = false;
      }
    }
    if (event.last_affected !== undefined) {
      const comparison = compareDependencyVersions(
        version,
        event.last_affected
      );
      if (comparison === null) {
        comparable = false;
      } else if (active && comparison <= 0) {
        return "affected";
      } else if (comparison > 0) {
        active = false;
      }
    }
    if (event.limit !== undefined) {
      const comparison = compareDependencyVersions(version, event.limit);
      if (comparison === null) {
        comparable = false;
      } else if (comparison >= 0) {
        active = false;
      }
    }
  }
  return comparable ? (active ? "affected" : "not-affected") : "unknown";
}

export function evaluateAffectedVersion(affected = {}, version = "") {
  if (!version) {
    return "unknown";
  }
  if ((affected.versions || []).map(String).includes(String(version))) {
    return "affected";
  }
  const evaluations = (affected.ranges || []).map((range) =>
    rangeEvaluation(range, version)
  );
  if (evaluations.includes("affected")) {
    return "affected";
  }
  if (evaluations.includes("unknown")) {
    return "unknown";
  }
  if (evaluations.length || (affected.versions || []).length) {
    return "not-affected";
  }
  return "unknown";
}

export function selectFixedVersion(affected = {}, currentVersion = "") {
  const candidates = unique(
    (affected.ranges || []).flatMap((range) =>
      (range.events || []).map((event) => event.fixed)
    )
  ).filter((version) => {
    const comparison = compareDependencyVersions(version, currentVersion);
    return comparison !== null && comparison > 0;
  });
  return (
    candidates.sort((left, right) => {
      const comparison = compareDependencyVersions(left, right);
      return comparison === null
        ? String(left).localeCompare(String(right))
        : comparison;
    })[0] || null
  );
}

function severityFromAdvisory(value = {}) {
  const databaseSeverity = cleanText(
    value.database_specific?.severity ||
      value.ecosystem_specific?.severity ||
      value.severity?.find((entry) => /^\d+(?:\.\d+)?$/.test(entry.score || ""))
        ?.score ||
      "unknown",
    30
  ).toLowerCase();
  if (["critical", "high", "moderate", "medium", "low"].includes(databaseSeverity)) {
    return databaseSeverity === "medium" ? "moderate" : databaseSeverity;
  }
  const numeric = Number(databaseSeverity);
  if (Number.isFinite(numeric)) {
    return numeric >= 9
      ? "critical"
      : numeric >= 7
        ? "high"
        : numeric >= 4
          ? "moderate"
          : "low";
  }
  return "unknown";
}

export function normalizeAdvisory(value = {}, requestedId = "") {
  const cveIds = unique([
    ...extractCveIds(value),
    ...(value.aliases || []).filter((entry) => /^CVE-/i.test(entry))
  ]).map((entry) => entry.toUpperCase());
  const advisoryId = String(
    cveIds[0] || requestedId || value.id || ""
  ).toUpperCase();
  if (!advisoryIdPattern.test(advisoryId)) {
    throw new Error("HawkOps received an invalid vulnerability identifier.");
  }
  const affected = (value.affected || [])
    .map((entry) => ({
      ecosystem: normalizeEcosystem(entry.package?.ecosystem),
      packageName: cleanText(entry.package?.name, 214),
      ranges: Array.isArray(entry.ranges) ? entry.ranges : [],
      versions: Array.isArray(entry.versions) ? entry.versions.map(String) : []
    }))
    .filter((entry) => entry.packageName);
  return {
    affected,
    aliases: unique([value.id, ...(value.aliases || []), ...cveIds]),
    advisoryId,
    modified: value.modified || null,
    published: value.published || null,
    references: unique(
      (value.references || []).map((entry) => entry.url).filter(Boolean)
    ).slice(0, 10),
    severity: severityFromAdvisory(value),
    summary: cleanText(value.summary || value.details || advisoryId, 1_000)
  };
}

export function assessZeroDayUrgency({
  advisory,
  epss = null,
  knownExploited = false
}) {
  const probability = Number(epss?.probability ?? epss);
  const critical =
    advisory.severity === "critical" ||
    knownExploited ||
    (Number.isFinite(probability) && probability >= criticalEpssThreshold);
  return {
    critical,
    epss: Number.isFinite(probability) ? probability : null,
    knownExploited,
    reason: knownExploited
      ? "Listed in CISA Known Exploited Vulnerabilities"
      : advisory.severity === "critical"
        ? "Advisory severity is critical"
        : Number.isFinite(probability) && probability >= criticalEpssThreshold
          ? `EPSS exploitation probability is ${Math.round(probability * 100)}%`
          : "No critical exploitation signal is currently available",
    verdict: critical ? "critical" : advisory.severity
  };
}

class GitHubClient {
  constructor(token, fetchImplementation = fetch) {
    this.fetch = fetchImplementation;
    this.token = token;
  }

  async request(endpoint, options = {}) {
    const response = await this.fetch(`https://api.github.com${endpoint}`, {
      ...options,
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${this.token}`,
        "Content-Type": "application/json",
        "User-Agent": "cybrense-hawk-zero-day",
        "X-GitHub-Api-Version": apiVersion,
        ...options.headers
      },
      signal: options.signal || AbortSignal.timeout(12_000)
    });
    const text = await response.text();
    if (response.status === 404 && options.allowNotFound) {
      return null;
    }
    if (!response.ok) {
      const error = new Error(
        `${options.method || "GET"} ${endpoint}: ${response.status} ${text.slice(0, 300)}`
      );
      error.status = response.status;
      throw error;
    }
    return text ? JSON.parse(text) : null;
  }

  async paginate(endpoint) {
    const values = [];
    for (let page = 1; ; page += 1) {
      const separator = endpoint.includes("?") ? "&" : "?";
      const current = await this.request(
        `${endpoint}${separator}per_page=100&page=${page}`
      );
      values.push(...current);
      if (current.length < 100) {
        return values;
      }
    }
  }
}

async function mapWithConcurrency(values, limit, handler) {
  const results = new Array(values.length);
  let cursor = 0;
  async function worker() {
    while (cursor < values.length) {
      const index = cursor;
      cursor += 1;
      results[index] = await handler(values[index], index);
    }
  }
  await Promise.all(
    Array.from({ length: Math.min(limit, values.length) }, () => worker())
  );
  return results;
}

function impactEvidenceFromContent(value) {
  if (!value?.content) {
    return {};
  }
  try {
    return JSON.parse(Buffer.from(value.content, "base64").toString("utf8"));
  } catch {
    return {};
  }
}

function inventoryFromSbom(repository, sbom = {}, impactEvidence = {}) {
  const roots = new Set(sbom.documentDescribes || []);
  const directIds = new Set(
    (sbom.relationships || [])
      .filter(
        (entry) =>
          roots.has(entry.spdxElementId) &&
          entry.relationshipType === "DEPENDS_ON"
      )
      .map((entry) => entry.relatedSpdxElement)
  );
  const packages = (sbom.packages || [])
    .filter((entry) => !roots.has(entry.SPDXID))
    .map((entry) => {
      const purl = purlForPackage(entry);
      return {
        direct: directIds.has(entry.SPDXID),
        ecosystem: ecosystemFromPurl(purl),
        name: cleanText(entry.name, 214),
        purl,
        version: cleanText(entry.versionInfo, 128)
      };
    })
    .filter((entry) => entry.name && entry.version);
  return {
    defaultBranch: repository.default_branch,
    images: unique(impactEvidence.images || [])
      .map((entry) => cleanText(entry, 300))
      .filter(Boolean),
    packages,
    repository: repository.full_name,
    services: unique([
      repository.name,
      ...(repository.topics || []),
      ...(impactEvidence.services || [])
    ])
      .map((entry) => cleanText(entry, 100))
      .filter(Boolean),
    url: repository.html_url
  };
}

export async function collectOrganizationInventory({
  client,
  organization
}) {
  const repositories = (
    await client.paginate(
      `/orgs/${encodeURIComponent(organization)}/repos?type=all`
    )
  ).filter((repository) => !repository.archived && !repository.fork);
  const errors = [];
  const values = await mapWithConcurrency(repositories, 4, async (repository) => {
    const encoded = encodeRepository(repository.full_name);
    try {
      const [sbomResponse, impactContent] = await Promise.all([
        client.request(`/repos/${encoded}/dependency-graph/sbom`),
        client.request(
          `/repos/${encoded}/contents/.github/hawk-impact.json?ref=${encodeURIComponent(repository.default_branch)}`,
          { allowNotFound: true }
        )
      ]);
      return inventoryFromSbom(
        repository,
        sbomResponse.sbom,
        impactEvidenceFromContent(impactContent)
      );
    } catch (error) {
      errors.push({
        error: cleanText(error.message, 300),
        repository: repository.full_name
      });
      return null;
    }
  });
  return {
    errors,
    repositories: values.filter(Boolean),
    repositoriesDiscovered: repositories.length
  };
}

function packageMatches(left, right) {
  return (
    String(left.name).toLowerCase() === String(right.packageName).toLowerCase() &&
    (left.ecosystem === "unknown" ||
      right.ecosystem === "unknown" ||
      left.ecosystem === right.ecosystem)
  );
}

export function analyzeAdvisoryExposure(advisory, inventory) {
  const repositories = inventory.repositories
    .map((repository) => {
      const confirmed = [];
      const possible = [];
      for (const dependency of repository.packages) {
        for (const affected of advisory.affected.filter((entry) =>
          packageMatches(dependency, entry)
        )) {
          const status = evaluateAffectedVersion(affected, dependency.version);
          const exposure = {
            affectedVersion: dependency.version,
            direct: dependency.direct,
            ecosystem: affected.ecosystem,
            fixedVersion: selectFixedVersion(affected, dependency.version),
            packageName: affected.packageName,
            status
          };
          if (status === "affected") {
            confirmed.push(exposure);
          } else if (status === "unknown") {
            possible.push(exposure);
          }
        }
      }
      if (!confirmed.length && !possible.length) {
        return null;
      }
      return {
        confirmed,
        images: repository.images,
        possible,
        repository: repository.repository,
        services: repository.services,
        status: confirmed.length ? "affected" : "possible",
        url: repository.url
      };
    })
    .filter(Boolean)
    .sort(
      (left, right) =>
        right.confirmed.length - left.confirmed.length ||
        right.services.length - left.services.length ||
        left.repository.localeCompare(right.repository)
    );
  return {
    affectedRepositories: repositories.filter(
      (repository) => repository.status === "affected"
    ).length,
    affectedServices: unique(
      repositories
        .filter((repository) => repository.status === "affected")
        .flatMap((repository) => repository.services)
    ),
    possibleRepositories: repositories.filter(
      (repository) => repository.status === "possible"
    ).length,
    repositories
  };
}

export async function fetchOsvAdvisory(
  advisoryId,
  fetchImplementation = fetch
) {
  if (!advisoryIdPattern.test(String(advisoryId || ""))) {
    throw new Error("A valid CVE, GHSA, or OSV advisory identifier is required.");
  }
  const response = await fetchImplementation(
    `https://api.osv.dev/v1/vulns/${encodeURIComponent(advisoryId)}`,
    {
      headers: {
        Accept: "application/json",
        "User-Agent": "cybrense-hawk-zero-day"
      },
      signal: AbortSignal.timeout(8_000)
    }
  );
  if (!response.ok) {
    throw new Error(
      `OSV did not return advisory ${advisoryId} (${response.status}).`
    );
  }
  return normalizeAdvisory(await response.json(), advisoryId);
}

export async function discoverOrganizationAdvisories({
  fetchImplementation = fetch,
  inventory
}) {
  const packages = inventory.repositories.flatMap((repository) =>
    repository.packages
      .filter((entry) => entry.purl)
      .map((entry) => ({ ...entry, repository: repository.repository }))
  );
  const findings = [];
  for (let index = 0; index < packages.length; index += 500) {
    findings.push(
      ...(await queryOsvPackages(
        packages.slice(index, index + 500),
        fetchImplementation
      ))
    );
  }
  const advisories = new Map();
  for (const finding of findings) {
    const advisory = normalizeAdvisory(finding.vulnerability);
    if (!advisories.has(advisory.advisoryId)) {
      advisories.set(advisory.advisoryId, advisory);
    }
  }
  return [...advisories.values()].slice(0, maximumDiscoveredAdvisories);
}

function trustedRiskyPull(pull, packageName, advisoryId) {
  const trusted =
    pull.user?.login === botLogin ||
    pull.user?.login === "renovate[bot]" ||
    String(pull.head?.ref || "").startsWith("renovate/");
  const text = `${pull.title || ""}\n${pull.body || ""}`.toLowerCase();
  return (
    trusted &&
    text.includes(String(packageName).toLowerCase()) &&
    !text.includes(String(advisoryId).toLowerCase()) &&
    !String(pull.head?.ref || "").startsWith("hawk/zero-day-")
  );
}

async function ensureDashboard(client, repository) {
  const encoded = encodeRepository(repository);
  const issues = await client.paginate(
    `/repos/${encoded}/issues?state=all&labels=dependencies`
  );
  let dashboard = issues.find(
    (issue) => !issue.pull_request && dashboardTitles.has(issue.title)
  );
  if (!dashboard) {
    for (const label of [
      {
        color: "0366d6",
        description: "Dependency maintenance",
        name: "dependencies"
      },
      { color: "0877ff", description: "Managed by HawkOps", name: "hawk" }
    ]) {
      try {
        await client.request(`/repos/${encoded}/labels`, {
          body: JSON.stringify(label),
          method: "POST"
        });
      } catch (error) {
        if (error.status !== 422) {
          throw error;
        }
      }
    }
    dashboard = await client.request(`/repos/${encoded}/issues`, {
      body: JSON.stringify({
        body:
          "Managed by HawkOps. Emergency dependency controls and auditable decisions are recorded below.",
        labels: ["dependencies", "hawk"],
        title: "HawkOps Dependency Dashboard"
      }),
      method: "POST"
    });
  }
  const comments = await client.paginate(
    `/repos/${encoded}/issues/${dashboard.number}/comments`
  );
  return { comments, dashboard };
}

function renderContainmentComment({
  advisory,
  auditMarker,
  closedPulls,
  exposures,
  records,
  services,
  urgency
}) {
  return [
    `## HawkOps zero-day containment: ${advisory.advisoryId}`,
    "",
    `**${markdownInline(advisory.summary, 1_000)}**`,
    "",
    `- Urgency: **${urgency.verdict}** - ${markdownInline(urgency.reason)}`,
    `- Confirmed vulnerable dependencies: **${exposures.length}**`,
    `- Affected services: ${services.length ? services.map((entry) => `\`${markdownInline(entry, 100)}\``).join(", ") : "not declared"}`,
    `- Closed trusted risky pull requests: ${closedPulls.length ? closedPulls.map((number) => `#${number}`).join(", ") : "none"}`,
    "",
    "| Package | Installed | Minimum safe | Control |",
    "| --- | --- | --- | --- |",
    ...exposures.map((exposure, index) => {
      const fixed = exposure.fixedVersion
        ? `\`${exposure.fixedVersion}\``
        : "No fixed version published";
      const control = !exposure.fixedVersion
        ? "Package frozen"
        : records[index]?.remediationDispatched
          ? "Emergency PR workflow dispatched; older versions blocked"
          : "Emergency dispatch pending retry; older versions blocked";
      return `| \`${exposure.packageName}\` | \`${exposure.affectedVersion}\` | ${fixed} | ${control} |`;
    }),
    "",
    "Emergency pull requests require repository checks and human review. HawkOps never auto-merges zero-day remediation.",
    "",
    ...records.map(encodeZeroDayMarker),
    auditMarker
  ].join("\n");
}

async function dispatchEmergencyRemediation({
  advisoryId,
  controlClient,
  controlRepository,
  defaultBranch,
  exposure,
  repository
}) {
  await controlClient.request(
    `/repos/${encodeRepository(controlRepository)}/actions/workflows/renovate.yml/dispatches`,
    {
      body: JSON.stringify({
        inputs: {
          emergency_advisory: advisoryId,
          log_level: "info",
          mode: "apply",
          organization: repository.split("/")[0],
          remediation_datasource: exposure.ecosystem,
          remediation_package: exposure.packageName,
          remediation_version: exposure.fixedVersion,
          repositories: repository
        },
        ref: defaultBranch
      }),
      method: "POST"
    }
  );
}

async function containRepository({
  advisory,
  client,
  controlClient,
  controlRepository,
  exposure,
  privateKey,
  runId,
  urgency
}) {
  const encoded = encodeRepository(exposure.repository);
  const { comments, dashboard } = await ensureDashboard(
    client,
    exposure.repository
  );
  const botComments = comments.filter(
    (comment) => comment.user?.login === botLogin
  );
  const existingRecords = resolveActiveZeroDayRecords(botComments);
  const pulls = await client.paginate(
    `/repos/${encoded}/pulls?state=open`
  );
  const pendingExposures = exposure.confirmed.filter(
    (entry) =>
      !existingRecords.some(
        (record) =>
          record.advisoryId === advisory.advisoryId &&
          record.packageName.toLowerCase() === entry.packageName.toLowerCase() &&
          record.affectedVersion === entry.affectedVersion &&
          record.fixedVersion === entry.fixedVersion &&
          (!entry.fixedVersion || record.remediationDispatched)
      ) &&
      !pulls.some(
        (pull) =>
          `${pull.title || ""}\n${pull.body || ""}`
            .toLowerCase()
            .includes(advisory.advisoryId.toLowerCase()) &&
          `${pull.title || ""}\n${pull.body || ""}`
            .toLowerCase()
            .includes(entry.packageName.toLowerCase())
      )
  );
  if (!pendingExposures.length) {
    return {
      closedPulls: [],
      emergencyDispatches: 0,
      repository: exposure.repository,
      status: "already-contained"
    };
  }
  const riskyPulls = pulls.filter((pull) =>
    pendingExposures.some((entry) =>
      trustedRiskyPull(pull, entry.packageName, advisory.advisoryId)
    )
  );
  for (const pull of riskyPulls) {
    await client.request(`/repos/${encoded}/pulls/${pull.number}`, {
      body: JSON.stringify({ state: "closed" }),
      method: "PATCH"
    });
  }
  const records = pendingExposures.map((entry) =>
    createZeroDayRecord({
      actor: botLogin,
      advisoryId: advisory.advisoryId,
      affectedVersion: entry.affectedVersion,
      ecosystem: entry.ecosystem,
      fixedVersion: entry.fixedVersion,
      packageName: entry.packageName,
      remediationDispatched: false,
      severity: urgency.verdict
    })
  );
  const stagedAuditMarker = encodeAuditMarker(
    createSignedAuditRecord({
      action: "zero-day-containment",
      actor: botLogin,
      decision: "staged",
      deliveryId: String(runId || "scheduled"),
      evidence: {
        advisoryId: advisory.advisoryId,
        closedPulls: riskyPulls.map((pull) => pull.number),
        packages: pendingExposures.map((entry) => ({
          affectedVersion: entry.affectedVersion,
          fixedVersion: entry.fixedVersion,
          packageName: entry.packageName
        })),
        services: exposure.services
      },
      privateKey,
      target: exposure.repository
    })
  );
  const postedComment = await client.request(
    `/repos/${encoded}/issues/${dashboard.number}/comments`,
    {
      body: JSON.stringify({
        body: renderContainmentComment({
          advisory,
          auditMarker: stagedAuditMarker,
          closedPulls: riskyPulls.map((pull) => pull.number),
          exposures: pendingExposures,
          records,
          services: exposure.services,
          urgency
        })
      }),
      method: "POST"
    }
  );
  const dispatchedPackages = new Set();
  const dispatchErrors = [];
  for (const entry of pendingExposures.filter(
    (candidate) => candidate.fixedVersion
  )) {
    try {
      await dispatchEmergencyRemediation({
        advisoryId: advisory.advisoryId,
        controlClient,
        controlRepository,
        defaultBranch: "main",
        exposure: entry,
        repository: exposure.repository
      });
      dispatchedPackages.add(entry.packageName.toLowerCase());
    } catch (error) {
      dispatchErrors.push({
        error: cleanText(error.message, 300),
        packageName: entry.packageName
      });
    }
  }
  const finalRecords = pendingExposures.map((entry) =>
    createZeroDayRecord({
      actor: botLogin,
      advisoryId: advisory.advisoryId,
      affectedVersion: entry.affectedVersion,
      ecosystem: entry.ecosystem,
      fixedVersion: entry.fixedVersion,
      packageName: entry.packageName,
      remediationDispatched:
        Boolean(entry.fixedVersion) &&
        dispatchedPackages.has(entry.packageName.toLowerCase()),
      severity: urgency.verdict
    })
  );
  const finalAuditMarker = encodeAuditMarker(
    createSignedAuditRecord({
      action: "zero-day-containment",
      actor: botLogin,
      decision: dispatchErrors.length ? "partial" : "contained",
      deliveryId: String(runId || "scheduled"),
      evidence: {
        advisoryId: advisory.advisoryId,
        closedPulls: riskyPulls.map((pull) => pull.number),
        dispatchErrors,
        dispatchedPackages: [...dispatchedPackages],
        services: exposure.services
      },
      privateKey,
      target: exposure.repository
    })
  );
  if (postedComment?.id) {
    await client.request(
      `/repos/${encoded}/issues/comments/${encodeURIComponent(postedComment.id)}`,
      {
        body: JSON.stringify({
          body: renderContainmentComment({
            advisory,
            auditMarker: finalAuditMarker,
            closedPulls: riskyPulls.map((pull) => pull.number),
            exposures: pendingExposures,
            records: finalRecords,
            services: exposure.services,
            urgency
          })
        }),
        method: "PATCH"
      }
    );
  }
  return {
    closedPulls: riskyPulls.map((pull) => pull.number),
    dispatchErrors,
    emergencyDispatches: dispatchedPackages.size,
    repository: exposure.repository,
    status: dispatchErrors.length ? "containment-partial" : "contained"
  };
}

function renderReport(report) {
  const lines = [
    "# HawkOps zero-day response",
    "",
    `- Organization: \`${markdownInline(report.organization, 39)}\``,
    `- Mode: **${report.mode}**`,
    `- Repositories discovered: **${report.inventory.repositoriesDiscovered}**`,
    `- Repositories inspected: **${report.inventory.repositories.length}**`,
    `- Visibility errors: **${report.inventory.errors.length}**`,
    `- Critical advisories processed: **${report.incidents.length}**`,
    "",
    "| Advisory | Verdict | Affected repos | Possible repos | Services | Response |",
    "| --- | --- | ---: | ---: | ---: | --- |"
  ];
  if (!report.incidents.length) {
    lines.push("| No critical advisory detected | - | 0 | 0 | 0 | No writes |");
  } else {
    for (const incident of report.incidents) {
      lines.push(
        `| ${incident.advisory.advisoryId} | ${incident.urgency.verdict} | ${incident.exposure.affectedRepositories} | ${incident.exposure.possibleRepositories} | ${incident.exposure.affectedServices.length} | ${incident.response.length ? incident.response.map((entry) => entry.status).join(", ") : "dry-run"} |`
      );
    }
  }
  lines.push(
    "",
    "_Missing SBOM or version evidence is reported as incomplete visibility, never as proof of safety._",
    "",
    "_Emergency pull requests are review-gated and are never auto-merged._"
  );
  return lines.join("\n");
}

export async function runZeroDayResponse({
  advisoryId = "",
  client,
  controlClient = client,
  controlRepository = "MrBoodj011/HawkOps",
  fetchImplementation = fetch,
  mode = "dry-run",
  organization,
  privateKey,
  runId = "manual"
}) {
  if (
    !organizationPattern.test(String(organization || "")) ||
    !repositoryPattern.test(String(controlRepository || "")) ||
    !supportedModes.has(mode)
  ) {
    throw new Error("A GitHub organization and a valid zero-day mode are required.");
  }
  if (mode === "contain" && !privateKey) {
    throw new Error("HAWK_PRIVATE_KEY is required for signed containment.");
  }
  const inventory = await collectOrganizationInventory({
    client,
    organization
  });
  const advisories = advisoryId
    ? [await fetchOsvAdvisory(advisoryId, fetchImplementation)]
    : await discoverOrganizationAdvisories({
        fetchImplementation,
        inventory
      });
  const cveIds = unique(advisories.flatMap((advisory) => advisory.aliases))
    .filter((value) => /^CVE-/i.test(value))
    .map((value) => value.toUpperCase());
  const [epss, knownExploitedValues] = await Promise.all([
    fetchEpssScores(cveIds, fetchImplementation),
    fetchKnownExploitedCves(fetchImplementation)
  ]);
  const knownExploited = new Set(
    knownExploitedValues.map((value) => value.toUpperCase())
  );
  const incidents = [];
  for (const advisory of advisories) {
    const advisoryCves = advisory.aliases.filter((value) =>
      /^CVE-/i.test(value)
    );
    const highestEpss = advisoryCves
      .map((value) => epss[value.toUpperCase()])
      .filter((value) => Number.isFinite(value?.probability))
      .sort((left, right) => right.probability - left.probability)[0];
    const urgency = assessZeroDayUrgency({
      advisory,
      epss: highestEpss,
      knownExploited: advisoryCves.some((value) =>
        knownExploited.has(value.toUpperCase())
      )
    });
    if (!urgency.critical) {
      continue;
    }
    const exposure = analyzeAdvisoryExposure(advisory, inventory);
    const response = [];
    if (mode === "contain") {
      for (const repository of exposure.repositories.filter(
        (entry) => entry.status === "affected"
      )) {
        response.push(
          await containRepository({
            advisory,
            client,
            controlClient,
            controlRepository,
            exposure: repository,
            privateKey,
            runId,
            urgency
          })
        );
      }
    }
    incidents.push({ advisory, exposure, response, urgency });
  }
  const report = {
    generatedAt: new Date().toISOString(),
    incidents,
    inventory,
    mode,
    organization,
    version: 1
  };
  return {
    markdown: renderReport(report),
    report
  };
}

async function main() {
  const token = process.env.HAWK_APP_TOKEN || process.env.GITHUB_TOKEN;
  const controlToken = process.env.HAWK_CONTROL_TOKEN || token;
  const organization =
    process.env.HAWK_ORGANIZATION || "Cybrense-IT-Services";
  const mode = process.env.HAWK_ZERO_DAY_MODE || "dry-run";
  if (!token) {
    throw new Error("HAWK_APP_TOKEN is required.");
  }
  const client = new GitHubClient(token);
  const controlClient = new GitHubClient(controlToken);
  const result = await runZeroDayResponse({
    advisoryId: process.env.HAWK_ZERO_DAY_ADVISORY || "",
    client,
    controlClient,
    controlRepository:
      process.env.HAWK_CONTROL_REPOSITORY ||
      "MrBoodj011/HawkOps",
    mode,
    organization,
    privateKey: process.env.HAWK_PRIVATE_KEY?.replaceAll("\\n", "\n"),
    runId: process.env.GITHUB_RUN_ID || "manual"
  });
  const outputDirectory = path.resolve("reports", "zero-day");
  await fs.mkdir(outputDirectory, { recursive: true });
  await Promise.all([
    fs.writeFile(
      path.join(outputDirectory, "response.json"),
      `${JSON.stringify(result.report, null, 2)}\n`
    ),
    fs.writeFile(
      path.join(outputDirectory, "response.md"),
      `${result.markdown}\n`
    ),
    process.env.GITHUB_STEP_SUMMARY
      ? fs.appendFile(process.env.GITHUB_STEP_SUMMARY, `${result.markdown}\n`)
      : Promise.resolve()
  ]);
  console.log(result.markdown);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}
