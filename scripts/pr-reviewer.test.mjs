import assert from "node:assert/strict";
import test from "node:test";

import {
  buildReviewerCheck,
  parseUnifiedPatch,
  renderReviewerComment,
  reviewPullRequest
} from "./pr-reviewer.mjs";

function changedFile(filename, patch, status = "modified") {
  return { filename, patch, status };
}

test("patch parser preserves exact added and removed line locations", () => {
  const parsed = parseUnifiedPatch(
    changedFile(
      "src/app.ts",
      [
        "@@ -4,3 +4,4 @@",
        " const stable = true;",
        "-export function legacy() {}",
        "+export function current() {}",
        "+const next = true;"
      ].join("\n")
    )
  );
  assert.deepEqual(
    parsed.additions.map(({ content, line }) => ({ content, line })),
    [
      { content: "export function current() {}", line: 5 },
      { content: "const next = true;", line: 6 }
    ]
  );
  assert.deepEqual(
    parsed.removals.map(({ content, line }) => ({ content, line })),
    [{ content: "export function legacy() {}", line: 5 }]
  );
});

test("reviewer blocks redacted secrets and unsafe execution", () => {
  const review = reviewPullRequest({
    files: [
      changedFile(
        "src/config.ts",
        [
          "@@ -1 +1,3 @@",
          "+const apiKey = \"ghp_123456789012345678901234567890\";",
          "+spawn(command, args, { shell: true });",
          "+const result = eval(userInput);"
        ].join("\n")
      )
    ],
    pull: { number: 4 }
  });
  assert.equal(review.verdict, "Blocked");
  assert.equal(review.categories.secrets, 1);
  assert.equal(review.categories["unsafe-code"], 2);
  const comment = renderReviewerComment({
    pull: { number: 4 },
    review
  });
  assert.doesNotMatch(comment, /ghp_123456789/);
  assert.match(comment, /Potential secret committed/);
  const check = buildReviewerCheck(review, [
    changedFile(
      "src/config.ts",
      "@@ -1 +1 @@\n+const result = eval(userInput);"
    )
  ]);
  assert.equal(check.conclusion, "failure");
  assert.equal(check.output.annotations[0].path, "src/config.ts");
});

test("reviewer reports possible bugs, breaking changes, and missing tests", () => {
  const review = reviewPullRequest({
    files: [
      changedFile(
        "src/service.ts",
        [
          "@@ -1,2 +1,2 @@",
          "-export function legacyApi() {}",
          "+items.forEach(async (item) => save(item));"
        ].join("\n")
      )
    ],
    pull: { number: 8 }
  });
  assert.equal(review.verdict, "Review");
  assert.equal(review.categories.bugs, 1);
  assert.equal(review.categories["breaking-changes"], 1);
  assert.equal(review.categories.tests, 1);
  assert.equal(buildReviewerCheck(review, []).conclusion, "neutral");
});

test("reviewer accepts source changes with matching tests", () => {
  const review = reviewPullRequest({
    files: [
      changedFile("src/math.ts", "@@ -1 +1 @@\n+export const sum = (a, b) => a + b;"),
      changedFile(
        "tests/math.test.ts",
        "@@ -1 +1 @@\n+test(\"sum\", () => expect(sum(1, 2)).toBe(3));"
      )
    ]
  });
  assert.equal(review.categories.tests, 0);
  assert.equal(review.verdict, "Safe");
});

test("reviewer blocks privileged workflow code checkout and write-all", () => {
  const review = reviewPullRequest({
    files: [
      changedFile(
        ".github/workflows/review.yml",
        [
          "@@ -1 +1,5 @@",
          "+on:",
          "+  pull_request_target:",
          "+permissions: write-all",
          "+ref: ${{ github.event.pull_request.head.sha }}",
          "+uses: third-party/action@main"
        ].join("\n")
      )
    ]
  });
  assert.equal(review.verdict, "Blocked");
  assert.equal(
    review.findings.some(
      (finding) => finding.ruleId === "privileged-pr-code-checkout"
    ),
    true
  );
  assert.equal(
    review.findings.some(
      (finding) => finding.ruleId === "workflow-write-all"
    ),
    true
  );
  assert.equal(
    review.findings.some((finding) => finding.ruleId === "unpinned-action"),
    true
  );
});

test("reviewer reports newly added GitHub App write permissions", () => {
  const review = reviewPullRequest({
    files: [
      changedFile(
        "scripts/register-github-app.mjs",
        "@@ -10 +10,2 @@\n const permissions = {\n+  contents: \"write\","
      ),
      changedFile(
        "scripts/register-github-app.test.mjs",
        "@@ -1 +1 @@\n+test(\"permission\", () => assert.ok(true));"
      )
    ]
  });
  assert.equal(
    review.findings.some(
      (finding) => finding.ruleId === "github-app-write-permission"
    ),
    true
  );
  assert.equal(review.verdict, "Review");
});

test("reviewer refuses to claim safety for omitted patches", () => {
  const review = reviewPullRequest({
    files: [
      {
        filename: "src/binary.wasm",
        patch: null,
        status: "modified"
      }
    ]
  });
  assert.equal(review.incomplete, true);
  assert.equal(review.verdict, "Review");
  assert.equal(review.findings[0].ruleId, "incomplete-diff");
});

test("reviewer omits invalid annotations for deleted files", () => {
  const files = [
    changedFile(
      "src/legacy.ts",
      "@@ -1 +0,0 @@\n-export function legacy() {}",
      "removed"
    )
  ];
  const check = buildReviewerCheck(reviewPullRequest({ files }), files);
  assert.equal(check.output.annotations.length, 0);
});
