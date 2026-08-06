# Changelog

All notable HawkOps changes are documented here.

## Unreleased

## [1.11.4](https://github.com/MrBoodj011/HawkOps/compare/v1.11.3...v1.11.4) (2026-08-06)


### Bug Fixes

* **ci:** run Scorecard locally for private repositories ([#88](https://github.com/MrBoodj011/HawkOps/issues/88)) ([a59c583](https://github.com/MrBoodj011/HawkOps/commit/a59c5835809d6d6a85671e27e8b2b820544fd902))
* **ci:** support private repository security evidence ([#86](https://github.com/MrBoodj011/HawkOps/issues/86)) ([b646b92](https://github.com/MrBoodj011/HawkOps/commit/b646b92ba49e99c9df8755f743be9680c9e5e49f))

## [1.11.3](https://github.com/MrBoodj011/HawkOps/compare/v1.11.2...v1.11.3) (2026-07-20)

### Branding

- Transfer the GitHub App to `MrBoodj011` and publish it as **HawkOps
  Maintainer** with the `hawkops-maintainer` slug.
- Replace the legacy App URL, bot login, commit identity, workflow defaults,
  migration targets, and tests with the canonical HawkOps App identity.
- Refresh the repository README and visual identity with the final HawkOps
  logo and badge colors.

### Features

- Add bounded language-aware reachability traces for JavaScript, TypeScript,
  Python, PHP, Java, C#, Go, Rust, Ruby, and Kotlin without unsafe
  non-reachability claims.
- Expand deterministic diagnostic-directed repair to Java, C#, Go, Rust,
  Ruby, and Kotlin.
- Add a protected second-organization P0 pilot and deterministic simulations
  for API outages, expired tokens, duplicate events, rate limits, partial
  rollouts, and rollback failures.

### Security

- Add a repository-native threat model, immutable-workflow and permission
  audit, over-privileged App installation detection, and deterministic fuzzing
  of command, path, and delivery-id parsers.
- Move routine private-repository automation to a dedicated self-hosted runner
  and replace paid private CodeQL analysis with digest-pinned Semgrep, OSV,
  Trivy, and Gitleaks gates.

### Operations

- Add a zero-cost private CI runbook, runner doctor, USD 0 budget guardrails,
  and self-hosted onboarding templates. npm trusted publishing remains the
  only GitHub-hosted workflow because its OIDC flow does not support
  self-hosted runners.
- Add a repository-scoped JIT runner controller that creates one disposable
  runner per job and removes the complete working copy afterward.
- Add GitHub-native operational SLO evidence and block npm publication when
  the release tag, manifest, lockfile, or changelog disagree.
- Add cryptographic final-state digests for remediation evidence and
  adversarial workflow-security regression tests.

## [1.11.2](https://github.com/MrBoodj011/HawkOps/compare/v1.11.1...v1.11.2) (2026-07-20)


### Bug Fixes

* expose fuzzing and branch controls to Scorecard ([#77](https://github.com/MrBoodj011/HawkOps/issues/77)) ([936773a](https://github.com/MrBoodj011/HawkOps/commit/936773aad93ae98bec7eec186e4004be54b75afe))

## [1.11.1](https://github.com/MrBoodj011/HawkOps/compare/v1.11.0...v1.11.1) (2026-07-20)


### Bug Fixes

* harden workflows and security verification ([#74](https://github.com/MrBoodj011/HawkOps/issues/74)) ([3ff4a9c](https://github.com/MrBoodj011/HawkOps/commit/3ff4a9cd3138bc74fc4b65d52032d807293ae860))

## [1.11.0](https://github.com/MrBoodj011/HawkOps/compare/v1.10.0...v1.11.0) (2026-07-20)


### Features

* add keyless governance and ecosystem intelligence ([#71](https://github.com/MrBoodj011/HawkOps/issues/71)) ([c21b97d](https://github.com/MrBoodj011/HawkOps/commit/c21b97dfcb26c7e07105234b7eb379af9baceb1e))

## [1.10.0](https://github.com/MrBoodj011/HawkOps/compare/v1.9.0...v1.10.0) (2026-07-20)


### Features

* harden HawkOps for production pilots ([#69](https://github.com/MrBoodj011/HawkOps/issues/69)) ([8abd7db](https://github.com/MrBoodj011/HawkOps/commit/8abd7dbc45b67d7bd6f43ae8323c0e9f252b3cc8))

## [1.9.0](https://github.com/MrBoodj011/HawkOps/compare/v1.8.0...v1.9.0) (2026-07-20)

### Features

- Add guarded characterization-test generation for supported uncovered public
  JavaScript contracts before dependency remediation.
- Add deterministic migration and bounded failure-repair loops for JavaScript,
  TypeScript, React, Next.js, ESLint, PHP/Composer, Python, Docker, GitHub
  Actions, and database-schema changes.
- Expand Repository Doctor with architecture, performance, tests, CI,
  documentation, security, package-abandonment, maintainer-change,
  typosquatting, reputation, install-script, and replacement intelligence.
- Add provider-first cross-repository rollout coordination with linked pull
  requests, blast-radius ordering, and a guarded post-merge regression monitor.
- Add repository-scoped Project Memory for accepted conventions, reviewers,
  test commands, and prior fixes, plus canonical `Safe`, `Review required`, and
  `Blocked` decisions.
- Add diagnostic-directed source and configuration auto-fix for failed
  dependency updates, with bounded retries, diff budgets, repository test
  verification, and review-gated pull requests.
- Add an App-authored `HawkOps PR Reviewer` for every ready pull request. It
  detects likely bugs, vulnerabilities, breaking changes, missing tests,
  excessive workflow permissions, secrets, and unsafe code with bounded
  exact-line annotations and a signed `Safe`, `Review required`, or `Blocked`
  verdict.
- Add GitHub-only zero-day response that scans organization SBOMs against
  OSV every 15 minutes, enriches CVEs with EPSS and CISA KEV, identifies
  affected repositories and services, records signed package-scoped
  containment, and dispatches review-gated exact-version emergency
  remediation without auto-merge.

### Security

- Add symlink-resistant path validation and race-safe writes for generated
  tests, migration changes, and diagnostic source repairs.
- Add fail-closed incomplete-evidence handling, idempotent zero-day markers,
  trusted-PR closure, retryable partial dispatch state, and separate
  short-lived target and control tokens for multi-organization isolation.

## [1.8.0](https://github.com/MrBoodj011/HawkOps/compare/v1.7.1...v1.8.0) (2026-07-19)


### Features

* complete public open-source readiness ([#47](https://github.com/MrBoodj011/HawkOps/issues/47)) ([85033e9](https://github.com/MrBoodj011/HawkOps/commit/85033e94fc95acf8a0671cc42b589c395dc97564))


### Bug Fixes

* **e2e:** test privileged repository isolation ([#53](https://github.com/MrBoodj011/HawkOps/issues/53)) ([ff493c6](https://github.com/MrBoodj011/HawkOps/commit/ff493c603b0a00f16d4cb9571acdf97b12d2733d))
* **e2e:** verify selected installation repositories ([#54](https://github.com/MrBoodj011/HawkOps/issues/54)) ([9d424e6](https://github.com/MrBoodj011/HawkOps/commit/9d424e621fd7a5041e09ff38c43cdce5b6704e97))
* **events:** support approved external installations ([#51](https://github.com/MrBoodj011/HawkOps/issues/51)) ([871a018](https://github.com/MrBoodj011/HawkOps/commit/871a018c47c81b3cc41c0f69d89b91050090af16))
* **security:** remove report signing file race ([#50](https://github.com/MrBoodj011/HawkOps/issues/50)) ([94c9d21](https://github.com/MrBoodj011/HawkOps/commit/94c9d21c4e46be5b89693a3db95daf82c9f75c03))

## [1.7.1](https://github.com/MrBoodj011/HawkOps/compare/v1.7.0...v1.7.1) (2026-07-18)


### Bug Fixes

* infer remediation targets from manifest diffs ([#46](https://github.com/MrBoodj011/HawkOps/issues/46)) ([78b807b](https://github.com/MrBoodj011/HawkOps/commit/78b807b074257b8993503b16a57c30ddd1e6af42))
* keep repository onboarding pinned to current HawkOps ([#44](https://github.com/MrBoodj011/HawkOps/issues/44)) ([3ca3f34](https://github.com/MrBoodj011/HawkOps/commit/3ca3f34339e28936934b3256d8e4f5fd1f2a5a04))

## [1.7.0](https://github.com/MrBoodj011/HawkOps/compare/v1.6.2...v1.7.0) (2026-07-18)


### Features

* add guarded autonomous remediation ([#41](https://github.com/MrBoodj011/HawkOps/issues/41)) ([22d89df](https://github.com/MrBoodj011/HawkOps/commit/22d89df8065d8145b065cbdbd3ce8759658df5fa))

## [1.6.2](https://github.com/MrBoodj011/HawkOps/compare/v1.6.1...v1.6.2) (2026-07-18)


### Bug Fixes

* bootstrap HawkOps in public repositories ([69a3e07](https://github.com/MrBoodj011/HawkOps/commit/69a3e07ac62a3933cdcc0174f6021252dcb606dd))
* pin client ID realtime bootstrap ([da1617b](https://github.com/MrBoodj011/HawkOps/commit/da1617b8858ca257e6e5e8ca9ec11fcf581c3767))
* pin public repository bootstrap ([80096f8](https://github.com/MrBoodj011/HawkOps/commit/80096f850bce98c2702753a10c48336df38e076a))
* support HawkOps in public repositories ([899ce69](https://github.com/MrBoodj011/HawkOps/commit/899ce696e8dbac16f6119c9f7ad2b68703866a63))
* use GitHub App client ID in realtime workflows ([8a405d5](https://github.com/MrBoodj011/HawkOps/commit/8a405d5d332b65bb58543705e47220459808e4a3))
* use GitHub App client ID in realtime workflows ([b286310](https://github.com/MrBoodj011/HawkOps/commit/b286310af031577c31f5d3e4fd662439b3ed9566))

## [1.6.1](https://github.com/MrBoodj011/HawkOps/compare/v1.6.0...v1.6.1) (2026-07-18)


### Bug Fixes

* pin the corrected real-time Action ([243e675](https://github.com/MrBoodj011/HawkOps/commit/243e67507efdbc199bd65e7e37dd2aa0a0c66094))
* read GitHub Action inputs correctly ([56950c4](https://github.com/MrBoodj011/HawkOps/commit/56950c47a7180a9fcf1bf37aa1613d5f4d78fa81))
* read real-time Action inputs correctly ([cc51658](https://github.com/MrBoodj011/HawkOps/commit/cc516584da837080c663c9232496c56fbd9228e5))

## [1.6.0](https://github.com/MrBoodj011/HawkOps/compare/v1.5.0...v1.6.0) (2026-07-18)

### Highlights

- Moved HawkOps to a GitHub-only architecture built from Actions, issues, checks,
  pull requests, and short-lived GitHub App tokens.
- Added a reusable, commit-pinned Action for immediate `/hawk` commands and
  dependency pull-request governance.
- Added App-authored PR checks with risk, licences, vulnerabilities, breaking
  changes, dependency impact, test evidence, rollback guidance, and a
  `Safe`, `Review`, or `Blocked` verdict.
- Added guarded remediation, rollback, preview, doctor, freeze, unfreeze,
  retry, cancel, status, explain, and snooze operations.

### Security and supply chain

- Added direct and transitive SPDX analysis, OpenVEX, SLSA provenance, signed
  compliance bundles, tamper-evident audit markers, and licence enforcement.
- Added reachability, OSV, EPSS, exploit evidence, package reputation,
  OpenSSF Scorecard evidence, and semantic breaking-change detection.
- Added CodeQL, Dependabot configuration, installation audits, secret scanning
  with an immutable TruffleHog digest, and exact Action SHA validation.
- Added tenant isolation, repository-scoped policies, emergency controls,
  bounded retries, circuit breaking, rate limiting, and idempotent processing.

### Automation and distribution

- Added canary coverage for npm, Composer/PHP, Docker, GitHub Actions, Python,
  Maven, and NuGet.
- Added bot-authored onboarding pull requests that install policy, SBOM,
  canary, and real-time governance workflows.
- Added organization-owned distribution guidance and a public package-ready
  archive for the HawkOps CLI and reusable Action.
- Kept the five-minute GitHub event worker as an idempotent recovery path
  behind immediate repository-owned workflows.

### Migration notes

- Workflows now require canonical `HAWK_*` Actions variables and secrets.
  Legacy `CYBRENSE_MAINTAINER_*` credential aliases are retired.
- HawkOps now operates entirely inside GitHub and requires no external runtime.
- HawkOps never merges dependency updates unless the configured reviews and
  required checks are green.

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
- Keep dashboard validation strict by rejecting mixed legacy/HawkOps title and
  label combinations.
- Let the targeted apply run migrate a trusted legacy dashboard to HawkOps before
  dependency processing starts.

## 1.4.0 - 2026-07-17

### Added

- Added `/hawk apply` directly on repository dependency dashboards.
- Added a signed GitHub App webhook service that dispatches a targeted HawkOps
  apply run and confirms the request in the dashboard.
- Added hardened systemd and Nginx deployment templates for the webhook.
- Added a repeatable production deployment workflow using a server-side
  restricted SSH command.
- Added authenticated webhook URL and signing-secret configuration during
  deployment.

### Security

- Verify every webhook with its HMAC SHA-256 signature.
- Accept apply commands only on the official open HawkOps dashboard with the
  expected labels.
- Require the commenter to have write, maintain, or admin access to the target
  repository.
- Scope the short-lived installation token to the target repository and the
  private HawkOps repository.

## 1.3.1 - 2026-07-17

### Fixed

- Preserve checked dependency approvals when a legacy Cybrense Maintainer
  dashboard is migrated to HawkOps.
- Reuse or merge legacy dashboards before Renovate runs so a repository never
  keeps two active dependency dashboards after the product rename.

## 1.3.0 - 2026-07-17

### Changed

- Renamed Cybrense Maintainer to HawkOps across the product, workflows, reports,
  ChatOps, documentation, and GitHub identity.
- Added a dedicated HawkOps application icon and updated README artwork.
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
- Kept legacy configuration aliases operational during the HawkOps migration.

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
