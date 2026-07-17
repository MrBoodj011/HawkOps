# Product roadmap

Cybrense Maintainer ships working automation in small, verifiable releases.
Capabilities are not advertised as complete until they have tests and a live
workflow verification.

## Available now

- Organization-wide Renovate dependency maintenance.
- Bot-authored onboarding for current and future repositories.
- Daily repository health and governance scoring.
- Branch protection, CI, CODEOWNERS, security policy, license, contribution
  guide, and dependency-policy checks.
- Central Renovate policy drift detection.
- Failed, pending, stale, and security-SLA detection.
- SPDX SBOM package and unknown-license inventory.
- Risk-ranked priority queue.
- Markdown, JSON, CSV, and responsive HTML reports.
- Threshold-based Slack notifications.
- Permission-checked ChatOps for status, health refresh, and onboarding dry
  runs.

## Next platform layer

These capabilities require a persistent service, deployment integration, or
additional organization permissions. They are planned separately so the
scheduled GitHub Actions bot stays least-privileged.

- Historical trend storage and interactive web dashboard.
- Multi-organization installation and tenant isolation.
- Repository-side SBOM generation, enforceable license policy, provenance, and
  package-reputation checks.
- CodeQL and secret-scanning correlation.
- CODEOWNERS-based remediation routing and external ticket integrations.
- Deployment canaries and automatic rollback through an approved deployment
  provider.
- Prometheus/OpenTelemetry export and signed compliance reports.
- Extensible policy profiles and third-party scanner plugins.

## Delivery rules

- Every write action starts with a dry run or explicit approval.
- New permissions must be documented and reviewed before use.
- Critical automation paths require tests and a live workflow verification.
- Unknown security visibility is reported as unknown, never as zero.
