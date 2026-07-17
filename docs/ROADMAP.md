# Product roadmap

Hawk ships working automation in small, verifiable releases.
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

## Next improvements

These improvements keep GitHub as the only operator interface and preserve
Hawk's least-privileged design.

- Repository-side SBOM generation, enforceable license policy, provenance, and
  package-reputation checks.
- CodeQL and secret-scanning correlation.
- CODEOWNERS-based remediation routing and external ticket integrations.
- A `/hawk explain <package>` command that summarizes the update, changelog,
  risk, and affected manifests before approval.
- A `/hawk snooze <package> <days>` command with an auditable expiry date.
- Automatic labels and reviewer assignment based on ecosystem, ownership, and
  update risk.
- Merge-queue support after required checks pass and repository policy allows
  it.
- A GitHub issue digest that summarizes weekly risk changes without a separate
  web dashboard.
- Signed compliance report artifacts with provenance and retention policies.
- Extensible policy profiles and third-party scanner plugins.
- Organization-specific policy profiles and delegated tenant administration.
- Webhook delivery metrics published as GitHub job summaries and actionable
  alert issues.
- A sandbox repository used automatically for upgrade canaries before broad
  organization rollout.

## Delivery rules

- Every write action starts with a dry run or explicit approval.
- New permissions must be documented and reviewed before use.
- Critical automation paths require tests and a live workflow verification.
- Unknown security visibility is reported as unknown, never as zero.
