import assert from "node:assert/strict";
import crypto from "node:crypto";
import test from "node:test";

import {
  analyzeAdvisoryExposure,
  assessZeroDayUrgency,
  compareDependencyVersions,
  evaluateAffectedVersion,
  normalizeAdvisory,
  runZeroDayResponse,
  selectFixedVersion
} from "./zero-day-response.mjs";

const advisoryFixture = {
  affected: [
    {
      package: { ecosystem: "npm", name: "unsafe-package" },
      ranges: [
        {
          events: [{ introduced: "1.0.0" }, { fixed: "1.4.2" }],
          type: "SEMVER"
        }
      ]
    }
  ],
  aliases: ["CVE-2026-12345"],
  database_specific: { severity: "CRITICAL" },
  id: "GHSA-test-1234-5678",
  summary: "Remote code execution in unsafe-package"
};

test("version range evaluation is deterministic and fixed versions are excluded", () => {
  const affected = advisoryFixture.affected[0];
  assert.equal(compareDependencyVersions("1.4.0", "1.3.9"), 1);
  assert.equal(evaluateAffectedVersion(affected, "1.4.0"), "affected");
  assert.equal(evaluateAffectedVersion(affected, "1.4.2"), "not-affected");
  assert.equal(evaluateAffectedVersion(affected, "not-semver"), "unknown");
  assert.equal(selectFixedVersion(affected, "1.4.0"), "1.4.2");
});

test("advisory normalization and urgency combine severity with exploit evidence", () => {
  const advisory = normalizeAdvisory(advisoryFixture);
  assert.equal(advisory.advisoryId, "CVE-2026-12345");
  assert.equal(advisory.affected[0].ecosystem, "npm");
  assert.deepEqual(
    assessZeroDayUrgency({
      advisory,
      epss: { probability: 0.91 }
    }),
    {
      critical: true,
      epss: 0.91,
      knownExploited: false,
      reason: "Advisory severity is critical",
      verdict: "critical"
    }
  );
});

test("exposure analysis separates confirmed and incomplete repository evidence", () => {
  const advisory = normalizeAdvisory(advisoryFixture);
  const exposure = analyzeAdvisoryExposure(advisory, {
    repositories: [
      {
        images: ["api-image"],
        packages: [
          {
            direct: true,
            ecosystem: "npm",
            name: "unsafe-package",
            version: "1.4.0"
          }
        ],
        repository: "Example/api",
        services: ["payments"],
        url: "https://github.com/Example/api"
      },
      {
        images: [],
        packages: [
          {
            direct: false,
            ecosystem: "npm",
            name: "unsafe-package",
            version: "workspace:*"
          }
        ],
        repository: "Example/portal",
        services: ["web"],
        url: "https://github.com/Example/portal"
      }
    ]
  });
  assert.equal(exposure.affectedRepositories, 1);
  assert.equal(exposure.possibleRepositories, 1);
  assert.deepEqual(exposure.affectedServices, ["payments"]);
  assert.equal(
    exposure.repositories[0].confirmed[0].fixedVersion,
    "1.4.2"
  );
});

function zeroDayFetch(url) {
  if (url.includes("api.osv.dev/v1/vulns/")) {
    return Promise.resolve({
      json: async () => advisoryFixture,
      ok: true,
      status: 200
    });
  }
  if (url.includes("api.first.org/data/v1/epss")) {
    return Promise.resolve({
      json: async () => ({
        data: [
          { cve: "CVE-2026-12345", epss: "0.93", percentile: "0.999" }
        ]
      }),
      ok: true,
      status: 200
    });
  }
  if (url.includes("known_exploited_vulnerabilities.json")) {
    return Promise.resolve({
      json: async () => ({
        vulnerabilities: [{ cveID: "CVE-2026-12345" }]
      }),
      ok: true,
      status: 200
    });
  }
  throw new Error(`Unexpected fetch: ${url}`);
}

function responseClient() {
  const calls = [];
  return {
    calls,
    async paginate(endpoint) {
      calls.push({ endpoint, method: "GET" });
      if (endpoint.startsWith("/orgs/Example/repos")) {
        return [
          {
            archived: false,
            default_branch: "main",
            fork: false,
            full_name: "Example/api",
            html_url: "https://github.com/Example/api",
            name: "api",
            topics: ["payments"]
          }
        ];
      }
      if (endpoint.includes("/issues?")) {
        return [{ number: 4, title: "HawkOps Dependency Dashboard" }];
      }
      if (endpoint.endsWith("/issues/4/comments")) {
        return [];
      }
      if (endpoint.endsWith("/pulls?state=open")) {
        return [
          {
            body: "Update unsafe-package to 1.4.1",
            head: { ref: "renovate/unsafe-package-1.x" },
            number: 7,
            title: "Update unsafe-package",
            user: { login: "renovate[bot]" }
          }
        ];
      }
      throw new Error(`Unexpected paginate: ${endpoint}`);
    },
    async request(endpoint, options = {}) {
      calls.push({ endpoint, method: options.method || "GET", options });
      if (endpoint.endsWith("/dependency-graph/sbom")) {
        return {
          sbom: {
            documentDescribes: ["SPDXRef-root"],
            packages: [
              {
                SPDXID: "SPDXRef-root",
                name: "api",
                versionInfo: "1.0.0"
              },
              {
                SPDXID: "SPDXRef-vulnerable",
                externalRefs: [
                  {
                    referenceLocator: "pkg:npm/unsafe-package@1.4.0",
                    referenceType: "purl"
                  }
                ],
                name: "unsafe-package",
                versionInfo: "1.4.0"
              }
            ],
            relationships: [
              {
                relatedSpdxElement: "SPDXRef-vulnerable",
                relationshipType: "DEPENDS_ON",
                spdxElementId: "SPDXRef-root"
              }
            ]
          }
        };
      }
      if (endpoint.includes("/contents/.github/hawk-impact.json")) {
        return {
          content: Buffer.from(
            JSON.stringify({ images: ["api"], services: ["checkout"] })
          ).toString("base64")
        };
      }
      if (
        endpoint.endsWith("/issues/4/comments") &&
        options.method === "POST"
      ) {
        return { id: 99 };
      }
      return {};
    }
  };
}

test("zero-day containment scans SBOMs, freezes the package, and dispatches an emergency PR", async () => {
  const client = responseClient();
  const controlCalls = [];
  const controlClient = {
    async request(endpoint, options = {}) {
      controlCalls.push({ endpoint, method: options.method || "GET", options });
      return {};
    }
  };
  const privateKey = crypto.generateKeyPairSync("rsa", {
    modulusLength: 2048
  }).privateKey;
  const result = await runZeroDayResponse({
    advisoryId: "CVE-2026-12345",
    client,
    controlClient,
    controlRepository: "Example/HawkOps",
    fetchImplementation: zeroDayFetch,
    mode: "contain",
    organization: "Example",
    privateKey,
    runId: "42"
  });
  assert.equal(result.report.incidents.length, 1);
  assert.equal(
    result.report.incidents[0].exposure.affectedRepositories,
    1
  );
  assert.equal(
    result.report.incidents[0].response[0].status,
    "contained"
  );
  assert.equal(
    client.calls.some(
      (call) =>
        call.endpoint.endsWith("/pulls/7") && call.method === "PATCH"
    ),
    true
  );
  const comment = client.calls.find(
    (call) =>
      call.endpoint.endsWith("/issues/4/comments") &&
      call.method === "POST"
  );
  const commentBody = JSON.parse(comment.options.body).body;
  assert.match(commentBody, /hawk-zero-day:/);
  assert.match(commentBody, /hawk-audit:/);
  assert.equal(
    client.calls.some(
      (call) =>
        call.endpoint.endsWith("/issues/comments/99") &&
        call.method === "PATCH"
    ),
    true
  );
  assert.equal(
    client.calls.some((call) =>
      call.endpoint.endsWith("/actions/workflows/renovate.yml/dispatches")
    ),
    false
  );
  const dispatch = controlCalls.find((call) =>
    call.endpoint.endsWith("/actions/workflows/renovate.yml/dispatches")
  );
  assert.equal(dispatch.method, "POST");
  assert.deepEqual(JSON.parse(dispatch.options.body).inputs, {
    emergency_advisory: "CVE-2026-12345",
    log_level: "info",
    mode: "apply",
    organization: "Example",
    remediation_datasource: "npm",
    remediation_package: "unsafe-package",
    remediation_version: "1.4.2",
    repositories: "Example/api"
  });
  assert.match(result.markdown, /Emergency pull requests are review-gated/);
});

test("dry-run reports exposure without writing repository state", async () => {
  const client = responseClient();
  const result = await runZeroDayResponse({
    advisoryId: "CVE-2026-12345",
    client,
    fetchImplementation: zeroDayFetch,
    mode: "dry-run",
    organization: "Example"
  });
  assert.equal(result.report.incidents[0].response.length, 0);
  assert.equal(
    client.calls.some((call) => call.method !== "GET"),
    false
  );
});

test("zero-day evidence escapes advisory and impact Markdown", async () => {
  const client = responseClient();
  client.request = async function request(endpoint, options = {}) {
    this.calls.push({ endpoint, method: options.method || "GET", options });
    if (endpoint.endsWith("/dependency-graph/sbom")) {
      return {
        sbom: {
          documentDescribes: ["SPDXRef-root"],
          packages: [
            {
              SPDXID: "SPDXRef-vulnerable",
              externalRefs: [
                {
                  referenceLocator: "pkg:npm/unsafe-package@1.4.0",
                  referenceType: "purl"
                }
              ],
              name: "unsafe-package",
              versionInfo: "1.4.0"
            }
          ],
          relationships: []
        }
      };
    }
    if (endpoint.includes("/contents/.github/hawk-impact.json")) {
      return {
        content: Buffer.from(
          JSON.stringify({ services: ["payments | <script>"] })
        ).toString("base64")
      };
    }
    return {};
  };
  const result = await runZeroDayResponse({
    advisoryId: "CVE-2026-12345",
    client,
    fetchImplementation: async (url) => {
      if (url.includes("api.osv.dev/v1/vulns/")) {
        return {
          json: async () => ({
            ...advisoryFixture,
            summary: "Critical | <script>alert(1)</script>"
          }),
          ok: true,
          status: 200
        };
      }
      return zeroDayFetch(url);
    },
    mode: "contain",
    organization: "Example",
    privateKey: crypto.generateKeyPairSync("rsa", {
      modulusLength: 2048
    }).privateKey
  });
  const comment = client.calls.find(
    (call) =>
      call.endpoint.endsWith("/issues/4/comments") &&
      call.method === "POST"
  );
  const commentBody = JSON.parse(comment.options.body).body;
  assert.doesNotMatch(commentBody, /<script\b/i);
  assert.match(commentBody, /Critical &#124; &lt;script&gt;/);
  assert.match(commentBody, /payments &#124; &lt;script&gt;/);
});
