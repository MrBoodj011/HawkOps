import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const root = path.resolve(import.meta.dirname, "..");
const require = createRequire(import.meta.url);
const failures = [];

function requireFile(relativePath) {
  if (!fs.existsSync(path.join(root, relativePath))) {
    failures.push(`${relativePath}: missing required file`);
  }
}

function requireText(relativePath, text, message) {
  const value = fs.readFileSync(path.join(root, relativePath), "utf8");
  if (!value.includes(text)) {
    failures.push(`${relativePath}: ${message}`);
  }
}

function forbidText(relativePath, text, message) {
  const value = fs.readFileSync(path.join(root, relativePath), "utf8");
  if (value.includes(text)) {
    failures.push(`${relativePath}: ${message}`);
  }
}

function requirePinnedAction(relativePath, action, message) {
  const value = fs.readFileSync(path.join(root, relativePath), "utf8");
  const escapedAction = action.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const matches = [
    ...value.matchAll(new RegExp(`uses:\\s*${escapedAction}@([^\\s#]+)`, "g"))
  ];
  if (
    matches.length === 0 ||
    matches.some((match) => !/^[0-9a-f]{40}$/i.test(match[1]))
  ) {
    failures.push(`${relativePath}: ${message}`);
  }
  return matches.map((match) => match[1]);
}

for (const file of [
  ".gitattributes",
  ".npmignore",
  "action.yml",
  ".github/workflows/renovate.yml",
  ".github/workflows/benchmark.yml",
  ".github/workflows/onboard.yml",
  ".github/workflows/health.yml",
  ".github/workflows/chatops.yml",
  ".github/workflows/oss-security.yml",
  ".github/workflows/cross-repo.yml",
  ".github/workflows/e2e-apply.yml",
  ".github/workflows/failure-alerts.yml",
  ".github/workflows/github-events.yml",
  ".github/workflows/impact.yml",
  ".github/workflows/incident.yml",
  ".github/workflows/zero-day.yml",
  ".github/workflows/validate.yml",
  ".github/workflows/installation-audit.yml",
  ".github/workflows/merge-queue.yml",
  ".github/workflows/migrate-dashboards.yml",
  ".github/workflows/npm-publish.yml",
  ".github/workflows/p0-pilot.yml",
  ".github/workflows/provenance.yml",
  ".github/workflows/post-merge-guardian.yml",
  ".github/workflows/production-readiness.yml",
  ".github/workflows/release.yml",
  ".github/workflows/remediate.yml",
  ".github/workflows/rollback.yml",
  ".github/workflows/runner-doctor.yml",
  ".github/workflows/scorecard.yml",
  ".github/workflows/secret-scan.yml",
  ".github/workflows/security-audit.yml",
  ".github/workflows/weekly-digest.yml",
  ".github/ISSUE_TEMPLATE/bug_report.yml",
  ".github/ISSUE_TEMPLATE/config.yml",
  ".github/ISSUE_TEMPLATE/feature_request.yml",
  ".github/ISSUE_TEMPLATE/security_configuration.yml",
  ".github/repository-settings.json",
  ".release-please-manifest.json",
  "assets/hawk.png",
  "CHANGELOG.md",
  "config.js",
  "default.json",
  "docs/MIGRATION.md",
  "docs/MIGRATION_ENGINE.md",
  "docs/BENCHMARK.md",
  "docs/CROSS_REPOSITORY_COORDINATION.md",
  "docs/DISTRIBUTION.md",
  "docs/FREE_CI.md",
  "docs/EPHEMERAL_RUNNER.md",
  "docs/GITHUB_APP_PERMISSIONS.md",
  "docs/GOVERNANCE.md",
  "docs/INTELLIGENCE.md",
  "docs/MULTI_ORGANIZATION_TEST.md",
  "docs/OPERATIONS.md",
  "docs/PRODUCTION_PILOT.md",
  "docs/PLUGIN_SDK.md",
  "docs/POLICY.md",
  "docs/PROJECT_MEMORY.md",
  "docs/REPOSITORY_DOCTOR.md",
  "docs/ROADMAP.md",
  "docs/SECURITY_REVIEW.md",
  "docs/SETUP.md",
  "docs/THREAT_MODEL.md",
  "benchmarks/corpus/v1/cases.json",
  "benchmarks/corpus/v1/engineering-baseline.json",
  "governance/organizations.json",
  "LICENSE",
  "README.md",
  "SECURITY.md",
  "scripts/register-github-app.mjs",
  "scripts/action-entry.mjs",
  "scripts/alert.mjs",
  "scripts/alert.test.mjs",
  "scripts/advanced-intelligence.mjs",
  "scripts/advanced-intelligence.test.mjs",
  "scripts/audit-installations.mjs",
  "scripts/audit-installations.test.mjs",
  "scripts/audit-trail.mjs",
  "scripts/audit-trail.test.mjs",
  "scripts/chatops.mjs",
  "scripts/chatops.test.mjs",
  "scripts/benchmark-report.mjs",
  "scripts/benchmark-report.test.mjs",
  "scripts/cross-repo-coordinator.mjs",
  "scripts/cross-repo-coordinator.test.mjs",
  "scripts/dependency-intelligence.mjs",
  "scripts/dependency-intelligence.test.mjs",
  "scripts/dependency-graph.mjs",
  "scripts/dependency-graph.test.mjs",
  "scripts/e2e-apply.mjs",
  "scripts/e2e-apply.test.mjs",
  "scripts/github-events.mjs",
  "scripts/github-events.test.mjs",
  "scripts/hawk-cli.mjs",
  "scripts/hawk-cli.test.mjs",
  "scripts/impact-report.mjs",
  "scripts/impact-report.test.mjs",
  "scripts/incident-response.mjs",
  "scripts/incident-response.test.mjs",
  "scripts/zero-day-response.mjs",
  "scripts/zero-day-response.test.mjs",
  "scripts/migrate-dashboards.mjs",
  "scripts/migrate-dashboards.test.mjs",
  "scripts/multi-organization.test.mjs",
  "scripts/organization-governance.mjs",
  "scripts/organization-governance.test.mjs",
  "scripts/merge-queue.mjs",
  "scripts/merge-queue.test.mjs",
  "scripts/onboard.mjs",
  "scripts/onboard.test.mjs",
  "scripts/platform-controls.mjs",
  "scripts/platform-controls.test.mjs",
  "scripts/plugin-sdk.test.mjs",
  "scripts/performance-metrics.mjs",
  "scripts/performance-metrics.test.mjs",
  "scripts/decision-engine.mjs",
  "scripts/decision-engine.test.mjs",
  "scripts/post-merge-guardian.mjs",
  "scripts/post-merge-guardian.test.mjs",
  "scripts/production-pilot.mjs",
  "scripts/production-pilot.test.mjs",
  "scripts/poll-github.mjs",
  "scripts/poll-github.test.mjs",
  "scripts/policy-profiles.mjs",
  "scripts/policy-profiles.test.mjs",
  "scripts/pull-operations.mjs",
  "scripts/pull-operations.test.mjs",
  "scripts/pr-intelligence.mjs",
  "scripts/pr-intelligence.test.mjs",
  "scripts/project-memory.mjs",
  "scripts/project-memory.test.mjs",
  "scripts/pr-reviewer.mjs",
  "scripts/pr-reviewer.test.mjs",
  "scripts/provenance.mjs",
  "scripts/provenance.test.mjs",
  "scripts/reliability.mjs",
  "scripts/reliability.test.mjs",
  "scripts/remediation-plan.mjs",
  "scripts/remediation-plan.test.mjs",
  "scripts/remediation-executor.mjs",
  "scripts/remediation-executor.test.mjs",
  "scripts/failure-repair.mjs",
  "scripts/failure-repair.test.mjs",
  "scripts/fault-injection.mjs",
  "scripts/fault-injection.test.mjs",
  "scripts/language-reachability.mjs",
  "scripts/language-reachability.test.mjs",
  "scripts/operational-slo.mjs",
  "scripts/operational-slo.test.mjs",
  "scripts/migration-engine.mjs",
  "scripts/migration-engine.test.mjs",
  "scripts/remediation-publish.mjs",
  "scripts/remediation-publish.test.mjs",
  "scripts/remediation-repair.mjs",
  "scripts/remediation-repair.test.mjs",
  "scripts/release-readiness.mjs",
  "scripts/release-readiness.test.mjs",
  "scripts/report.mjs",
  "scripts/report.test.mjs",
  "scripts/repository-settings.mjs",
  "scripts/repository-settings.test.mjs",
  "scripts/repository-inspection.mjs",
  "scripts/repository-inspection.test.mjs",
  "scripts/runtime-policy.mjs",
  "scripts/runtime-policy-schema.cjs",
  "scripts/runtime-policy-schema.test.mjs",
  "scripts/runtime-policy.test.mjs",
  "scripts/security-audit.mjs",
  "scripts/security-audit.test.mjs",
  "scripts/adversarial-audit.test.mjs",
  "scripts/security-fuzz.test.mjs",
  "scripts/sign-report.mjs",
  "scripts/sign-report.test.mjs",
  "scripts/supply-chain.mjs",
  "scripts/supply-chain.test.mjs",
  "scripts/verify-report.mjs",
  "scripts/verify-report.test.mjs",
  "scripts/verify-audit.mjs",
  "scripts/verify-audit.test.mjs",
  "scripts/verify-npm-cli.mjs",
  "scripts/verify-npm-cli.test.mjs",
  "sdk/index.mjs",
  "sdk/worker.mjs",
  "examples/plugins/example-analyzer.mjs",
  "governance/organizations.json",
  "policy-profiles.json",
  "security/hawk-report-signing-public-key.pub",
  "scripts/ephemeral-runner.sh",
  "deploy/systemd/hawkops-jit-runner.service",
  "release-please-config.json"
]) {
  requireFile(file);
}

for (const entry of fs.readdirSync(path.join(root, ".github/workflows"))) {
  if (!/\.ya?ml$/i.test(entry)) {
    continue;
  }
  const relativePath = `.github/workflows/${entry}`;
  const value = fs.readFileSync(path.join(root, relativePath), "utf8");
  for (const match of value.matchAll(/uses:\s*([^\s#]+)@([^\s#]+)/g)) {
    if (!/^[0-9a-f]{40}$/i.test(match[2])) {
      failures.push(
        `${relativePath}: ${match[1]} must use an immutable 40-character SHA`
      );
    }
  }
}

if (fs.existsSync(path.join(root, "site"))) {
  failures.push("site/: public web UI must stay removed; HawkOps is GitHub-only");
}

for (const retiredPath of [
  ".github/workflows/deploy-webhook.yml",
  ".github/workflows/monitor.yml",
  "deploy/hawk-webhook.service",
  "deploy/install-webhook.sh",
  "deploy/nginx-hawk-webhook.conf",
  "scripts/build-webhook-bundle.mjs",
  "scripts/configure-webhook.mjs",
  "scripts/webhook.mjs"
]) {
  if (fs.existsSync(path.join(root, retiredPath))) {
    failures.push(`${retiredPath}: external HawkOps runtime must stay removed`);
  }
}

for (const documentationPath of [
  "README.md",
  "SECURITY.md",
  "docs/MIGRATION.md",
  "docs/OPERATIONS.md",
  "docs/ROADMAP.md",
  "docs/SETUP.md"
]) {
  forbidText(
    documentationPath,
    "mail.cybrense.com/hawk",
    "external HawkOps health and event routes must not be documented"
  );
  forbidText(
    documentationPath,
    "HAWK_JOURNAL_KEY",
    "external delivery-journal secrets must stay retired"
  );
  forbidText(
    documentationPath,
    "HAWK_WEBHOOK_",
    "external receiver secrets and variables must stay retired"
  );
}

const preset = JSON.parse(fs.readFileSync(path.join(root, "default.json"), "utf8"));
const config = require(path.join(root, "config.js"));

if (config.platform !== "github") {
  failures.push("config.js: platform must be github");
}
if (process.env.RENOVATE_REPOSITORIES) {
  if (!Array.isArray(config.repositories) || config.repositories.length === 0) {
    failures.push("config.js: RENOVATE_REPOSITORIES must produce a repository list");
  }
} else {
  if (config.autodiscover !== true) {
    failures.push("config.js: organization-wide autodiscovery must be enabled");
  }
  if (!config.autodiscoverFilter?.includes("Cybrense-IT-Services/*")) {
    failures.push("config.js: autodiscovery must be limited to Cybrense-IT-Services");
  }
  if (!config.autodiscoverFilter?.includes("!Cybrense-IT-Services/.github")) {
    failures.push("config.js: the organization profile repository must be excluded");
  }
  if (!config.autodiscoverFilter?.includes("!MrBoodj011/HawkOps")) {
    failures.push("config.js: the bot repository must be excluded");
  }
}
if (config.forkProcessing !== "disabled") {
  failures.push("config.js: fork processing must remain disabled");
}
if (config.automerge === true || preset.automerge === true) {
  failures.push("Renovate: global automerge must remain disabled");
}
if (preset.major?.dependencyDashboardApproval !== true) {
  failures.push("default.json: major updates must require dashboard approval");
}
if (preset.minimumReleaseAge !== "3 days") {
  failures.push("default.json: new releases must pass the three-day stability window");
}
if (preset.internalChecksFilter !== "strict") {
  failures.push("default.json: release-age checks must remain strict");
}
if (preset.prCreation !== "status-success") {
  failures.push(
    "default.json: dependency pull requests must wait for successful branch checks"
  );
}
if (
  preset.assigneesFromCodeOwners !== true ||
  preset.reviewersFromCodeOwners !== true
) {
  failures.push("default.json: dependency ownership must follow CODEOWNERS");
}
if (preset.dependencyDashboardAutoclose !== true) {
  failures.push("default.json: resolved dependency dashboards must close automatically");
}
if (!preset.extends?.includes("helpers:pinGitHubActionDigests")) {
  failures.push("default.json: GitHub Actions must be pinned to immutable digests");
}
const automergeRules = preset.packageRules?.filter((rule) => rule.automerge === true) || [];
if (
  automergeRules.some(
    (rule) =>
      !rule.matchManagers?.includes("github-actions") ||
      !rule.matchUpdateTypes?.every((type) => type === "digest")
  )
) {
  failures.push(
    "default.json: package automerge must remain limited to GitHub Action digest updates"
  );
}
if (preset.lockFileMaintenance?.automerge === true) {
  failures.push(
    "default.json: lockfile maintenance must not bypass the guarded merge queue"
  );
}
if (
  !preset.dependencyDashboardLabels?.includes("dependencies") ||
  !preset.dependencyDashboardLabels?.includes("hawk")
) {
  failures.push("default.json: dependency dashboards must use HawkOps labels");
}
if (!preset.extends?.some((entry) => entry.includes("enableVulnerabilityAlerts"))) {
  failures.push("default.json: vulnerability alert remediation must be enabled");
}
const lowRiskRule = preset.packageRules?.find((rule) =>
  rule.addLabels?.includes("hawk-merge-queue")
);
if (
  !lowRiskRule?.addLabels?.includes("risk:low") ||
  !lowRiskRule?.addLabels?.includes("risk-score:20") ||
  lowRiskRule.matchUpdateTypes?.includes("major")
) {
  failures.push(
    "default.json: only explicitly classified low-risk updates may enter the guarded merge queue"
  );
}
const majorRule = preset.packageRules?.find((rule) =>
  rule.matchUpdateTypes?.includes("major")
);
if (
  !majorRule?.addLabels?.includes("risk:high") ||
  majorRule.dependencyDashboardApproval !== true
) {
  failures.push("default.json: major updates must be high risk and approval-gated");
}
if (!preset.vulnerabilityAlerts?.addLabels?.includes("risk:critical")) {
  failures.push("default.json: vulnerability remediation must be critical risk");
}

requireText(
  "action.yml",
  "main: scripts/action-entry.mjs",
  "the reusable HawkOps Action must run the reviewed GitHub event entrypoint"
);
requireText(
  "action.yml",
  "private-key:",
  "the reusable HawkOps Action must require the caller's protected App key"
);
requireText(
  "action.yml",
  "client-id:",
  "the reusable HawkOps Action must accept the current GitHub App client ID"
);
requireText(
  "action.yml",
  "Deprecated legacy GitHub App ID",
  "the reusable HawkOps Action must preserve explicit legacy App ID compatibility"
);
requireText(
  "action.yml",
  "using: node24",
  "the reusable HawkOps Action must use the supported Node 24 runtime"
);
requireText(
  "scripts/action-input.mjs",
  'const exactKey = `INPUT_${name.replaceAll(" ", "_").toUpperCase()}`',
  "the reusable HawkOps Action must follow GitHub's exact input environment naming"
);
requireText(
  ".github/workflows/secret-scan.yml",
  'version="3.95.9"',
  "secret scanning must use the reviewed TruffleHog release"
);
requireText(
  ".github/workflows/secret-scan.yml",
  'expected_sha256="f6d1106b85107d79527ed7a5b98b592beadd8b770dc3c9e8c1ad99e1b2cf127e"',
  "secret scanning must verify the reviewed TruffleHog checksum"
);
forbidText(
  ".github/workflows/secret-scan.yml",
  "docker run",
  "secret scanning must remain compatible with the Docker-free ephemeral runner baseline"
);
requireText(
  ".github/workflows/secret-scan.yml",
  "--only-verified",
  "secret scanning must fail only on verified credentials"
);
requireText(
  "scripts/onboard.mjs",
  ".github/workflows/hawk-realtime.yml",
  "repository onboarding must install the real-time HawkOps workflow"
);
requireText(
  "scripts/onboard.mjs",
  "3ee473f6f396cdd651868f9523a377904167a182",
  "the real-time HawkOps Action must use the reviewed immutable commit"
);
requireText(
  "scripts/onboard.mjs",
  "Create short-lived HawkOps source token",
  "public repositories must obtain short-lived access to the private HawkOps source"
);
requireText(
  "scripts/onboard.mjs",
  "uses: ./.hawk-action",
  "the real-time workflow must run the reviewed locally checked-out HawkOps Action"
);
requireText(
  "scripts/onboard.mjs",
  "vars.HAWK_CLIENT_ID != ''",
  "the real-time workflow must require the current GitHub App client ID"
);
requireText(
  "scripts/onboard.mjs",
  "client-id: \\${{ vars.HAWK_CLIENT_ID }}",
  "the real-time workflow must use the current GitHub App client ID"
);
requireText(
  ".github/workflows/renovate.yml",
  "HAWK_PRIVATE_KEY",
  "private key must come from GitHub Secrets"
);
requireText(
  ".github/workflows/renovate.yml",
  "HAWK_BOT_USER_ID",
  "bot user ID must come from GitHub Actions variables"
);
requireText(
  "scripts/register-github-app.mjs",
  "HAWK_BOT_USER_ID",
  "the setup wizard must store the GitHub App bot user ID"
);
requireText(
  ".github/workflows/onboard.yml",
  "node scripts/onboard.mjs",
  "repository onboarding must use the reviewed onboarding script"
);
requireText(
  ".github/workflows/onboard.yml",
  "HAWK_ACTION_REF: ${{ github.sha }}",
  "repository onboarding must pin the installed HawkOps Action to the reviewed workflow commit"
);
requireText(
  ".github/workflows/health.yml",
  "node scripts/report.mjs",
  "daily organization health must use the tested report generator"
);
requireText(
  ".github/workflows/health.yml",
  "permission-administration: read",
  "daily organization health must inspect branch protection read-only"
);
requireText(
  ".github/workflows/health.yml",
  "permission-checks: read",
  "daily organization health must inspect pull request checks"
);
requireText(
  ".github/workflows/health.yml",
  "permission-vulnerability-alerts: read",
  "daily organization health must inspect visible security alerts"
);
requireText(
  ".github/workflows/health.yml",
  'cron: "17 6 * * *"',
  "organization health must refresh daily"
);
requireText(
  ".github/workflows/chatops.yml",
  "permission-actions: write",
  "ChatOps must mint a short-lived App token for workflow dispatch"
);
requireText(
  ".github/workflows/chatops.yml",
  "GITHUB_TOKEN: ${{ steps.app-token.outputs.token }}",
  "ChatOps must not dispatch workflows with the default GitHub token"
);
requireText(
  ".github/workflows/github-events.yml",
  'cron: "*/5 * * * *"',
  "GitHub event processing must run on a bounded schedule"
);
requireText(
  ".github/workflows/github-events.yml",
  "node scripts/poll-github.mjs",
  "GitHub event processing must use the tested central poller"
);
requireText(
  ".github/workflows/github-events.yml",
  "permission-actions: write",
  "HawkOps must use a short-lived App token for workflow dispatch"
);
requireText(
  ".github/workflows/github-events.yml",
  "HAWK_ALLOWED_ORGANIZATIONS: ${{ vars.HAWK_ALLOWED_ORGANIZATIONS",
  "multi-organization event processing must use the reviewed allowlist"
);
requireText(
  ".github/workflows/github-events.yml",
  "HAWK_ORGANIZATION: ${{ inputs.organization",
  "multi-organization event processing must scope its App token"
);
requireText(
  ".github/workflows/chatops.yml",
  "node scripts/chatops.mjs",
  "ChatOps must use the tested command processor"
);
requireText(
  ".github/workflows/chatops.yml",
  "HAWK_APP_TOKEN",
  "ChatOps comments must use the short-lived GitHub App token"
);
requireText(
  ".github/workflows/onboard.yml",
  "permission-pull-requests: write",
  "repository onboarding must create pull requests"
);
requireText(
  ".github/workflows/onboard.yml",
  "permission-workflows: write",
  "repository onboarding must be able to install the canary workflow"
);
requireText(
  "scripts/onboard.mjs",
  ".github/workflows/hawk-canary.yml",
  "repository onboarding must install the isolated dependency canary"
);
requireText(
  "scripts/onboard.mjs",
  "persist-credentials: false",
  "the dependency canary must not persist repository credentials"
);
requireText(
  ".github/workflows/renovate.yml",
  "node scripts/migrate-dashboards.mjs",
  "legacy dashboard approvals must be migrated before Renovate runs"
);
requireText(
  ".github/workflows/renovate.yml",
  "node scripts/runtime-policy.mjs",
  "HawkOps must apply auditable snoozes before each Renovate run"
);
requireText(
  ".github/workflows/renovate.yml",
  "node scripts/sign-report.mjs",
  "dependency runs must sign and verify their compliance bundle"
);
requireText(
  ".github/workflows/renovate.yml",
  "node scripts/verify-report.mjs",
  "dependency runs must strictly verify their signed compliance bundle"
);
requireText(
  ".github/workflows/health.yml",
  "node scripts/sign-report.mjs",
  "health runs must sign and verify their compliance bundle"
);
requireText(
  ".github/workflows/health.yml",
  "node scripts/verify-report.mjs",
  "health runs must strictly verify their signed compliance bundle"
);
requireText(
  ".github/workflows/weekly-digest.yml",
  "node scripts/verify-report.mjs",
  "weekly digests must strictly verify their signed compliance bundle"
);
requireText(
  ".github/workflows/weekly-digest.yml",
  "REPORT_ISSUE_MODE: weekly",
  "the weekly digest must publish a dedicated GitHub issue"
);
requireText(
  ".github/workflows/weekly-digest.yml",
  "retention-days: ${{ fromJSON(steps.governance.outputs.retention-days) }}",
  "signed weekly compliance bundles must use the resolved organization retention policy"
);
requireText(
  ".github/workflows/merge-queue.yml",
  'HAWK_MERGE_REQUIRE_APPROVAL: "true"',
  "the guarded merge queue must require an approving review"
);
requireText(
  "scripts/merge-queue.mjs",
  "an approval for the current head commit is required",
  "the guarded merge queue must reject stale approvals"
);
requireText(
  "package.json",
  '"verify-report": "node scripts/verify-report.mjs"',
  "signed compliance bundles must expose a standalone verification command"
);
requireText(
  "package.json",
  '"verify-audit": "node scripts/verify-audit.mjs"',
  "signed HawkOps decisions must expose a standalone verification command"
);
requireText(
  "package.json",
  '"benchmarks/corpus/"',
  "the public npm package must include the versioned benchmark corpus"
);
requireText(
  "package.json",
  '"governance/"',
  "the public npm package must include organization governance defaults"
);
requireText(
  "scripts/merge-queue.mjs",
  "no CI status signal exists",
  "the guarded merge queue must refuse pull requests without CI evidence"
);
requireText(
  "scripts/merge-queue.mjs",
  'labels.has("security")',
  "the guarded merge queue must exclude security updates"
);
requireText(
  "scripts/github-events.mjs",
  "createSnoozeRecord",
  "dashboard snoozes must be written as auditable HawkOps records"
);
requireText(
  "scripts/github-events.mjs",
  "buildDependencyExplanation",
  "dashboard explain commands must use the tested risk engine"
);
requireText(
  "scripts/report.mjs",
  '"compliance.json"',
  "organization reports must include machine-readable compliance coverage"
);
requireText(
  ".github/workflows/renovate.yml",
  "permission-administration: read",
  "maintenance reporting must inspect branch protection read-only"
);
requireText(
  ".github/workflows/renovate.yml",
  "HAWK_CLIENT_ID",
  "Client ID must come from GitHub Actions variables"
);
requireText(
  "scripts/register-github-app.mjs",
  'administration: "read"',
  "new GitHub Apps must receive read-only branch protection visibility"
);
requireText(
  "scripts/register-github-app.mjs",
  'actions: "write"',
  "new GitHub Apps must be able to dispatch approved workflows"
);
requireText(
  "scripts/register-github-app.mjs",
  'deployments: "read"',
  "new GitHub Apps must be able to inspect post-merge deployment state"
);
requireText(
  "scripts/register-github-app.mjs",
  "default_events: []",
  "new GitHub Apps must not require external webhook deliveries"
);
requireText(
  "scripts/register-github-app.mjs",
  "active: false",
  "new GitHub Apps must keep webhook delivery disabled"
);
requireText(
  "scripts/github-events.mjs",
  "processPullRequestEvent",
  "GitHub event automation must publish HawkOps PR checks"
);
requireText(
  "scripts/github-events.mjs",
  "loadProjectMemory",
  "pull request checks must load repository-scoped Project Memory"
);
requireText(
  "scripts/pr-intelligence.mjs",
  "HAWK_VERDICTS.REVIEW_REQUIRED",
  "pull request checks must use the canonical Clear Decision contract"
);
requireText(
  "scripts/project-memory.mjs",
  "mergedPullsAnalyzed",
  "Project Memory must report the accepted history it actually inspected"
);
requireText(
  "docs/PROJECT_MEMORY.md",
  "lower the calculated risk score",
  "Project Memory documentation must preserve its security boundary"
);
requireText(
  "scripts/github-events.mjs",
  "buildReviewerCheck",
  "GitHub event automation must publish the general HawkOps PR Reviewer check"
);
requireText(
  "scripts/pr-reviewer.mjs",
  "HawkOps PR Reviewer",
  "every ready pull request must receive a separate code-review check"
);
requireText(
  "scripts/pr-reviewer.mjs",
  "Potential secret committed",
  "the PR reviewer must detect and redact credential-like additions"
);
requireText(
  "scripts/pr-reviewer.mjs",
  "source-change-without-tests",
  "the PR reviewer must report source changes without corresponding tests"
);
requireText(
  "scripts/pr-reviewer.mjs",
  "privileged-pr-code-checkout",
  "the PR reviewer must block privileged execution of untrusted PR code"
);
requireText(
  "scripts/poll-github.mjs",
  "isReviewablePullRequest",
  "the recovery poller must review every ready pull request"
);
requireText(
  "scripts/github-events.mjs",
  "HAWK_KILL_SWITCH",
  "GitHub event automation must support the secure global kill switch"
);
requireText(
  "scripts/github-events.mjs",
  "dispatchPostMergeGuardian",
  "merged dependency pull requests must start post-merge monitoring"
);
requireText(
  "scripts/github-events.mjs",
  "dispatchCrossRepositoryCoordinator",
  "merged dependency pull requests must start cross-repository coordination"
);
requireText(
  ".github/workflows/cross-repo.yml",
  "node scripts/cross-repo-coordinator.mjs",
  "cross-repository campaigns must use the tested coordinator"
);
requireText(
  ".github/workflows/cross-repo.yml",
  "permission-actions: write",
  "the coordinator must mint a short-lived control token for approved HawkOps workflows"
);
requireText(
  ".github/workflows/cross-repo.yml",
  "HAWK_CONTROL_TOKEN: ${{ steps.control-token.outputs.token }}",
  "cross-organization campaigns must separate control and target credentials"
);
requireText(
  ".github/workflows/cross-repo.yml",
  "permission-checks: read",
  "the coordinator must verify merged predecessor checks"
);
requireText(
  ".github/workflows/cross-repo.yml",
  "permission-statuses: read",
  "the coordinator must verify merged predecessor commit statuses"
);
requireText(
  ".github/workflows/post-merge-guardian.yml",
  "node scripts/post-merge-guardian.mjs",
  "post-merge monitoring must use the tested guardian"
);
requireText(
  ".github/workflows/post-merge-guardian.yml",
  "permission-deployments: read",
  "the guardian must inspect target deployment outcomes read-only"
);
requireText(
  "scripts/post-merge-guardian.mjs",
  "guardianMarker",
  "post-merge rollback dispatch must be idempotent"
);
requireText(
  "scripts/cross-repo-coordinator.mjs",
  "dependency cycle",
  "cross-repository rollout cycles must block instead of guessing"
);
requireText(
  ".github/workflows/remediate.yml",
  "node scripts/remediation-plan.mjs",
  "dependency remediation must plan a stable fallback before changing branches"
);
requireText(
  ".github/workflows/remediate.yml",
  "node scripts/remediation-executor.mjs",
  "dependency remediation must use the guarded shell-free executor"
);
requireText(
  ".github/workflows/remediate.yml",
  "node scripts/remediation-publish.mjs",
  "verified dependency changes must open a review-gated pull request"
);
requireText(
  ".github/workflows/remediate.yml",
  "include-hidden-files: true",
  "remediation evidence stored in the hidden report directory must be uploaded"
);
requireText(
  ".github/workflows/e2e-apply.yml",
  "status,doctor,apply,retry",
  "the command E2E must cover diagnostics and failure recovery"
);
requireText(
  "scripts/repository-inspection.mjs",
  "inspectRepository",
  "repository doctor must use the structured repository assessment"
);
requireText(
  "scripts/dependency-intelligence.mjs",
  "assessNpmPackageIntelligence",
  "dependency intelligence must combine registry and supply-chain evidence"
);
requireText(
  "scripts/dependency-intelligence.mjs",
  "maximumRegistryBytes",
  "registry responses must remain bounded"
);
requireText(
  "scripts/remediation-executor.mjs",
  "shell: false",
  "remediation commands must not execute through a shell"
);
requireText(
  "scripts/remediation-executor.mjs",
  "Guarded remediation changed unexpected files",
  "remediation must reject source changes outside diagnostic scope"
);
requireText(
  "scripts/remediation-executor.mjs",
  "changes outside the requested dependency",
  "remediation must reject unrelated dependency manifest changes"
);
requireText(
  "scripts/remediation-executor.mjs",
  "runFailureRepairLoop",
  "remediation must use the bounded failure repair loop"
);
requireText(
  "scripts/migration-engine.mjs",
  "replace-exact",
  "migration repair must use guarded deterministic operations"
);
requireText(
  "scripts/migration-engine.mjs",
  "Unsafe migration target",
  "migration repair must reject unsafe repository paths"
);
requireText(
  "scripts/remediation-repair.mjs",
  "parseFailureDiagnostics",
  "remediation must parse exact compiler and linter diagnostics"
);
requireText(
  "scripts/remediation-repair.mjs",
  "HawkOps auto-fix exceeded",
  "remediation must enforce bounded source and configuration edits"
);
requireText(
  "scripts/remediation-executor.mjs",
  "maxChangedLines",
  "remediation must enforce a changed-line budget"
);
requireText(
  ".github/workflows/remediate.yml",
  "steps.plan.outputs.selected_version",
  "remediation pull requests must publish the version verified by the executor"
);
requireText(
  ".github/workflows/renovate.yml",
  "HAWK_REMEDIATION_VERSION",
  "targeted maintenance must accept a validated remediation version"
);
requireText(
  ".github/workflows/renovate.yml",
  "vars.HAWK_KILL_SWITCH != 'true'",
  "dependency maintenance must honor the global kill switch"
);
requireText(
  "scripts/github-events.mjs",
  "createMaintainerClient",
  "dashboard commands must relay through the trusted HawkOps ChatOps workflow"
);
requireText(
  "scripts/github-events.mjs",
  '["admin", "maintain", "write"].includes',
  "dashboard apply commands must require repository write access"
);
forbidText(
  "scripts/github-events.mjs",
  "HAWK_DASHBOARD_TOKEN",
  "GitHub event automation must not expose dashboard snapshot credentials"
);
forbidText(
  ".github/workflows/renovate.yml",
  "/api/snapshots",
  "maintenance runs must publish reports only through GitHub"
);
forbidText(
  ".github/workflows/health.yml",
  "/api/snapshots",
  "health runs must publish reports only through GitHub"
);
for (const scanner of [
  "semgrep/semgrep@sha256:",
  "ghcr.io/google/osv-scanner@sha256:",
  "aquasec/trivy@sha256:",
  "ghcr.io/gitleaks/gitleaks@sha256:"
]) {
  requireText(
    ".github/workflows/oss-security.yml",
    scanner,
    `${scanner.split("@")[0]} must use an immutable container digest`
  );
}
requireText(
  ".github/workflows/oss-security.yml",
  "runs-on: [self-hosted, linux, x64, hawkops]",
  "open-source security scans must run on the isolated HawkOps runner"
);
requireText(
  "scripts/onboard.mjs",
  "runs-on: [self-hosted, linux, x64, hawkops]",
  "onboarded repositories must use the isolated HawkOps runner"
);
forbidText(
  "scripts/onboard.mjs",
  "runs-on: ubuntu-latest",
  "onboarding must not recreate billable GitHub-hosted automation"
);
requirePinnedAction(
  ".github/workflows/release.yml",
  "googleapis/release-please-action",
  "automated releases must use an immutable action SHA"
);
requireText(
  ".github/repository-settings.json",
  '"shaPinningRequired": true',
  "repository policy must require immutable Action SHAs"
);
requireText(
  ".github/repository-settings.json",
  '"ossf/scorecard-action@*"',
  "repository policy must allow the reviewed OpenSSF Scorecard publisher"
);
requireText(
  ".github/repository-settings.json",
  '"sigstore/cosign-installer@*"',
  "repository policy must allow the reviewed Sigstore Cosign installer"
);
requireText(
  ".github/repository-settings.json",
  '"requiredConversationResolution": true',
  "repository policy must resolve review conversations before merge"
);
requireText(
  "scripts/report.mjs",
  '"health.csv"',
  "organization health must export CSV"
);
requireText(
  "scripts/report.mjs",
  '"index.html"',
  "organization health must export a downloadable responsive HTML report"
);
requireText(
  "README.md",
  "assets/hawk.png",
  "the project README must include the HawkOps identity mark"
);
requireText(
  "README.md",
  "GitHub-only",
  "the project README must explain the GitHub-only operating model"
);
requireText(
  "README.md",
  "## Security model",
  "the project README must document its security model"
);
requireText(
  "README.md",
  "## Quick start",
  "the project README must include an installation path"
);
requireText(
  "README.md",
  "docs/MIGRATION.md",
  "the project README must link to the HawkOps migration guide"
);
requireText(
  "README.md",
  "docs/MIGRATION_ENGINE.md",
  "the project README must link to the guarded migration engine"
);
requireText(
  "README.md",
  "docs/INTELLIGENCE.md",
  "the project README must link to security intelligence contracts"
);
requireText(
  "README.md",
  "docs/PLUGIN_SDK.md",
  "the project README must document the plugin SDK"
);
requireText(
  "README.md",
  "docs/DISTRIBUTION.md",
  "the project README must link to GitHub-only distribution guidance"
);
requireText(
  "README.md",
  "docs/GITHUB_APP_PERMISSIONS.md",
  "the project README must link to the reviewed GitHub App permission contract"
);
requireText(
  "README.md",
  "docs/MULTI_ORGANIZATION_TEST.md",
  "the project README must link to multi-organization verification guidance"
);
requireText(
  "README.md",
  "docs/PRODUCTION_PILOT.md",
  "the project README must link to the protected production pilot"
);
requireText(
  "README.md",
  "docs/THREAT_MODEL.md",
  "the project README must link to the HawkOps threat model"
);
requireText(
  "README.md",
  "docs/SECURITY_REVIEW.md",
  "the project README must expose the independent security-review gate"
);
requireText(
  ".github/workflows/p0-pilot.yml",
  "AUTHORIZED-PILOT",
  "the production pilot must require an explicit authorization confirmation"
);
requireText(
  ".github/workflows/p0-pilot.yml",
  "environment: hawk-pilot",
  "the live pilot must require its protected environment"
);
requireText(
  ".github/workflows/security-audit.yml",
  "node scripts/security-audit.mjs",
  "the security workflow must execute the repository audit"
);
requireText(
  ".github/workflows/security-audit.yml",
  "node --test scripts/security-fuzz.test.mjs",
  "the security workflow must fuzz untrusted parser boundaries"
);
requireText(
  "scripts/security-fuzz.test.mjs",
  'from "fast-check"',
  "security fuzzing must use a recognized property-based fuzzing engine"
);
requireText(
  "scripts/security-fuzz.scorecard.test.js",
  'require("fast-check")',
  "Scorecard must be able to detect HawkOps's executable property fuzzing"
);
requireText(
  ".github/workflows/security-audit.yml",
  "scripts/security-fuzz.scorecard.test.js",
  "the security workflow must execute the Scorecard-visible fuzz target"
);
requireText(
  ".github/workflows/scorecard.yml",
  "repo_token: ${{ github.token }}",
  "Scorecard must use the current repository read token for private-repository evidence"
);
requireText(
  ".github/workflows/oss-security.yml",
  '- "**"',
  "open-source security must analyze pushes to every branch"
);
requireText(
  "scripts/language-reachability.mjs",
  '"unknown"',
  "language reachability must preserve an explicit unknown state"
);
requireText(
  "scripts/audit-installations.mjs",
  "over-privileged",
  "installation audits must detect permissions above the reviewed contract"
);
requireText(
  ".github/workflows/npm-publish.yml",
  "node scripts/verify-npm-cli.mjs",
  "npm publishing must validate the bundled OIDC-capable CLI without a mutable install"
);
forbidText(
  ".github/workflows/npm-publish.yml",
  "npm install --global",
  "release workflows must not install a mutable global npm command"
);
requireText(
  ".github/workflows/npm-publish.yml",
  "npm publish --access public --provenance",
  "npm distribution must publish a public package with provenance"
);
requireText(
  ".github/workflows/npm-publish.yml",
  "npm run release-readiness",
  "npm publishing must block mismatched tags, versions, lockfiles, and changelog evidence"
);
requireText(
  ".github/workflows/production-readiness.yml",
  "node scripts/operational-slo.mjs",
  "production readiness must publish measured GitHub-native SLO evidence"
);
requireText(
  ".github/workflows/production-readiness.yml",
  "runs-on: [self-hosted, linux, x64, hawkops]",
  "production readiness must use the isolated HawkOps runner"
);
requireText(
  ".github/workflows/security-audit.yml",
  "scripts/adversarial-audit.test.mjs",
  "the security gate must exercise adversarial workflow fixtures"
);
requireText(
  "scripts/ephemeral-runner.sh",
  "generate-jitconfig",
  "the runner controller must use GitHub just-in-time registration"
);
requireText(
  "scripts/ephemeral-runner.sh",
  'env -i',
  "the runner controller must sanitize its job process environment"
);
requireText(
  "scripts/ephemeral-runner.sh",
  'unset HAWK_RUNNER_ADMIN_TOKEN',
  "the runner administration token must not enter the workflow process"
);
requireText(
  "scripts/ephemeral-runner.sh",
  '--reuid="${runner_job_uid}"',
  "workflow execution must use an identity separate from the runner controller"
);
requireText(
  "scripts/remediation-executor.mjs",
  "evidenceDigest",
  "remediation evidence must include a cryptographic final-state digest"
);
requireText(
  ".github/workflows/provenance.yml",
  "npm run provenance",
  "release evidence must generate SLSA provenance and OpenVEX"
);
requireText(
  ".github/workflows/provenance.yml",
  "npm run release-readiness",
  "release attestations must use the same release-integrity gate as npm publishing"
);
requireText(
  ".github/workflows/provenance.yml",
  "id-token: write",
  "release evidence must use GitHub OIDC for keyless signing"
);
requireText(
  ".github/workflows/provenance.yml",
  "actions/attest-build-provenance@",
  "release evidence must create GitHub Sigstore provenance"
);
requireText(
  ".github/workflows/provenance.yml",
  "gh attestation verify",
  "release evidence must verify its keyless attestations"
);
requireText(
  ".github/workflows/provenance.yml",
  "cosign sign-blob",
  "private repositories must create portable keyless Sigstore evidence"
);
requireText(
  ".github/workflows/provenance.yml",
  "cosign verify-blob",
  "private repositories must verify portable keyless Sigstore evidence"
);
requireText(
  ".github/workflows/provenance.yml",
  "github.event.repository.private",
  "release evidence must support private repositories without weakening public attestations"
);
forbidText(
  ".github/workflows/provenance.yml",
  "HAWK_REPORT_SIGNING_KEY",
  "release provenance must not depend on a long-lived signing secret"
);
requireText(
  ".github/workflows/scorecard.yml",
  "ossf/scorecard-action@",
  "OpenSSF Scorecard analysis must be enabled"
);
requireText(
  ".github/workflows/scorecard.yml",
  "publish_results: ${{ !github.event.repository.private }}",
  "private Scorecard results must remain repository-local"
);
requireText(
  ".github/workflows/scorecard.yml",
  "if: ${{ !github.event.repository.private }}",
  "private repositories must preserve Scorecard SARIF without attempting unavailable code-scanning uploads"
);
requireText(
  ".github/workflows/impact.yml",
  "node scripts/impact-report.mjs",
  "cross-repository impact must use the tested impact analyzer"
);
requireText(
  ".github/workflows/incident.yml",
  "environment: production",
  "incident containment must require the protected production environment"
);
requireText(
  ".github/workflows/zero-day.yml",
  'cron: "7,22,37,52 * * * *"',
  "zero-day response must scan organization exposure every 15 minutes"
);
requireText(
  ".github/workflows/zero-day.yml",
  "HAWK_ZERO_DAY_AUTO_CONTAIN",
  "scheduled zero-day writes must support an organization analysis-only switch"
);
requireText(
  ".github/workflows/zero-day.yml",
  "HAWK_CONTROL_TOKEN",
  "zero-day response must separate target and control repository tokens"
);
requireText(
  ".github/workflows/zero-day.yml",
  "vars.HAWK_KILL_SWITCH != 'true'",
  "zero-day response must honor the global kill switch"
);
requireText(
  "scripts/zero-day-response.mjs",
  "Missing SBOM or version evidence is reported as incomplete visibility",
  "zero-day response must not report missing evidence as safe"
);
requireText(
  "scripts/zero-day-response.mjs",
  "Emergency pull requests are review-gated and are never auto-merged",
  "zero-day response must keep emergency remediation review-gated"
);
requireText(
  "scripts/runtime-policy.mjs",
  "resolveActiveZeroDayRecords",
  "runtime policy must enforce active zero-day containment records"
);
requireText(
  "scripts/github-events.mjs",
  "fetchKnownExploitedCves",
  "PR intelligence must enrich findings with CISA KEV evidence"
);
requireText(
  "scripts/github-events.mjs",
  "queryOsvPackages",
  "PR intelligence must enrich changed packages with OSV evidence"
);
requireText(
  "package.json",
  '"hawk": "scripts/hawk-cli.mjs"',
  "the local HawkOps CLI must be exposed through the package manifest"
);
requireText(
  ".github/workflows/renovate.yml",
  "${{ github.workspace }}:/github-action/config-source:ro",
  "the shared preset must be mounted read-only for Renovate"
);
requireText(
  ".github/workflows/renovate.yml",
  "permission-pull-requests: write",
  "the short-lived token must be able to manage dependency pull requests"
);
requireText(
  ".github/workflows/renovate.yml",
  "permission-workflows: write",
  "the short-lived token must be able to update pinned GitHub Actions"
);
requireText(
  ".github/workflows/renovate.yml",
  "hawkops-maintainer[bot]@users.noreply.github.com",
  "bot commits must use the GitHub App identity"
);
requireText(
  ".github/workflows/renovate.yml",
  "node scripts/report.mjs",
  "every run must generate the organization health report"
);
requireText(
  ".github/workflows/renovate.yml",
  "HAWK_SLACK_WEBHOOK",
  "Slack reporting must remain available through an optional secret"
);
requireText(
  ".github/workflows/renovate.yml",
  "actions/upload-artifact@043fb46d1a93c77aae656e7c1c64a875d1fc6a0a",
  "health report artifacts must use the pinned upload action"
);

const workflow = fs.readFileSync(
  path.join(root, ".github/workflows/renovate.yml"),
  "utf8"
);
const tokenStep =
  workflow.match(
    /- name: Create short-lived GitHub App token[\s\S]*?(?=\n\s{6}- name:|\s*$)/
  )?.[0] || "";
if (/^\s+repositories:\s*$/m.test(tokenStep)) {
  failures.push(
    ".github/workflows/renovate.yml: token must cover every repository in the app installation"
  );
}

const trackedFiles = fs
  .readdirSync(root, { recursive: true, withFileTypes: true })
  .filter((entry) => entry.isFile())
  .map((entry) => path.join(entry.parentPath || entry.path, entry.name));

for (const file of trackedFiles) {
  if (/\.(pem|key|p12|pfx)$/i.test(file)) {
    failures.push(`${path.relative(root, file)}: private credentials must never be committed`);
  }
}

if (failures.length) {
  console.error(failures.join("\n"));
  process.exit(1);
}

console.log("HawkOps configuration verified.");
