# Product roadmap

Hawk ships working automation in small, verifiable releases.
Capabilities are not advertised as complete until they have tests and a live
workflow verification.

## Available now

- Organization-wide Renovate dependency maintenance.
- Bot-authored onboarding for current and future repositories.
- Daily repository health and governance scoring.
- Interactive web dashboard with 90 snapshots of trend history.
- Organization-scoped installation tokens and dashboard data.
- Branch protection, CI, CODEOWNERS, security policy, license, contribution
  guide, and dependency-policy checks.
- Central Renovate policy drift detection.
- Failed, pending, stale, and security-SLA detection.
- SPDX SBOM package and unknown-license inventory.
- Risk-ranked priority queue.
- Markdown, JSON, CSV, and responsive HTML reports.
- Threshold-based Slack notifications.
- Workflow failure alerts and production service monitoring.
- Permission-checked ChatOps for apply, retry, cancel, repository status,
  health refresh, and onboarding dry runs.
- GitHub App permission and installation audits.
- Signed `/hawk apply` end-to-end verification.
- Dependabot, conditional CodeQL, repository hardening automation, and
  mandatory Action SHA pinning where the GitHub plan supports them.
- Automatic changelog, version, tag, and release pull requests.
- Public product, installation, privacy, documentation, and support pages.

## Next platform layer

These capabilities require a persistent service, deployment integration, or
additional organization permissions. They are planned separately so the
scheduled GitHub Actions bot stays least-privileged.

- Repository-side SBOM generation, enforceable license policy, provenance, and
  package-reputation checks.
- CodeQL and secret-scanning correlation.
- CODEOWNERS-based remediation routing and external ticket integrations.
- Deployment canaries and automatic rollback through an approved deployment
  provider.
- Prometheus/OpenTelemetry export and signed compliance reports.
- Extensible policy profiles and third-party scanner plugins.
- GitHub OAuth for private dashboard access instead of network-level access
  control.
- Organization-specific policy profiles and delegated tenant administration.

## Delivery rules

- Every write action starts with a dry run or explicit approval.
- New permissions must be documented and reviewed before use.
- Critical automation paths require tests and a live workflow verification.
- Unknown security visibility is reported as unknown, never as zero.
