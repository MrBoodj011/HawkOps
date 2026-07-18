import assert from "node:assert/strict";
import test from "node:test";

import {
  buildCrossRepositoryImpactGraph,
  buildGitHubAnnotations,
  calculateExploitRisk,
  classifyReachability,
  detectSemanticBreakingChanges,
  enrichVulnerabilityFindings,
  extractCveIds,
  fetchEpssScores,
  fetchKnownExploitedCves,
  mergeVulnerabilityAlerts,
  mergeReachabilityEvidence,
  normalizeScorecard,
  osvFindingsToAlerts,
  queryOsvPackages
} from "./advanced-intelligence.mjs";

test("CVE extraction and EPSS enrichment use evidence without inventing it", async () => {
  assert.deepEqual(
    extractCveIds({
      security_advisory: {
        identifiers: [{ value: "CVE-2026-12345" }]
      }
    }),
    ["CVE-2026-12345"]
  );
  const scores = await fetchEpssScores(
    ["CVE-2026-12345"],
    async () => ({
      json: async () => ({
        data: [{ cve: "CVE-2026-12345", epss: "0.87", percentile: "0.99" }]
      }),
      ok: true
    })
  );
  assert.equal(scores["CVE-2026-12345"].probability, 0.87);
});

test("OSV batch queries map vulnerabilities back to packages", async () => {
  const values = await queryOsvPackages(
    [
      {
        name: "incomplete"
      },
      {
        externalRefs: [
          { referenceLocator: "pkg:npm/react@19.0.0", referenceType: "purl" }
        ]
      }
    ],
    async (_url, options) => {
      assert.equal(JSON.parse(options.body).queries[0].package.purl, "pkg:npm/react@19.0.0");
      return {
        json: async () => ({ results: [{ vulns: [{ id: "GHSA-test" }] }] }),
        ok: true
      };
    }
  );
  assert.equal(values[0].vulnerability.id, "GHSA-test");
  assert.equal(values[0].package.externalRefs.length, 1);
});

test("OSV, CISA KEV, and Dependabot evidence merge without duplicates", async () => {
  const knownExploited = await fetchKnownExploitedCves(async () => ({
    json: async () => ({
      vulnerabilities: [
        { cveID: "CVE-2026-12345" },
        { cveID: "invalid" }
      ]
    }),
    ok: true
  }));
  assert.deepEqual(knownExploited, ["CVE-2026-12345"]);
  const osvAlerts = osvFindingsToAlerts([
    {
      package: { name: "react" },
      query: { ecosystem: "npm" },
      vulnerability: {
        aliases: ["CVE-2026-12345"],
        database_specific: { severity: "HIGH" },
        id: "GHSA-test",
        summary: "Test advisory"
      }
    }
  ]);
  assert.equal(osvAlerts[0].dependency.package.name, "react");
  assert.equal(osvAlerts[0].security_advisory.severity, "high");
  const dependabot = {
    dependency: { package: { name: "react" } },
    security_advisory: {
      identifiers: [{ type: "CVE", value: "CVE-2026-12345" }],
      severity: "high"
    }
  };
  assert.equal(mergeVulnerabilityAlerts(osvAlerts, [dependabot]).length, 1);
  assert.equal(
    mergeVulnerabilityAlerts(osvAlerts, [dependabot])[0].source,
    undefined
  );
});

test("reachability prefers call traces over dependency-position heuristics", () => {
  const reachable = classifyReachability({
    evidence: { traces: [{ package: "react", path: "src/app.ts" }] },
    graph: { direct: ["react"] },
    packageName: "react"
  });
  assert.equal(reachable.status, "reachable");
  assert.equal(reachable.confidence, 95);
  const unknown = classifyReachability({
    graph: { transitive: ["lodash"] },
    packageName: "lodash"
  });
  assert.equal(unknown.status, "unknown");
});

test("pull request reachability can raise risk but cannot downgrade protected evidence", () => {
  const merged = mergeReachabilityEvidence(
    {
      packages: {
        "safe-package": { status: "unreachable" },
        "used-package": { status: "reachable" }
      }
    },
    {
      imports: ["safe-package"],
      packages: {
        "safe-package": { status: "likely" },
        "used-package": { status: "unreachable" }
      }
    }
  );
  assert.equal(merged.packages["safe-package"].status, "likely");
  assert.equal(merged.packages["used-package"].status, "reachable");
  assert.deepEqual(merged.imports, ["safe-package"]);
});

test("vulnerability findings combine KEV, EPSS, and reachability", () => {
  const findings = enrichVulnerabilityFindings({
    alerts: [
      {
        dependency: { package: { name: "react" } },
        security_advisory: {
          identifiers: [{ value: "CVE-2026-12345" }]
        }
      }
    ],
    epss: {
      "CVE-2026-12345": { percentile: 0.99, probability: 0.87 }
    },
    graph: { direct: ["react"] },
    knownExploited: ["CVE-2026-12345"],
    reachabilityEvidence: { imports: ["react"] }
  });
  assert.equal(findings[0].alert.cisaKev, true);
  assert.equal(findings[0].alert.epss, 0.87);
  assert.equal(findings[0].reachability.status, "likely");
});

test("semantic diff identifies API, schema, and type removals", () => {
  const result = detectSemanticBreakingChanges({
    after: {
      api: { createUser: "(input: AdminInput) => User" },
      database: {},
      types: { User: "{id:string}" }
    },
    before: {
      api: {
        createUser: "(input: UserInput) => User",
        deleteUser: "(id:string) => void"
      },
      database: { "users.email": "varchar not-null" },
      types: { User: "{id:string}" }
    }
  });
  assert.equal(result.breaking.length, 3);
  assert.equal(result.breaking.some((finding) => finding.name === "deleteUser"), true);
});

test("Scorecard, annotations, and exploit risk are normalized", () => {
  const scorecard = normalizeScorecard({
    checks: [
      { name: "Pinned-Dependencies", score: 10 },
      { name: "Branch-Protection", score: 3 }
    ]
  });
  assert.equal(scorecard.status, "review");
  assert.equal(scorecard.highRiskChecks.length, 1);
  const annotations = buildGitHubAnnotations({
    files: ["package.json"],
    findings: [{ line: 2, message: "Breaking API", severity: "breaking" }]
  });
  assert.equal(annotations[0].annotation_level, "failure");
  assert.equal(
    calculateExploitRisk({
      baseScore: 70,
      epss: 0.9,
      knownExploited: true,
      reachability: { status: "reachable" }
    }),
    100
  );
});

test("cross-repository impact graph sorts the largest blast radius first", () => {
  const graph = buildCrossRepositoryImpactGraph({
    changedPackages: ["shared-auth"],
    repositories: [
      {
        dependencies: ["shared-auth"],
        dependents: ["mobile", "portal"],
        images: ["api"],
        name: "org/api",
        services: ["auth", "users"]
      },
      {
        dependencies: ["shared-auth"],
        name: "org/worker",
        services: ["jobs"]
      }
    ]
  });
  assert.equal(graph.impacted[0].repository, "org/api");
  assert.equal(graph.repositoriesScanned, 2);
  assert.ok(graph.maximumBlastRadius > graph.impacted[1].blastRadius);
});
