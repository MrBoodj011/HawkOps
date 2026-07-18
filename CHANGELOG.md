# Changelog

All notable Hawk changes are documented here.

## Unreleased

### Added

- Added a reusable, commit-pinned Hawk Action and repository onboarding
  workflow for immediate GitHub-only command and pull-request processing.
- Added a verified-secret scanner backed by an immutable TruffleHog container
  digest for private repositories without GitHub Advanced Security.
- Added GitHub-native distribution guidance and a release-ready package
  archive for organization-owned Hawk installations.
- Added the App-authored Hawk PR Check with risk score, licence policy,
  vulnerability evidence, breaking-change signals, dependency graph, required
  tests, and Safe, Review, or Blocked verdicts.
- Added intelligent remediation that selects a stable lower-risk fallback,
  scopes it to one package and repository, and publishes an audit report.
- Added direct/transitive SPDX graph analysis and canary coverage for npm,
  Composer/PHP, Docker, GitHub Actions, Python, Maven, and NuGet.
- Added `/hawk doctor`, `/hawk preview`, `/hawk freeze`, `/hawk unfreeze`, and
  `/hawk rollback-last`.
- Added signed decision audit markers, a standalone verifier, and repository
  plus global emergency stop controls.
- Added repository-scoped `strict`, `balanced`, and `fast` policy profiles with
  validated reviewer routing.
- Added repository-side SPDX SBOM generation, license enforcement, package
  reputation evidence, and vulnerability priority scoring.
- Added three-wave sandbox, staging, and production-review canaries.
- Added guarded `/hawk remediate` and `/hawk rollback` workflows that operate
  only on trusted dependency pull requests.
- Added GitHub event processing, duplicate-command protection, workflow failure
  alerts, and Actions job summaries.
- Added auditable dashboard commands for `/hawk cancel`, `/hawk retry`, and
  `/hawk status` alongside the existing one-click `/hawk apply` flow.
- Added organization-scoped GitHub event processing and separate target/reporting
  installation tokens for multi-organization isolation.
- Added automated release management with Release Please.
- Added repository-setting automation for branch protection, security
  features, selected Actions, and mandatory Action SHA pinning.
- Added CodeQL, Dependabot configuration, installation audits, health
  monitoring, failure alerts, and a full signed `/hawk apply` end-to-end test.

### Changed

- Standardized every workflow on canonical `HAWK_*` variables and secrets and
  retired the legacy Actions credential aliases.
- Kept the five-minute GitHub event worker as an idempotent recovery path
  behind immediate repository-owned event workflows.
- Moved command and pull-request event processing entirely into GitHub Actions
  and short-lived GitHub App tokens.
- Disabled GitHub App webhook delivery and retired the external receiver,
  deployment workflow, server service, delivery journal, and health endpoint.
- Replaced server delivery state with App-authored idempotency markers, GitHub
  check identifiers, bounded API retries, and workflow failure alerts.
- Action validation now accepts any immutable 40-character SHA and verifies
  related CodeQL steps use the same release, allowing safe action upgrades.
- Runtime policy format v2 combines repository profiles with auditable package
  snoozes while preserving read compatibility with v1.
- Invalid repository policy now fails closed per repository without blocking
  maintenance for the rest of the organization.
- Moved the complete operator experience to GitHub issues, Actions, checks,
  reports, and pull requests.
- Removed the deployed backend; Hawk now has no external runtime.
- Removed the unnecessary GitHub App Actions permission; Hawk's own workflow
  token now handles workflow inspection and dispatch.
- Updated the GitHub App manifest for public installation.
- Split organization inspection and central report publishing across separate,
  short-lived GitHub App tokens.

### Security

- Added exact command parsing, trusted dashboard checks, tenant validation, and
  App-authored command claims.
- Added workflow failure reporting and scheduled GitHub event processing.
- Removed the public dashboard, snapshot API, persistent report history, and
  dashboard bearer secret.

## 1.5.0 - 2026-07-17

### Added

- Added a migration-only GitHub Actions workflow that upgrades legacy
  dashboards across the organization without running dependency updates.
- Added an optional repository filter and an Actions job summary for targeted
  or organization-wide migration audits.

## 1.4.1 - 2026-07-17

### Fixed

- Accept `/hawk apply` on exact legacy `Cybrense Maintainer Dashboard` issues
  carrying the legacy `cybrense-maintainer` and `dependencies` labels.
- Keep dashboard validation strict by rejecting mixed legacy/Hawk title and
  label combinations.
- Let the targeted apply run migrate a trusted legacy dashboard to Hawk before
  dependency processing starts.

## 1.4.0 - 2026-07-17

### Added

- Added `/hawk apply` directly on repository dependency dashboards.
- Added a signed GitHub App webhook service that dispatches a targeted Hawk
  apply run and confirms the request in the dashboard.
- Added hardened systemd and Nginx deployment templates for the webhook.
- Added a repeatable production deployment workflow using a server-side
  restricted SSH command.
- Added authenticated webhook URL and signing-secret configuration during
  deployment.

### Security

- Verify every webhook with its HMAC SHA-256 signature.
- Accept apply commands only on the official open Hawk dashboard with the
  expected labels.
- Require the commenter to have write, maintain, or admin access to the target
  repository.
- Scope the short-lived installation token to the target repository and the
  private Hawk repository.

## 1.3.1 - 2026-07-17

### Fixed

- Preserve checked dependency approvals when a legacy Cybrense Maintainer
  dashboard is migrated to Hawk.
- Reuse or merge legacy dashboards before Renovate runs so a repository never
  keeps two active dependency dashboards after the product rename.

## 1.3.0 - 2026-07-17

### Changed

- Renamed Cybrense Maintainer to Hawk across the product, workflows, reports,
  ChatOps, documentation, and GitHub identity.
- Added a dedicated Hawk application icon and updated README artwork.
- Added compatibility fallbacks for legacy Cybrense Maintainer Actions
  variables, secrets, labels, dashboard titles, and `/cybrense` commands.

### Documentation

- Rebuilt the project README as a complete product and operations guide.
- Added branded project artwork and a sanitized preview generated from the
  real organization-health dashboard UI.
- Added architecture, workflow, permission, ChatOps, reporting, policy,
  security, adaptation, and contribution references.
- Added validation guards for required README assets and core documentation
  sections.

### Migration

- Added `docs/MIGRATION.md` with a non-breaking migration path for existing
  GitHub App installations, repository presets, Actions variables, secrets,
  labels, and ChatOps commands.
- Kept legacy configuration aliases operational during the Hawk migration.

## 1.2.0 - 2026-07-17

### Added

- Weighted repository governance audits for branch protection, CI, CODEOWNERS,
  security policy, dependency policy, license, and contribution guidance.
- Central Renovate policy drift detection.
- Severity-based security remediation SLAs.
- Responsive HTML and CSV report exports alongside Markdown and JSON.
- SPDX SBOM inventory with tracked package and unknown-license counts.
- Secure ChatOps commands for status, health refresh, and onboarding dry runs.
- Product roadmap separating verified features from infrastructure-dependent
  platform work.

### Improved

- Organization reports now include governance scores and SLA breaches.
- Slack notifications stay quiet for healthy runs and alert only when action is
  required.
- GitHub App setup includes read-only Administration access for default-branch
  protection inspection.

### Security

- ChatOps uses exact command parsing and trusted GitHub author associations.
- Workflow dispatch and App-authored comments use separate short-lived tokens.
- Unknown permission or security visibility remains explicit instead of being
  scored as a clean result.

## 1.1.0 - 2026-07-17

### Added

- Daily organization health scans.
- Maintenance score across every managed repository.
- Risk-based priority queue for actionable repository problems.
- Critical, high, medium, and low Dependabot alert breakdown.
- Failed and pending update check detection.
- Stale dependency pull request detection.
- Bot-authored onboarding for existing and future repositories.
- Contributor attribution verification through the GitHub App identity.

### Improved

- Slack summaries now include score, high-risk repositories, failed checks, and
  critical/high security alerts.
- Pull request checks use the latest combined commit status.
- Report JSON contains detailed update pull request health data.
- Setup stores the GitHub App bot user ID for reliable commit attribution.

### Security

- All workflows continue to use short-lived installation tokens.
- Daily health scans receive read access except for the issue write permission
  required to publish the central report.
- Runtime dependencies have no known audit vulnerabilities.
