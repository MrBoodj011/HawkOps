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
  assert.match(comment, /Hawk PR Check: Blocked/);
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
