import assert from "node:assert/strict";
import test from "node:test";

import {
  assessPullRequest,
  buildCheckRun,
  escapeMarkdownText,
  renderPullRequestComment
} from "./pr-intelligence.mjs";

const sbom = {
  documentDescribes: ["SPDXRef-Root"],
  packages: [
    {
      licenseConcluded: "MIT",
      name: "app",
      SPDXID: "SPDXRef-Root"
    },
    {
      licenseConcluded: "MIT",
      name: "react",
      SPDXID: "SPDXRef-React"
    }
  ],
  relationships: [
    {
      relatedSpdxElement: "SPDXRef-React",
      relationshipType: "DEPENDS_ON",
      spdxElementId: "SPDXRef-Root"
    }
  ]
};

test("PR intelligence marks a patch with compliant evidence safe", () => {
  const analysis = assessPullRequest({
    files: [{ filename: "package-lock.json" }],
    pull: {
      body: "Patch update",
      labels: [{ name: "risk-score:20" }],
      title: "chore(deps): update dependency react to v19.1.1"
    },
    sbom
  });
  assert.equal(analysis.verdict, "Safe");
  assert.equal(analysis.riskScore, 20);
  assert.deepEqual(analysis.packages, ["react"]);
  assert.equal(buildCheckRun(analysis).conclusion, "success");
});

test("PR intelligence blocks denied licenses and renders a professional report", () => {
  const analysis = assessPullRequest({
    files: ["composer.lock"],
    licensePolicy: { denied: ["AGPL-3.0-only"], unknown: "warn" },
    pull: {
      body: "Major update with breaking changes.",
      labels: [],
      number: 9,
      title: "chore(deps): update dependency vendor/package to v3"
    },
    sbom: {
      packages: [
        {
          licenseConcluded: "AGPL-3.0-only",
          name: "vendor/package",
          SPDXID: "SPDXRef-Package"
        }
      ]
    }
  });
  assert.equal(analysis.verdict, "Blocked");
  assert.equal(analysis.riskScore, 100);
  assert.equal(buildCheckRun(analysis).conclusion, "failure");
  const comment = renderPullRequestComment({
    analysis,
    pull: {
      html_url: "https://github.com/example/repo/pull/9",
      number: 9,
      title: "Update package"
    }
  });
  assert.match(comment, /HawkOps PR Check: Blocked/);
  assert.match(comment, /Rollback plan/);
  assert.match(comment, /AGPL-3\.0-only/i);
});

test("PR intelligence escapes untrusted pull request Markdown", () => {
  assert.equal(
    escapeMarkdownText("Update [safe](https://evil.example)\nnext"),
    "Update \\[safe\\](https://evil.example) next"
  );
  const analysis = assessPullRequest({
    files: [{ filename: "package-lock.json" }],
    pull: {
      labels: [{ name: "risk-score:20" }],
      title: "chore(deps): update dependency react to v19.1.1"
    },
    sbom
  });
  const comment = renderPullRequestComment({
    analysis,
    pull: {
      html_url: "javascript:alert(1)",
      number: 7,
      title: "Update [package](https://evil.example)"
    }
  });
  assert.match(comment, /\[package\\\]\(https:\/\/evil\.example\)/);
  assert.match(comment, /\]\(#\) using pull request metadata/);
  assert.doesNotMatch(comment, /\]\(javascript:/);
});

test("PR intelligence enforces risk, reachability, Scorecard, and package policy", () => {
  const analysis = assessPullRequest({
    alerts: [
      {
        dependency: { package: { name: "react" } },
        security_advisory: {
          identifiers: [{ type: "CVE", value: "CVE-2026-12345" }],
          severity: "high"
        }
      }
    ],
    files: [{ filename: "package-lock.json" }],
    pull: {
      labels: [{ name: "risk-score:20" }],
      title: "chore(deps): update dependency react to v20"
    },
    sbom,
    scorecard: { score: 4 },
    securityPolicy: {
      deniedPackages: ["react"],
      maximumRiskScore: 60,
      reachabilityRequired: true,
      scorecardMinimum: 7
    }
  });
  assert.equal(analysis.verdict, "Blocked");
  assert.deepEqual(analysis.policy.blockedPackages, ["react"]);
  assert.equal(analysis.policy.reachabilityMissing, true);
  assert.equal(analysis.policy.scorecardBlocked, true);
});

test("pull request evidence changes require an explicit review decision", () => {
  const analysis = assessPullRequest({
    files: [
      {
        filename: ".github/hawk-reachability.json",
        patch: "@@ -1 +1 @@"
      }
    ],
    pull: {
      body: "patch",
      labels: ["dependencies"],
      title: "chore(deps): update dependency example to v1.0.1"
    },
    sbom: {
      packages: []
    }
  });
  assert.equal(analysis.verdict, "Review required");
  assert.equal(analysis.riskScore, 70);
  assert.deepEqual(analysis.evidenceChanges, [
    ".github/hawk-reachability.json"
  ]);
  assert.match(
    analysis.findings.at(-1).message,
    /requires protected-workflow or maintainer review/
  );
});

test("PR intelligence uses repository memory without overriding safety gates", () => {
  const analysis = assessPullRequest({
    files: [{ filename: "package-lock.json" }],
    pull: {
      body: "Patch update",
      labels: [{ name: "risk-score:20" }],
      title: "chore(deps): update dependency react to v19.1.1"
    },
    projectMemory: {
      confidence: "high",
      conventions: ["ESLint rules"],
      mergedPullsAnalyzed: 18,
      reviewers: [{ approvals: 4, login: "maintainer" }],
      testCommands: ["npm run check"]
    },
    sbom
  });
  assert.equal(analysis.verdict, "Safe");
  assert.equal(
    analysis.tests.tests.some((entry) => entry.test === "npm run check"),
    true
  );
  const comment = renderPullRequestComment({
    analysis,
    pull: {
      html_url: "https://github.com/example/repo/pull/10",
      number: 10,
      title: "Update package"
    }
  });
  assert.match(comment, /Project memory/);
  assert.match(comment, /@maintainer/);
  assert.match(comment, /Clear decision.*Safe/);
});
