# Product roadmap

HawkOps ships working automation in small, verifiable releases.
Capabilities are not advertised as complete until they have tests and a live
workflow verification.

## Available now

- Organization-wide Renovate dependency maintenance.
- Bot-authored onboarding for current and future repositories.
- Daily repository health and governance scoring.
- GitHub-only operator experience through issues, Actions, checks, and pull
  requests.
- Organization-scoped installation tokens and signed repository commands.
- Branch protection, CI, CODEOWNERS, security policy, license, contribution
  guide, and dependency-policy checks.
- Central Renovate policy drift detection.
- Failed, pending, stale, and security-SLA detection.
- SPDX SBOM generation, package inventory, and enforceable license profiles.
- Risk-ranked priority queue.
- Markdown, JSON, CSV, and responsive HTML reports.
- Threshold-based Slack notifications.
- Workflow failure alerts and GitHub-native event monitoring.
- Permission-checked ChatOps for apply, retry, cancel, repository status,
  health refresh, and onboarding dry runs.
- Package risk explanations with `/hawk explain <package>`.
- Auditable package pauses with `/hawk snooze <package> <days>` and
  `/hawk unsnooze <package>`.
- Automatic low/moderate/high/critical risk labels, numeric scores, and
  CODEOWNERS routing.
- Secret-free sandbox, staging, and production-review canary waves.
- Weekly GitHub digest issues and Ed25519-signed compliance bundles.
- Guarded low-risk merge queue requiring green checks and approval.
- GitHub App permission and installation audits.
- GitHub-native `/hawk apply` end-to-end verification.
- Dependabot, digest-pinned open-source security scanning, repository
  hardening automation, and mandatory Action SHA pinning.
- Automatic changelog, version, tag, and release pull requests.
- Strict, balanced, and fast repository policy profiles.
- Package reputation evidence and vulnerability priority scoring.
- Guarded dependency remediation and rollback ChatOps commands.
- Command processing and failure telemetry in GitHub Actions summaries.
- App-authored HawkOps PR Check with exact Safe, Review required, or Blocked verdicts.
- Direct and transitive SPDX dependency graph analysis.
- Multi-ecosystem canaries for npm, Composer/PHP, Docker, GitHub Actions,
  Python, Maven, and NuGet.
- Intelligent stable fallback planning for failed dependency updates.
- `/hawk doctor`, `/hawk preview`, repository freeze, rollback-last, and
  secure global emergency controls.
- RS256 signed, independently verifiable decision audit markers.
- Dependabot and OSV vulnerability correlation with EPSS probability, CISA KEV
  evidence, repository reachability traces, and explicit unknown states.
- Semantic compatibility checks for generated API, database, type, Docker, and
  environment surfaces.
- OpenSSF Scorecard workflow and line-level GitHub check annotations.
- SLSA v1 provenance, SPDX SBOM, OpenVEX, and Ed25519 DSSE verification.
- Cross-repository SBOM impact ranking with explicit inspection errors.
- Provider-first cross-repository rollout campaigns with linked PRs,
  predecessor gates, and dependency-cycle blocking.
- Post-merge check, status, and deployment monitoring with idempotent guarded
  rollback pull requests.
- App-authored idempotency markers, bounded retries, circuit breaking, rate
  limiting, manual workflow replay, and actionable failure issues.
- Per-organization encrypted tenant envelopes and strict organization
  allowlists.
- Policy-as-code for packages, registries, risk, reachability, Scorecard,
  reviewers, maintenance windows, and incident freeze.
- Local offline CLI, restricted Plugin SDK, package security research mode,
  reproducible synthetic benchmark, and protected incident containment.
- Bounded language-aware call traces for JavaScript, TypeScript, Python, PHP,
  Java, C#, Go, Rust, Ruby, and Kotlin with explicit unknown evidence.
- Diagnostic-directed native repair adapters for Java, C#, Go, Rust, Ruby, and
  Kotlin in addition to the existing JavaScript, TypeScript, and PHP controls.
- Deterministic production-failure simulation for outages, token expiry,
  duplicate events, rate limits, partial rollout, and rollback failure.
- Protected second-organization P0 pilot workflow with a denied-repository
  isolation assertion.
- Repository-native threat model, immutable-workflow audit, App-permission
  drift detection, and pinned `fast-check` property fuzzing.
- Least-privilege separation between target-repository App tokens and the
  HawkOps-only control token used for workflow dispatch.
- Private vulnerability reporting and a protected external-pilot approval
  environment.
- Repository-scoped JIT runners that accept one job and discard their complete
  workspace after deregistration.
- GitHub-native operational SLO evidence for success rate, queue delay,
  duration, merge lead time, and stalled workflows.
- Cryptographic final-state digests on autonomous remediation evidence and
  tag/manifest/lockfile/changelog release-integrity gates.
- Adversarial regression tests for workflow injection, mutable Actions, broad
  permissions, and credential-shaped files.

## Next improvements

These improvements keep GitHub as the only operator interface and preserve
HawkOps's least-privileged design.

- Compiler or AST-backed whole-program reachability for each supported
  ecosystem.
- Queue-backed runner autoscaling beyond a single controller host.
- Independent GitHub App penetration test and published remediation summary.
- Recorded live second-organization pilot evidence for each production release.
- Independently maintained public benchmark corpora with redacted production
  evidence.
- Independent execution and review of the versioned public benchmark corpus.
- External ticket and SIEM plugins through reviewed sandbox capabilities.
- Hardware-backed signing only where GitHub OIDC/Sigstore is unavailable.

## Delivery rules

- Every write action starts with a dry run or explicit approval.
- New permissions must be documented and reviewed before use.
- Critical automation paths require tests and a live workflow verification.
- Unknown security visibility is reported as unknown, never as zero.
