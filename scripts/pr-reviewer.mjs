export const reviewerCommentMarker = "<!-- hawk-pr-reviewer:v1 -->";

const severityRank = {
  critical: 4,
  high: 3,
  medium: 2,
  low: 1,
  info: 0
};
const sourceExtensions =
  /\.(?:c|cc|cpp|cs|go|java|js|jsx|kt|kts|mjs|mts|php|py|rb|rs|swift|ts|tsx|vue)$/i;
const testPath =
  /(^|\/)(?:__tests__|spec|test|tests)(\/|$)|(?:^|[._-])(?:spec|test)\.[^/]+$/i;
const generatedPath =
  /(^|\/)(?:build|coverage|dist|node_modules|vendor)(\/|$)|\.(?:lock|min\.(?:css|js)|map)$/i;
const workflowPath = /^\.github\/workflows\/[^/]+\.ya?ml$/i;
const appPermissionPath =
  /(?:^|\/)(?:github-app|app-manifest|register-github-app)[^/]*\.(?:c?js|json|mjs|ya?ml)$/i;
const maximumFiles = 500;
const maximumPatchCharacters = 1_500_000;

function normalizePath(value = "") {
  return String(value)
    .replaceAll("\\", "/")
    .replace(/^\.?\//, "")
    .slice(0, 1_000);
}

function compact(value = "", limit = 500) {
  return String(value)
    .replace(/\u0000/g, "")
    .replace(/[\r\n]+/g, " ")
    .trim()
    .slice(0, limit);
}

function escapeMarkdown(value = "") {
  return compact(value, 1_000)
    .replace(/\\/g, "\\\\")
    .replace(/([\[\]_*<>|])/g, "\\$1");
}

function inlineCode(value = "") {
  return `\`${compact(value, 300).replaceAll("`", "'")}\``;
}

export function parseUnifiedPatch(file = {}) {
  const path = normalizePath(file.filename);
  const patch = String(file.patch || "");
  const additions = [];
  const removals = [];
  let oldLine = 0;
  let newLine = 0;
  let inHunk = false;
  for (const rawLine of patch.split(/\r?\n/)) {
    const hunk = rawLine.match(
      /^@@\s+-(\d+)(?:,\d+)?\s+\+(\d+)(?:,\d+)?\s+@@/
    );
    if (hunk) {
      oldLine = Number(hunk[1]);
      newLine = Number(hunk[2]);
      inHunk = true;
      continue;
    }
    if (!inHunk || rawLine.startsWith("\\ No newline")) {
      continue;
    }
    if (rawLine.startsWith("+") && !rawLine.startsWith("+++")) {
      additions.push({
        content: rawLine.slice(1),
        line: newLine,
        path
      });
      newLine += 1;
      continue;
    }
    if (rawLine.startsWith("-") && !rawLine.startsWith("---")) {
      removals.push({
        content: rawLine.slice(1),
        line: oldLine,
        path
      });
      oldLine += 1;
      continue;
    }
    oldLine += 1;
    newLine += 1;
  }
  return {
    additions,
    complete: Boolean(patch),
    path,
    removals
  };
}

function finding({
  blocked = false,
  category,
  confidence = "high",
  line = 1,
  message,
  path,
  ruleId,
  severity = "medium",
  title
}) {
  return {
    blocked,
    category,
    confidence,
    line: Math.max(1, Number(line) || 1),
    message: compact(message, 2_000),
    path: normalizePath(path),
    ruleId,
    severity,
    title: compact(title, 200)
  };
}

function credentialLiteral(line) {
  const patterns = [
    /-----BEGIN (?:RSA |EC |DSA |OPENSSH )?PRIVATE KEY-----/i,
    /\b(?:github_pat_|gh[pousr]_)[A-Za-z0-9_]{20,}\b/,
    /\bnpm_[A-Za-z0-9]{20,}\b/,
    /\bAKIA[0-9A-Z]{16}\b/,
    /\b(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?):\/\/[^:\s/]+:[^@\s/]+@/i
  ];
  if (patterns.some((pattern) => pattern.test(line))) {
    return true;
  }
  const assignment = line.match(
    /\b(?:api[_-]?key|auth[_-]?token|client[_-]?secret|password|private[_-]?key)\b\s*[:=]\s*["']([^"']{12,})["']/i
  );
  if (!assignment) {
    return false;
  }
  return !/^(?:change-?me|dummy|example|fake|placeholder|redacted|secret|test|x+)$/i.test(
    assignment[1].trim()
  );
}

function addedLineFindings(entry, filePath) {
  const line = entry.content;
  const values = [];
  const add = (value) =>
    values.push(
      finding({
        line: entry.line,
        path: filePath,
        ...value
      })
    );

  if (credentialLiteral(line)) {
    add({
      blocked: true,
      category: "secrets",
      message:
        "A credential-like value was added. Remove it from the commit and rotate it if it was real; HawkOps intentionally redacted the value.",
      ruleId: "secret-in-diff",
      severity: "critical",
      title: "Potential secret committed"
    });
  }
  if (/\beval\s*\(/.test(line)) {
    add({
      blocked: true,
      category: "unsafe-code",
      message:
        "Dynamic eval executes code with the application's privileges and can become code injection.",
      ruleId: "dynamic-eval",
      severity: "high",
      title: "Dynamic code execution"
    });
  }
  if (/\bnew\s+Function\s*\(/.test(line)) {
    add({
      blocked: true,
      category: "unsafe-code",
      message:
        "The Function constructor performs dynamic code execution. Replace it with explicit parsing or dispatch.",
      ruleId: "function-constructor",
      severity: "high",
      title: "Dynamic Function constructor"
    });
  }
  if (
    /\b(?:exec|execSync)\s*\(/.test(line) &&
    /(?:`[^`]*\$\{|["'][^"']*["']\s*\+|\+\s*[^"'`])/.test(line)
  ) {
    add({
      blocked: true,
      category: "vulnerabilities",
      message:
        "A shell command is assembled dynamically. Use an argument-array API such as spawn/execFile with shell disabled.",
      ruleId: "dynamic-shell-command",
      severity: "high",
      title: "Possible command injection"
    });
  }
  if (/\bshell\s*:\s*true\b/.test(line)) {
    add({
      blocked: true,
      category: "unsafe-code",
      message:
        "Shell execution was enabled. Prefer a fixed executable and argument array with shell disabled.",
      ruleId: "shell-enabled",
      severity: "high",
      title: "Shell execution enabled"
    });
  }
  if (
    /\brejectUnauthorized\s*:\s*false\b/.test(line) ||
    /\bNODE_TLS_REJECT_UNAUTHORIZED\b\s*[:=]\s*["']?0/.test(line)
  ) {
    add({
      blocked: true,
      category: "vulnerabilities",
      message:
        "TLS certificate verification was disabled, allowing machine-in-the-middle attacks.",
      ruleId: "tls-verification-disabled",
      severity: "high",
      title: "TLS verification disabled"
    });
  }
  if (
    /\.(?:query|execute)\s*\(\s*`[^`]*\$\{/i.test(line) ||
    /\.(?:query|execute)\s*\(\s*["'][^"']*["']\s*\+/i.test(line)
  ) {
    add({
      blocked: true,
      category: "vulnerabilities",
      message:
        "SQL appears to be constructed through interpolation. Use parameterized queries and bind values.",
      ruleId: "dynamic-sql",
      severity: "high",
      title: "Possible SQL injection"
    });
  }
  if (/\bdangerouslySetInnerHTML\b/.test(line)) {
    add({
      category: "vulnerabilities",
      confidence: "medium",
      message:
        "Raw HTML rendering was added. Confirm that the value is sanitized with a reviewed allowlist.",
      ruleId: "raw-html-rendering",
      severity: "medium",
      title: "Raw HTML rendering"
    });
  }
  if (
    /\bcreateHash\s*\(\s*["'](?:md5|sha1)["']\s*\)/i.test(line) ||
    /\b(?:MD5|SHA1)\s*\(/.test(line)
  ) {
    add({
      category: "vulnerabilities",
      message:
        "A weak hash algorithm was added. Use SHA-256 or stronger unless a documented non-security protocol requires it.",
      ruleId: "weak-hash",
      severity: "medium",
      title: "Weak cryptographic hash"
    });
  }
  if (
    /\bMath\.random\s*\(\s*\)/.test(line) &&
    /\b(?:auth|nonce|password|secret|session|token)\b/i.test(line)
  ) {
    add({
      blocked: true,
      category: "vulnerabilities",
      message:
        "Math.random is not cryptographically secure. Use a cryptographic random source for security-sensitive values.",
      ruleId: "insecure-randomness",
      severity: "high",
      title: "Insecure security token randomness"
    });
  }
  if (/\.\s*forEach\s*\(\s*async\b/.test(line)) {
    add({
      category: "bugs",
      message:
        "forEach does not await async callbacks. Use for...of or await Promise.all(array.map(...)).",
      ruleId: "async-foreach",
      severity: "medium",
      title: "Async callback is not awaited"
    });
  }
  if (/\bnew\s+Promise\s*\(\s*async\b/.test(line)) {
    add({
      category: "bugs",
      message:
        "An async Promise executor can hide thrown errors. Use an async function directly or a synchronous executor.",
      ruleId: "async-promise-executor",
      severity: "medium",
      title: "Async Promise executor"
    });
  }
  if (/\bcatch\s*(?:\([^)]*\))?\s*\{\s*\}/.test(line)) {
    add({
      category: "bugs",
      confidence: "medium",
      message:
        "An empty catch block suppresses failures. Handle, report, or explicitly justify the ignored error.",
      ruleId: "empty-catch",
      severity: "medium",
      title: "Error silently swallowed"
    });
  }
  if (
    workflowPath.test(filePath) &&
    /^\s*permissions\s*:\s*write-all\s*(?:#.*)?$/i.test(line)
  ) {
    add({
      blocked: true,
      category: "permissions",
      message:
        "The workflow grants write access to every available permission. Declare only the minimum permissions required by each job.",
      ruleId: "workflow-write-all",
      severity: "critical",
      title: "Workflow uses write-all permissions"
    });
  } else if (
    workflowPath.test(filePath) &&
    /^\s*(?:actions|checks|contents|id-token|issues|packages|pull-requests|security-events|statuses|workflows)\s*:\s*write\s*(?:#.*)?$/i.test(
      line
    )
  ) {
    add({
      category: "permissions",
      message:
        "A workflow write permission was added. Verify that the job needs it and scope it to the smallest possible job.",
      ruleId: "workflow-write-permission",
      severity: "medium",
      title: "New workflow write permission"
    });
  }
  if (
    workflowPath.test(filePath) &&
    /^\s*uses\s*:\s*[^./\s][^@\s]*@([^\s#]+)/i.test(line)
  ) {
    const reference = line.match(
      /^\s*uses\s*:\s*[^./\s][^@\s]*@([^\s#]+)/i
    )?.[1];
    if (reference && !/^[0-9a-f]{40}$/i.test(reference)) {
      add({
        category: "permissions",
        message:
          "Third-party GitHub Actions should be pinned to an immutable 40-character commit SHA.",
        ruleId: "unpinned-action",
        severity: "medium",
        title: "Mutable GitHub Action reference"
      });
    }
  }
  if (
    workflowPath.test(filePath) &&
    /^\s*persist-credentials\s*:\s*true\s*(?:#.*)?$/i.test(line)
  ) {
    add({
      category: "permissions",
      message:
        "Checkout credentials remain available to later steps. Disable credential persistence unless a reviewed push step requires it.",
      ruleId: "persisted-checkout-credentials",
      severity: "medium",
      title: "Persisted checkout credentials"
    });
  }
  if (
    appPermissionPath.test(filePath) &&
    /\b(?:actions|checks|contents|issues|packages|pull[_-]?requests|security[_-]?events|workflows)\b["']?\s*:\s*["']write["']/i.test(
      line
    )
  ) {
    add({
      category: "permissions",
      message:
        "A GitHub App write permission was added. Confirm the operation, token scope, repository boundary, and documented least-privilege rationale.",
      ruleId: "github-app-write-permission",
      severity: "medium",
      title: "New GitHub App write permission"
    });
  }
  if (
    /\.(?:sql|prisma)$/i.test(filePath) &&
    /\b(?:DROP\s+(?:COLUMN|DATABASE|SCHEMA|TABLE)|TRUNCATE\s+TABLE)\b/i.test(
      line
    )
  ) {
    add({
      blocked: true,
      category: "breaking-changes",
      message:
        "A destructive database operation was added. Require a reviewed migration, backup, and rollback plan.",
      ruleId: "destructive-database-migration",
      severity: "high",
      title: "Destructive database migration"
    });
  }
  return values;
}

function removalFindings(entry, filePath, fallbackLine) {
  const line = entry.content;
  const values = [];
  const publicSurface =
    /\bexport\s+(?:default\s+)?(?:async\s+)?(?:class|const|enum|function|interface|let|type|var)\b/;
  const phpSurface =
    /\bpublic\s+(?:(?:static|readonly|final|abstract)\s+)*(?:function|const)\b/i;
  const route =
    /\b(?:app|router|server)\s*\.\s*(?:delete|get|head|options|patch|post|put)\s*\(/;
  if (publicSurface.test(line) || phpSurface.test(line) || route.test(line)) {
    values.push(
      finding({
        category: "breaking-changes",
        confidence: "medium",
        line: fallbackLine,
        message:
          "A public API, route, or exported symbol was removed. Confirm compatibility, migration notes, and versioning.",
        path: filePath,
        ruleId: "removed-public-surface",
        severity: "medium",
        title: "Possible breaking API removal"
      })
    );
  }
  return values;
}

function crossFileFindings(parsedFiles) {
  const findings = [];
  for (const file of parsedFiles.filter((entry) =>
    workflowPath.test(entry.path)
  )) {
    const added = file.additions.map((entry) => entry.content).join("\n");
    if (
      /\bpull_request_target\s*:/.test(added) &&
      /github\.event\.pull_request\.(?:head|merge_commit_sha)|refs\/pull\//.test(
        added
      )
    ) {
      findings.push(
        finding({
          blocked: true,
          category: "permissions",
          line:
            file.additions.find((entry) =>
              /pull_request_target\s*:/.test(entry.content)
            )?.line || 1,
          message:
            "A privileged pull_request_target workflow references pull-request code. Never execute or check out untrusted PR content with base-repository secrets.",
          path: file.path,
          ruleId: "privileged-pr-code-checkout",
          severity: "critical",
          title: "Privileged workflow executes PR-controlled code"
        })
      );
    }
  }
  return findings;
}

function testCoverageFinding(parsedFiles) {
  const sourceFiles = parsedFiles.filter(
    (file) =>
      sourceExtensions.test(file.path) &&
      !testPath.test(file.path) &&
      !generatedPath.test(file.path) &&
      file.additions.length + file.removals.length > 0
  );
  const changedTests = parsedFiles.some(
    (file) =>
      testPath.test(file.path) &&
      file.additions.length + file.removals.length > 0
  );
  if (!sourceFiles.length || changedTests) {
    return [];
  }
  const first = sourceFiles[0];
  return [
    finding({
      category: "tests",
      confidence: "medium",
      line: first.additions[0]?.line || 1,
      message: `${sourceFiles.length} source file(s) changed without a corresponding test change. Add coverage or explain why existing tests are sufficient.`,
      path: first.path,
      ruleId: "source-change-without-tests",
      severity: "medium",
      title: "Tests may be missing"
    })
  ];
}

function deduplicateFindings(findings) {
  const seen = new Set();
  const perRuleAndFile = new Map();
  const values = [];
  for (const value of findings.sort(
    (left, right) =>
      severityRank[right.severity] - severityRank[left.severity]
  )) {
    const key = [
      value.ruleId,
      value.path,
      value.line,
      value.message
    ].join(":");
    const group = `${value.ruleId}:${value.path}`;
    const count = perRuleAndFile.get(group) || 0;
    if (seen.has(key) || count >= 3) {
      continue;
    }
    seen.add(key);
    perRuleAndFile.set(group, count + 1);
    values.push(value);
  }
  return values.slice(0, 200);
}

function categoryCounts(findings) {
  return Object.fromEntries(
    [
      "bugs",
      "vulnerabilities",
      "breaking-changes",
      "tests",
      "permissions",
      "secrets",
      "unsafe-code",
      "evidence"
    ].map((category) => [
      category,
      findings.filter((finding) => finding.category === category).length
    ])
  );
}

export function reviewPullRequest({ files = [], pull = {} }) {
  const selectedFiles = files.slice(0, maximumFiles);
  let patchCharacters = 0;
  const parsedFiles = [];
  let incomplete = files.length > maximumFiles;
  for (const file of selectedFiles) {
    const patch = String(file.patch || "");
    if (patchCharacters + patch.length > maximumPatchCharacters) {
      incomplete = true;
      continue;
    }
    patchCharacters += patch.length;
    const parsed = parseUnifiedPatch(file);
    if (!parsed.complete) {
      incomplete = true;
    }
    parsed.status = file.status;
    parsedFiles.push(parsed);
  }

  const findings = [];
  for (const file of parsedFiles) {
    for (const addition of file.additions) {
      findings.push(...addedLineFindings(addition, file.path));
    }
    const fallbackLine = file.additions[0]?.line || 1;
    for (const removal of file.removals) {
      findings.push(
        ...removalFindings(removal, file.path, fallbackLine)
      );
    }
    if (
      file.status === "removed" &&
      sourceExtensions.test(file.path) &&
      !testPath.test(file.path)
    ) {
      findings.push(
        finding({
          category: "breaking-changes",
          confidence: "medium",
          line: 1,
          message:
            "A source file was deleted. Confirm that no public API, route, job, or runtime entry point depends on it.",
          path: file.path,
          ruleId: "source-file-removed",
          severity: "medium",
          title: "Source file removed"
        })
      );
    }
  }
  findings.push(...crossFileFindings(parsedFiles));
  findings.push(...testCoverageFinding(parsedFiles));
  if (incomplete) {
    findings.push(
      finding({
        category: "evidence",
        confidence: "high",
        line: parsedFiles[0]?.additions[0]?.line || 1,
        message:
          "GitHub did not provide a complete bounded textual diff. Manual review is required for omitted, binary, or oversized changes.",
        path: parsedFiles[0]?.path || files[0]?.filename || "README.md",
        ruleId: "incomplete-diff",
        severity: "medium",
        title: "Review evidence is incomplete"
      })
    );
  }

  const uniqueFindings = deduplicateFindings(findings);
  const highestSeverity = uniqueFindings.reduce(
    (highest, value) =>
      Math.max(highest, severityRank[value.severity] || 0),
    0
  );
  const blocked = uniqueFindings.some(
    (value) =>
      value.blocked &&
      value.confidence === "high" &&
      ["critical", "high"].includes(value.severity)
  );
  const requiresReview = uniqueFindings.some(
    (value) => severityRank[value.severity] >= severityRank.medium
  );
  const verdict = blocked ? "Blocked" : requiresReview ? "Review" : "Safe";
  const riskScore = blocked
    ? 100
    : highestSeverity >= severityRank.high
      ? 80
      : highestSeverity >= severityRank.medium
        ? 55
        : highestSeverity >= severityRank.low
          ? 20
          : 0;

  return {
    categories: categoryCounts(uniqueFindings),
    filesReviewed: parsedFiles.length,
    findings: uniqueFindings,
    incomplete,
    pullNumber: Number(pull.number) || null,
    riskScore,
    verdict
  };
}

export function buildReviewerCheck(review, files = []) {
  const annotationPaths = new Set(
    files
      .filter((file) => file.status !== "removed" && file.patch)
      .map((file) => normalizePath(file.filename))
      .filter(Boolean)
  );
  const annotations = review.findings
    .filter((value) => annotationPaths.has(value.path))
    .slice(0, 50)
    .map((value) => ({
      annotation_level:
        value.severity === "critical" || value.severity === "high"
          ? "failure"
          : value.severity === "medium"
            ? "warning"
            : "notice",
      end_line: value.line,
      message: compact(
        `${value.message} Confidence: ${value.confidence}. Rule: ${value.ruleId}.`,
        64_000
      ),
      path: value.path,
      start_line: value.line,
      title: value.title.slice(0, 255)
    }));
  return {
    conclusion:
      review.verdict === "Blocked"
        ? "failure"
        : review.verdict === "Review"
          ? "neutral"
          : "success",
    name: "HawkOps PR Reviewer",
    output: {
      annotations,
      summary: [
        `Verdict: ${review.verdict}`,
        `Risk: ${review.riskScore}/100`,
        `Files reviewed: ${review.filesReviewed}`,
        `Findings: ${review.findings.length}`,
        `Possible bugs: ${review.categories.bugs}`,
        `Vulnerabilities: ${review.categories.vulnerabilities}`,
        `Breaking changes: ${review.categories["breaking-changes"]}`,
        `Missing tests: ${review.categories.tests}`,
        `Permissions: ${review.categories.permissions}`,
        `Secrets: ${review.categories.secrets}`,
        `Unsafe code: ${review.categories["unsafe-code"]}`
      ].join("\n"),
      title: `${review.verdict}: code review risk ${review.riskScore}/100`
    },
    status: "completed"
  };
}

export function renderReviewerComment({
  auditMarker = "",
  pull = {},
  review
}) {
  const rows = review.findings.slice(0, 25).map(
    (value) =>
      `| ${escapeMarkdown(value.severity)} | ${escapeMarkdown(value.category)} | ${inlineCode(`${value.path}:${value.line}`)} | **${escapeMarkdown(value.title)}.** ${escapeMarkdown(value.message)} |`
  );
  return [
    reviewerCommentMarker,
    `## HawkOps PR Reviewer: ${review.verdict}`,
    "",
    `HawkOps reviewed PR #${Number(pull.number) || 0} using its bounded GitHub diff. Secret values are never reproduced in this report.`,
    "",
    "| Signal | Count |",
    "| --- | ---: |",
    `| Possible bugs | ${review.categories.bugs} |`,
    `| Vulnerabilities | ${review.categories.vulnerabilities} |`,
    `| Breaking changes | ${review.categories["breaking-changes"]} |`,
    `| Missing tests | ${review.categories.tests} |`,
    `| Excessive permissions | ${review.categories.permissions} |`,
    `| Secrets | ${review.categories.secrets} |`,
    `| Unsafe code | ${review.categories["unsafe-code"]} |`,
    "",
    `**Risk:** ${review.riskScore}/100`,
    "",
    ...(rows.length
      ? [
          "| Severity | Category | Location | Finding |",
          "| --- | --- | --- | --- |",
          ...rows
        ]
      : ["No actionable deterministic finding was detected."]),
    "",
    review.incomplete
      ? "**Evidence warning:** part of the diff was omitted, binary, or above HawkOps's review budget."
      : `Reviewed ${review.filesReviewed} changed file(s) with complete bounded patch evidence.`,
    "",
    "_Hawk reports high-confidence static evidence. Repository tests, static security analysis, secret scanning, and human review remain authoritative._",
    ...(auditMarker ? ["", auditMarker] : [])
  ]
    .join("\n");
}
