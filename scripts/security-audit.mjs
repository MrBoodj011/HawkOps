import fs from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

const expectedPermissions = {
  actions: "write",
  administration: "read",
  checks: "write",
  contents: "write",
  deployments: "read",
  issues: "write",
  members: "read",
  metadata: "read",
  pull_requests: "write",
  statuses: "write",
  vulnerability_alerts: "read",
  workflows: "write"
};

const secretFilePattern =
  /(^|\/)(?:\.env(?:\.|$)|.*\.(?:key|p12|pfx|pem)|id_(?:rsa|ecdsa|ed25519))$/i;

async function walk(directory, root = directory) {
  const values = [];
  for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
    const absolute = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      if (![".git", "node_modules", "reports"].includes(entry.name)) {
        values.push(...(await walk(absolute, root)));
      }
    } else if (entry.isFile()) {
      values.push(path.relative(root, absolute).replaceAll("\\", "/"));
    }
  }
  return values;
}

function finding(id, severity, file, evidence, recommendation) {
  return { evidence, file, id, recommendation, severity };
}

function inspectWorkflow(relativePath, source) {
  const findings = [];
  if (/^\s*pull_request_target\s*:/m.test(source)) {
    findings.push(
      finding(
        "pull-request-target",
        "critical",
        relativePath,
        "The workflow executes in pull_request_target context",
        "Use pull_request with read-only permissions and never execute untrusted fork code"
      )
    );
  }
  if (/^\s*permissions\s*:\s*write-all\s*$/m.test(source)) {
    findings.push(
      finding(
        "write-all",
        "critical",
        relativePath,
        "The workflow grants write-all permissions",
        "Declare only the exact job-level permissions required"
      )
    );
  }
  for (const match of source.matchAll(/uses:\s*([^\s#]+)@([^\s#]+)/g)) {
    if (!/^[0-9a-f]{40}$/i.test(match[2])) {
      findings.push(
        finding(
          "unpinned-action",
          "high",
          relativePath,
          `${match[1]} uses mutable ref ${match[2]}`,
          "Pin every GitHub Action to an immutable 40-character commit SHA"
        )
      );
    }
  }
  const runBlocks = source
    .split(/\r?\n/)
    .filter((line) => /^\s*run\s*:/.test(line) || /^\s{8,}\S/.test(line))
    .join("\n");
  if (
    /\$\{\{\s*github\.event\.(?:comment\.body|issue\.title|pull_request\.title|head_commit\.message)/i.test(
      runBlocks
    )
  ) {
    findings.push(
      finding(
        "untrusted-expression-in-shell",
        "high",
        relativePath,
        "Untrusted GitHub event text is interpolated into a shell run block",
        "Pass event data through a bounded environment variable or a JSON file and validate it in code"
      )
    );
  }
  return findings;
}

function inspectPermissionContract(source) {
  const findings = [];
  for (const [permission, level] of Object.entries(expectedPermissions)) {
    const pattern = new RegExp(
      `\\b${permission.replaceAll("_", "\\s*_?\\s*")}\\s*:\\s*["']?${level}["']?`
    );
    if (!pattern.test(source)) {
      findings.push(
        finding(
          "permission-contract-drift",
          "high",
          "scripts/register-github-app.mjs",
          `GitHub App manifest does not declare ${permission}: ${level}`,
          "Review and synchronize the manifest, installation audit, and permission documentation"
        )
      );
    }
  }
  return findings;
}

export async function auditSecurityPosture({ root }) {
  const resolvedRoot = path.resolve(root);
  const files = await walk(resolvedRoot);
  const findings = [];
  for (const file of files) {
    if (secretFilePattern.test(file)) {
      findings.push(
        finding(
          "credential-file",
          "critical",
          file,
          "A private credential-shaped file is present in the repository",
          "Remove the file from history, revoke the credential, and use GitHub Actions secrets"
        )
      );
    }
  }
  const workflowFiles = files.filter((file) =>
    /^\.github\/workflows\/[^/]+\.ya?ml$/i.test(file)
  );
  for (const file of workflowFiles) {
    findings.push(
      ...inspectWorkflow(
        file,
        await fs.readFile(path.join(resolvedRoot, file), "utf8")
      )
    );
  }
  const registrationPath = path.join(
    resolvedRoot,
    "scripts",
    "register-github-app.mjs"
  );
  findings.push(
    ...inspectPermissionContract(await fs.readFile(registrationPath, "utf8"))
  );
  const settings = JSON.parse(
    await fs.readFile(
      path.join(resolvedRoot, ".github", "repository-settings.json"),
      "utf8"
    )
  );
  if (
    settings.actions?.allowedActions !== "selected" ||
    settings.actions?.shaPinningRequired !== true
  ) {
    findings.push(
      finding(
        "actions-policy",
        "high",
        ".github/repository-settings.json",
        "GitHub Actions publishers are not restricted with mandatory SHA pinning",
        "Allow only reviewed publishers and enforce immutable Action SHAs"
      )
    );
  }
  const severityOrder = { critical: 4, high: 3, moderate: 2, low: 1 };
  findings.sort(
    (left, right) =>
      severityOrder[right.severity] - severityOrder[left.severity] ||
      left.file.localeCompare(right.file)
  );
  return {
    filesScanned: files.length,
    findings,
    generatedAt: new Date().toISOString(),
    passed: !findings.some((entry) =>
      ["critical", "high"].includes(entry.severity)
    ),
    summary: {
      critical: findings.filter((entry) => entry.severity === "critical").length,
      high: findings.filter((entry) => entry.severity === "high").length,
      low: findings.filter((entry) => entry.severity === "low").length,
      moderate: findings.filter((entry) => entry.severity === "moderate").length
    },
    workflowsScanned: workflowFiles.length
  };
}

export function securityAuditMarkdown(report) {
  const rows = report.findings.length
    ? report.findings.map(
        (entry) =>
          `| ${entry.severity} | ${entry.id} | \`${entry.file}\` | ${entry.evidence.replaceAll("|", "\\|")} |`
      )
    : ["| - | - | - | No findings |"];
  return [
    "# HawkOps automated security audit",
    "",
    `Result: **${report.passed ? "passed" : "failed"}**`,
    `Files scanned: **${report.filesScanned}**`,
    `Workflows scanned: **${report.workflowsScanned}**`,
    "",
    "| Severity | Control | File | Evidence |",
    "| --- | --- | --- | --- |",
    ...rows,
    "",
    "> This automated audit supports, but does not replace, an independent penetration test.",
    ""
  ].join("\n");
}

export async function main() {
  const root = path.resolve(process.cwd());
  const report = await auditSecurityPosture({ root });
  const directory = path.join(root, "reports", "security-audit");
  await fs.mkdir(directory, { recursive: true });
  await fs.writeFile(
    path.join(directory, "audit.json"),
    `${JSON.stringify(report, null, 2)}\n`
  );
  const markdown = securityAuditMarkdown(report);
  await fs.writeFile(path.join(directory, "audit.md"), markdown);
  if (process.env.GITHUB_STEP_SUMMARY) {
    await fs.appendFile(process.env.GITHUB_STEP_SUMMARY, markdown);
  }
  console.log(
    `Security audit scanned ${report.filesScanned} files and found ${report.summary.critical} critical / ${report.summary.high} high findings.`
  );
  if (!report.passed) {
    process.exitCode = 2;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}

export const securityPermissionContract = Object.freeze({
  ...expectedPermissions
});
