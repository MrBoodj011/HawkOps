const cvePattern = /\bCVE-\d{4}-\d{4,}\b/gi;
const allowedReachability = new Set([
  "reachable",
  "likely",
  "possible",
  "unknown",
  "unreachable"
]);
const reachabilityRiskOrder = new Map([
  ["unreachable", 0],
  ["unknown", 1],
  ["possible", 2],
  ["likely", 3],
  ["reachable", 4]
]);

function intelligenceClamp(value) {
  return Math.max(0, Math.min(100, Math.round(Number(value) || 0)));
}

function packageNameFromAlert(alert = {}) {
  return String(
    alert.dependency?.package?.name ||
      alert.security_vulnerability?.package?.name ||
      alert.package?.name ||
      ""
  ).toLowerCase();
}

export function extractCveIds(value = {}) {
  const source =
    typeof value === "string"
      ? value
      : JSON.stringify({
          aliases: value.aliases,
          cveId: value.cveId,
          identifiers: value.security_advisory?.identifiers,
          summary: value.security_advisory?.summary
        });
  return [...new Set((source.match(cvePattern) || []).map((id) => id.toUpperCase()))];
}

export async function fetchEpssScores(
  cveIds,
  fetchImplementation = fetch
) {
  const ids = [...new Set((cveIds || []).map(String).map((id) => id.toUpperCase()))]
    .filter((id) => /^CVE-\d{4}-\d{4,}$/.test(id))
    .slice(0, 100);
  if (!ids.length) {
    return {};
  }
  try {
    const response = await fetchImplementation(
      `https://api.first.org/data/v1/epss?cve=${encodeURIComponent(ids.join(","))}`,
      {
        headers: {
          Accept: "application/json",
          "User-Agent": "cybrense-hawk-security-intelligence"
        },
        signal: AbortSignal.timeout(4_000)
      }
    );
    if (!response.ok) {
      return {};
    }
    const body = await response.json();
    return Object.fromEntries(
      (body.data || [])
        .map((entry) => [
          String(entry.cve || "").toUpperCase(),
          {
            percentile: Number(entry.percentile),
            probability: Number(entry.epss)
          }
        ])
        .filter(
          ([id, value]) =>
            /^CVE-\d{4}-\d{4,}$/.test(id) &&
            Number.isFinite(value.probability)
        )
    );
  } catch {
    return {};
  }
}

function purlFromPackage(packageEntry = {}) {
  const reference = (packageEntry.externalRefs || []).find(
    (entry) =>
      String(entry.referenceType || "").toLowerCase() === "purl" ||
      String(entry.referenceLocator || "").startsWith("pkg:")
  );
  return String(reference?.referenceLocator || packageEntry.purl || "");
}

export async function queryOsvPackages(
  packages,
  fetchImplementation = fetch
) {
  const queryEntries = (packages || [])
    .map((entry) => {
      const purl = purlFromPackage(entry);
      if (purl) {
        return {
          query: { package: { purl } },
          source: entry
        };
      }
      if (entry.name && entry.versionInfo && entry.ecosystem) {
        return {
          query: {
            package: {
              ecosystem: String(entry.ecosystem),
              name: String(entry.name)
            },
            version: String(entry.versionInfo)
          },
          source: entry
        };
      }
      return null;
    })
    .filter(Boolean)
    .slice(0, 1000);
  const queries = queryEntries.map((entry) => entry.query);
  if (!queries.length) {
    return [];
  }
  try {
    const response = await fetchImplementation(
      "https://api.osv.dev/v1/querybatch",
      {
        body: JSON.stringify({ queries }),
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "User-Agent": "cybrense-hawk-security-intelligence"
        },
        method: "POST",
        signal: AbortSignal.timeout(8_000)
      }
    );
    if (!response.ok) {
      return [];
    }
    const body = await response.json();
    return (body.results || []).flatMap((result, index) =>
      (result.vulns || []).map((vulnerability) => ({
        package: queryEntries[index]?.source,
        query: queries[index]?.package,
        vulnerability
      }))
    );
  } catch {
    return [];
  }
}

let knownExploitedCache = {
  expiresAt: 0,
  values: []
};

export async function fetchKnownExploitedCves(fetchImplementation = fetch) {
  if (knownExploitedCache.expiresAt > Date.now()) {
    return [...knownExploitedCache.values];
  }
  try {
    const response = await fetchImplementation(
      "https://www.cisa.gov/sites/default/files/feeds/known_exploited_vulnerabilities.json",
      {
        headers: {
          Accept: "application/json",
          "User-Agent": "cybrense-hawk-security-intelligence"
        },
        signal: AbortSignal.timeout(5_000)
      }
    );
    if (!response.ok) {
      return [];
    }
    const body = await response.json();
    const values = [
      ...new Set(
        (body.vulnerabilities || [])
          .map((entry) => String(entry.cveID || "").toUpperCase())
          .filter((id) => /^CVE-\d{4}-\d{4,}$/.test(id))
      )
    ];
    knownExploitedCache = {
      expiresAt: Date.now() + 6 * 60 * 60_000,
      values
    };
    return [...values];
  } catch {
    return [];
  }
}

function nameFromPurl(value = "") {
  const withoutVersion = String(value)
    .replace(/^pkg:[^/]+\//, "")
    .split("@")[0];
  return decodeURIComponent(withoutVersion || "");
}

export function osvFindingsToAlerts(findings = []) {
  return findings.map(
    ({
      package: packageEntry = {},
      query = {},
      vulnerability = {}
    }) => {
      const packageName =
        packageEntry.name ||
        nameFromPurl(packageEntry.purl) ||
        nameFromPurl(query.purl) ||
        query.name ||
        "unknown";
      const aliases = [
        vulnerability.id,
        ...(vulnerability.aliases || [])
      ].filter(Boolean);
      const severity = String(
        vulnerability.database_specific?.severity || "unknown"
      ).toLowerCase();
      return {
        dependency: {
          package: {
            ecosystem:
              query.ecosystem || packageEntry.ecosystem || "unknown",
            name: packageName
          }
        },
        security_advisory: {
          identifiers: aliases.map((value) => ({
            type: /^CVE-/i.test(value) ? "CVE" : "OSV",
            value
          })),
          severity: ["critical", "high", "moderate", "medium", "low"].includes(
            severity
          )
            ? severity === "medium"
              ? "moderate"
              : severity
            : "unknown",
          summary: String(
            vulnerability.summary || vulnerability.details || ""
          )
        },
        source: "OSV"
      };
    }
  );
}

export function mergeVulnerabilityAlerts(...groups) {
  const alerts = new Map();
  for (const alert of groups.flat()) {
    const packageName = packageNameFromAlert(alert);
    const identifiers = extractCveIds(alert);
    const fallbackIdentifier =
      alert.security_advisory?.identifiers?.[0]?.value ||
      alert.security_vulnerability?.advisory?.ghsa_id ||
      alert.number ||
      "unknown";
    const key =
      `${packageName}:${identifiers.sort().join(",") || fallbackIdentifier}`;
    if (!alerts.has(key) || alert.source !== "OSV") {
      alerts.set(key, alert);
    }
  }
  return [...alerts.values()];
}

export function classifyReachability({
  evidence = {},
  graph = {},
  packageName = ""
}) {
  const normalizedName = String(packageName).toLowerCase();
  const configured = String(
    evidence.packages?.[normalizedName]?.status ||
      evidence.packages?.[packageName]?.status ||
      ""
  ).toLowerCase();
  if (allowedReachability.has(configured)) {
    return {
      confidence: intelligenceClamp(
        evidence.packages?.[normalizedName]?.confidence ??
          evidence.packages?.[packageName]?.confidence ??
          90
      ),
      reason:
        evidence.packages?.[normalizedName]?.reason ||
        evidence.packages?.[packageName]?.reason ||
        "Repository-provided reachability evidence",
      status: configured
    };
  }
  const traces = (evidence.traces || []).filter(
    (trace) => String(trace.package || "").toLowerCase() === normalizedName
  );
  if (traces.length) {
    return {
      confidence: 95,
      reason: `${traces.length} call or import trace(s) reach the package`,
      status: "reachable"
    };
  }
  const imported = (evidence.imports || []).some(
    (entry) => String(entry).toLowerCase() === normalizedName
  );
  if (imported) {
    return {
      confidence: 80,
      reason: "The package is imported by application code",
      status: "likely"
    };
  }
  if ((graph.direct || []).some((entry) => String(entry).toLowerCase() === normalizedName)) {
    return {
      confidence: 55,
      reason: "Direct dependency without call-level evidence",
      status: "possible"
    };
  }
  if (
    (graph.transitive || []).some(
      (entry) => String(entry).toLowerCase() === normalizedName
    )
  ) {
    return {
      confidence: 35,
      reason: "Transitive dependency without call-level evidence",
      status: "unknown"
    };
  }
  return {
    confidence: 20,
    reason: "No trustworthy reachability evidence is available",
    status: "unknown"
  };
}

export function mergeReachabilityEvidence(base = {}, head = {}) {
  const packages = {};
  for (const [name, evidence] of Object.entries(base.packages || {})) {
    const status = String(evidence?.status || "").toLowerCase();
    if (allowedReachability.has(status)) {
      packages[String(name).toLowerCase()] = {
        ...evidence,
        status
      };
    }
  }
  for (const [name, evidence] of Object.entries(head.packages || {})) {
    const status = String(evidence?.status || "").toLowerCase();
    if (!["possible", "likely", "reachable"].includes(status)) {
      continue;
    }
    const normalizedName = String(name).toLowerCase();
    const current = packages[normalizedName];
    if (
      !current ||
      reachabilityRiskOrder.get(status) >
        reachabilityRiskOrder.get(current.status)
    ) {
      packages[normalizedName] = {
        ...evidence,
        status
      };
    }
  }
  const imports = [
    ...new Set([...(base.imports || []), ...(head.imports || [])].map(String))
  ];
  const traces = [
    ...(base.traces || []),
    ...(head.traces || [])
  ].filter(
    (trace, index, values) =>
      values.findIndex(
        (candidate) =>
          String(candidate?.package || "") ===
            String(trace?.package || "") &&
          String(candidate?.path || "") === String(trace?.path || "")
      ) === index
  );
  return { imports, packages, traces };
}

export function enrichVulnerabilityFindings({
  alerts = [],
  epss = {},
  graph = {},
  knownExploited = [],
  reachabilityEvidence = {}
}) {
  const kev = new Set((knownExploited || []).map(String).map((id) => id.toUpperCase()));
  return alerts.map((alert) => {
    const cveIds = extractCveIds(alert);
    const packageName = packageNameFromAlert(alert);
    const epssEntries = cveIds
      .map((id) => epss[id])
      .filter((entry) => Number.isFinite(entry?.probability));
    const highestEpss = epssEntries.sort(
      (left, right) => right.probability - left.probability
    )[0] || null;
    const reachability = classifyReachability({
      evidence: reachabilityEvidence,
      graph,
      packageName
    });
    return {
      alert: {
        ...alert,
        cisaKev: cveIds.some((id) => kev.has(id)),
        epss: highestEpss?.probability ?? alert.epss
      },
      cveIds,
      epss: highestEpss,
      packageName,
      reachability
    };
  });
}

function normalizedSurface(value = {}) {
  const entries = value instanceof Map ? [...value.entries()] : Object.entries(value || {});
  return new Map(
    entries.map(([name, signature]) => [
      String(name),
      typeof signature === "string"
        ? signature.trim()
        : JSON.stringify(signature)
    ])
  );
}

export function detectSemanticBreakingChanges({
  after = {},
  before = {}
}) {
  const categories = ["api", "database", "docker", "environment", "types"];
  const findings = [];
  for (const category of categories) {
    const previous = normalizedSurface(before[category]);
    const current = normalizedSurface(after[category]);
    for (const [name, signature] of previous) {
      if (!current.has(name)) {
        findings.push({
          category,
          change: "removed",
          name,
          severity: "breaking"
        });
      } else if (current.get(name) !== signature) {
        findings.push({
          after: current.get(name),
          before: signature,
          category,
          change: "signature-changed",
          name,
          severity: "breaking"
        });
      }
    }
    for (const name of current.keys()) {
      if (!previous.has(name)) {
        findings.push({
          category,
          change: "added",
          name,
          severity: "compatible"
        });
      }
    }
  }
  return {
    breaking: findings.filter((finding) => finding.severity === "breaking"),
    compatible: findings.filter((finding) => finding.severity === "compatible"),
    findings
  };
}

export function normalizeScorecard(result = {}) {
  const checks = (result.checks || []).map((check) => ({
    name: String(check.name || "unknown"),
    reason: String(check.reason || ""),
    score: Math.max(0, Math.min(10, Number(check.score) || 0))
  }));
  const score = Number.isFinite(Number(result.score))
    ? Math.max(0, Math.min(10, Number(result.score)))
    : checks.length
      ? checks.reduce((total, check) => total + check.score, 0) / checks.length
      : 0;
  return {
    checks,
    highRiskChecks: checks.filter((check) => check.score < 5),
    score: Number(score.toFixed(1)),
    status: score >= 8 ? "strong" : score >= 6 ? "review" : "weak"
  };
}

export function buildGitHubAnnotations({
  files = [],
  findings = []
}) {
  const normalizedFiles = files
    .map((file) => String(file.filename || file))
    .filter(Boolean);
  const fallback = normalizedFiles[0] || "package.json";
  return findings.slice(0, 50).map((finding) => ({
    annotation_level:
      finding.severity === "breaking" || finding.blocked ? "failure" : "warning",
    end_line: Math.max(1, Number(finding.endLine || finding.line || 1)),
    message: String(finding.message || finding.reason || finding.name || "HawkOps finding")
      .replace(/[\r\n]+/g, " ")
      .slice(0, 64_000),
    path: normalizedFiles.includes(finding.path) ? finding.path : fallback,
    start_line: Math.max(1, Number(finding.line || 1)),
    title: String(finding.title || "HawkOps supply-chain finding").slice(0, 255)
  }));
}

export function buildCrossRepositoryImpactGraph({
  changedPackages = [],
  repositories = []
}) {
  const changed = new Set(changedPackages.map(String).map((value) => value.toLowerCase()));
  const nodes = repositories.map((repository) => ({
    dependencies: [...new Set((repository.dependencies || []).map(String))],
    dependents: [...new Set((repository.dependents || []).map(String))],
    images: [...new Set((repository.images || []).map(String))],
    name: String(repository.name),
    services: [...new Set((repository.services || []).map(String))]
  }));
  const impacted = nodes
    .map((node) => {
      const matchedPackages = node.dependencies.filter((dependency) =>
        changed.has(dependency.toLowerCase())
      );
      if (!matchedPackages.length) {
        return null;
      }
      const blastRadius =
        matchedPackages.length * 10 +
        node.dependents.length * 8 +
        node.services.length * 6 +
        node.images.length * 4;
      return {
        blastRadius: intelligenceClamp(blastRadius),
        images: node.images,
        matchedPackages,
        repository: node.name,
        services: node.services
      };
    })
    .filter(Boolean)
    .sort((left, right) => right.blastRadius - left.blastRadius);
  return {
    changedPackages: [...changed].sort(),
    impacted,
    maximumBlastRadius: impacted[0]?.blastRadius || 0,
    repositoriesScanned: nodes.length
  };
}

export function calculateExploitRisk({
  baseScore,
  epss,
  knownExploited = false,
  reachability = { status: "unknown" }
}) {
  let score = Number(baseScore) || 0;
  if (knownExploited) {
    score = Math.max(score, 90);
  }
  if (Number.isFinite(Number(epss))) {
    score += Number(epss) >= 0.7 ? 12 : Number(epss) >= 0.3 ? 6 : 0;
  }
  if (reachability.status === "reachable") {
    score += 12;
  } else if (reachability.status === "likely") {
    score += 7;
  } else if (reachability.status === "unreachable") {
    score -= 20;
  }
  return intelligenceClamp(score);
}
