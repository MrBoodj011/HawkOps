import assert from "node:assert/strict";
import test from "node:test";

import {
  buildDoctorReport,
  buildPreviewReport,
  inspectRepository
} from "./repository-inspection.mjs";

test("doctor reports missing installation and repository controls", () => {
  const report = buildDoctorReport({
    files: ["package-lock.json"],
    permissions: { contents: "read" },
    repository: "Cybrense-IT-Services/example",
    security: { dependabot: false, secretScanning: false },
    automationActive: true,
    workflows: []
  });
  assert.match(report, /Attention required/);
  assert.match(report, /expected write/);
  assert.match(report, /Secret scanning is disabled/);
  assert.match(report, /Findings by category/);
  assert.match(report, /Architecture/);
});

test("preview remains a read-only report", () => {
  const report = buildPreviewReport({
    packageName: "react",
    pulls: [],
    sbom: { packages: [{ name: "react" }] }
  });
  assert.match(report, /No branch or pull request was created/);
  assert.match(report, /Package found in SBOM: \*\*yes\*\*/);
});

test("doctor analyzes architecture, performance, tests, CI, docs, and dependency evidence", () => {
  const result = inspectRepository({
    automationActive: false,
    dependencyAssessments: [
      {
        available: true,
        packageName: "legacy-package",
        signals: [
          {
            evidence: "The package source repository is archived",
            recommendation: "Select an actively maintained replacement",
            severity: "high",
            type: "abandoned"
          }
        ]
      }
    ],
    files: [
      "package.json",
      "index.js",
      "server.js",
      "worker.js",
      "routes.js",
      "database.js",
      "config.js",
      "dist/app.js.map"
    ],
    languages: { JavaScript: 1000 },
    metadata: {},
    permissions: {
      checks: "write",
      contents: "write",
      issues: "write",
      pull_requests: "write",
      vulnerability_alerts: "read"
    },
    security: { dependabot: false, secretScanning: false },
    treeEntries: [
      { path: "package.json", size: 200, type: "blob" },
      { path: "index.js", size: 6 * 1024 * 1024, type: "blob" },
      { path: "server.js", size: 200, type: "blob" },
      { path: "worker.js", size: 200, type: "blob" },
      { path: "routes.js", size: 200, type: "blob" },
      { path: "database.js", size: 200, type: "blob" },
      { path: "config.js", size: 200, type: "blob" },
      { path: "dist/app.js.map", size: 200, type: "blob" }
    ]
  });
  assert.equal(result.status, "review");
  assert.ok(result.score < 50);
  assert.deepEqual(
    new Set(result.findings.map((entry) => entry.category)),
    new Set([
      "architecture",
      "ci",
      "dependencies",
      "documentation",
      "performance",
      "security",
      "tests"
    ])
  );
  assert.ok(
    result.findings.some((entry) => entry.id === "dependency-legacy-package-abandoned")
  );
});

test("doctor keeps a complete repository healthy", () => {
  const result = inspectRepository({
    automationActive: true,
    branchProtection: { required_status_checks: {} },
    dependencyAssessments: [
      {
        available: true,
        packageName: "react",
        signals: []
      }
    ],
    languages: { JavaScript: 1000 },
    permissions: {
      checks: "write",
      contents: "write",
      issues: "write",
      pull_requests: "write",
      vulnerability_alerts: "read"
    },
    security: { dependabot: true, secretScanning: true },
    treeEntries: [
      { path: ".github/CODEOWNERS", type: "blob" },
      { path: ".github/dependabot.yml", type: "blob" },
      { path: ".github/workflows/codeql.yml", type: "blob" },
      { path: ".github/workflows/hawk-canary.yml", type: "blob" },
      { path: ".github/workflows/validate.yml", type: "blob" },
      { path: ".gitignore", type: "blob" },
      { path: "CONTRIBUTING.md", type: "blob" },
      { path: "LICENSE", type: "blob" },
      { path: "README.md", type: "blob" },
      { path: "SECURITY.md", type: "blob" },
      { path: "package-lock.json", type: "blob" },
      { path: "package.json", type: "blob" },
      { path: "src/index.js", type: "blob" },
      { path: "tests/index.test.js", type: "blob" },
      { path: "vitest.config.js", type: "blob" }
    ],
    workflows: [
      { name: "CodeQL" },
      { name: "HawkOps dependency canary" }
    ]
  });
  assert.equal(result.status, "healthy");
  assert.equal(result.score, 100);
  assert.deepEqual(result.findings, []);
});

test("doctor avoids lockfile and workspace false positives across ecosystems", () => {
  const result = inspectRepository({
    files: [
      "composer.json",
      "composer.lock",
      "package.json",
      "package-lock.json",
      "pom.xml",
      "requirements.txt"
    ],
    permissions: {}
  });
  assert.equal(
    result.findings.some((entry) =>
      entry.id.startsWith("missing-lockfile-")
    ),
    false
  );
  assert.equal(
    result.findings.some((entry) => entry.id === "workspace-boundary"),
    false
  );
});

test("doctor requires a lockfile for every detected lockable ecosystem", () => {
  const result = inspectRepository({
    files: ["composer.json", "package-lock.json", "package.json"],
    permissions: {}
  });
  assert.equal(
    result.findings.some((entry) => entry.id === "missing-lockfile-composer"),
    true
  );
  assert.equal(
    result.findings.some((entry) => entry.id === "missing-lockfile-npm"),
    false
  );
});
