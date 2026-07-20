<p align="center">
  <img src="assets/readme/hero.png" alt="Hawk - security-conscious dependency maintenance and governance automation by Cybrense" width="100%">
</p>

<h1 align="center">Hawk</h1>

<p align="center">
  GitHub-native dependency intelligence, pull-request review, autonomous
  remediation, zero-day response, and trusted ChatOps.
</p>

<p align="center">
  Created and maintained by
  <a href="https://github.com/MrBoodj011"><strong>MrBoodj011</strong></a>,
  a member of the <strong>CBS Team</strong> at
  <a href="https://cybrense.com/">Cybrense IT Services</a>.
</p>

<p align="center">
  <a href="https://github.com/Cybrense-IT-Services/Hawk/actions/workflows/validate.yml">
    <img src="https://github.com/Cybrense-IT-Services/Hawk/actions/workflows/validate.yml/badge.svg" alt="Validation status">
  </a>
  <a href="https://github.com/Cybrense-IT-Services/Hawk/actions/workflows/renovate.yml">
    <img src="https://github.com/Cybrense-IT-Services/Hawk/actions/workflows/renovate.yml/badge.svg" alt="Dependency maintenance status">
  </a>
  <a href="https://github.com/Cybrense-IT-Services/Hawk/actions/workflows/health.yml">
    <img src="https://github.com/Cybrense-IT-Services/Hawk/actions/workflows/health.yml/badge.svg" alt="Organization health status">
  </a>
  <a href="https://www.npmjs.com/package/cybrense-hawk">
    <img src="https://img.shields.io/npm/v/cybrense-hawk?logo=npm&logoColor=white" alt="npm package version">
  </a>
  <a href="https://scorecard.dev/viewer/?uri=github.com/Cybrense-IT-Services/Hawk">
    <img src="https://api.scorecard.dev/projects/github.com/Cybrense-IT-Services/Hawk/badge" alt="OpenSSF Scorecard">
  </a>
  <img src="https://img.shields.io/badge/Node.js-20%2B-339933?logo=nodedotjs&logoColor=white" alt="Node.js 20 or newer">
  <img src="https://img.shields.io/badge/Renovate-powered-1A1F6C?logo=renovatebot&logoColor=white" alt="Powered by Renovate">
  <a href="LICENSE">
    <img src="https://img.shields.io/badge/license-GPL--3.0--or--later-0877FF" alt="GPL-3.0-or-later license">
  </a>
</p>

<p align="center">
  <a href="#quick-start"><strong>Quick start</strong></a>
  |
  <a href="docs/SETUP.md"><strong>Setup guide</strong></a>
  |
  <a href="docs/MIGRATION.md"><strong>Migration</strong></a>
  |
  <a href="docs/MIGRATION_ENGINE.md"><strong>Migration engine</strong></a>
  |
  <a href="docs/DISTRIBUTION.md"><strong>Distribution</strong></a>
  |
  <a href="docs/CROSS_REPOSITORY_COORDINATION.md"><strong>Cross-repo safety</strong></a>
  |
  <a href="docs/PROJECT_MEMORY.md"><strong>Project memory</strong></a>
  |
  <a href="docs/GITHUB_APP_PERMISSIONS.md"><strong>Permissions</strong></a>
  |
  <a href="docs/MULTI_ORGANIZATION_TEST.md"><strong>Multi-org test</strong></a>
  |
  <a href="docs/PRODUCTION_PILOT.md"><strong>P0 pilot</strong></a>
  |
  <a href="docs/THREAT_MODEL.md"><strong>Threat model</strong></a>
  |
  <a href="docs/SECURITY_REVIEW.md"><strong>Security review</strong></a>
  |
  <a href="docs/OPERATIONS.md"><strong>Operations</strong></a>
  |
  <a href="docs/ROADMAP.md"><strong>Roadmap</strong></a>
  |
  <a href="CHANGELOG.md"><strong>Changelog</strong></a>
  |
  <a href="https://cybrense.com/"><strong>Cybrense</strong></a>
</p>

---

## Overview

Hawk is a self-hosted, organization-owned GitHub App built on
the proven [Renovate](https://github.com/renovatebot/renovate) engine. It gives
engineering and security teams one controlled system for dependency updates,
repository governance, code-aware pull-request review, bounded autonomous
remediation, zero-day response, onboarding, and operational commands.

It is designed around four rules:

1. **Short-lived credentials only.** Every workflow exchanges the GitHub App
   private key for a scoped installation token that expires after the job.
2. **Safe automation before broad automation.** Major updates require approval,
   global automerge is disabled, and write operations have dry-run modes.
3. **Unknown is not healthy.** Missing security visibility or repository data
   is reported as unknown instead of being counted as zero.
4. **GitHub-only operations.** Selection, approvals, execution, history, and
   results stay in GitHub issues, Actions, checks, and pull requests.

> Hawk is an automation and policy layer. It does not replace
> GitHub, Renovate, a package registry, or a vulnerability scanner.

## Current verification

| Signal | Status |
| --- | --- |
| Automated tests | Run by the pinned `Validate` workflow |
| Runtime dependency audit | 0 known vulnerabilities |
| GitHub-native commands | Apply, retry, cancel, status, explain, preview, doctor, snooze, freeze, remediate, and rollback |
| Repository Doctor | Read-only architecture, performance, tests, CI, documentation, security, and bounded SBOM package analysis |
| Pull request intelligence | Every PR receives bug, vulnerability, breaking-change, test, permission, secret, and unsafe-code review; dependency PRs also receive Dependabot + OSV, EPSS, CISA KEV, reachability, Scorecard, and licence analysis with an exact Safe/Review required/Blocked verdict |
| Project Memory | Repository-scoped merged-PR history, accepted reviewers, coding conventions, and test commands, learned live from GitHub |
| Zero-day response | Organization SBOM scan, exploit-priority triage, repository-scoped containment, and review-gated emergency PRs |
| Tenant boundary | Explicit organization allowlist, scoped tokens, and tenant-derived encryption |
| Event reliability | App-authored idempotency markers, bounded retries, rate limiting, circuit breaking, and workflow failure alerts |
| Autonomous remediation | Failed-check diagnostics, verified target or stable fallback selection, bounded JavaScript, TypeScript, PHP, Java, C#, Go, Rust, Ruby, and Kotlin source/config fixes, guarded missing-test generation, deterministic multi-ecosystem migrations, bounded failure repair, shell-free npm/Composer adapters, isolated branches, repository tests, and review-gated PRs |
| Production hardening | Deterministic outage, expired-token, replay, rate-limit, partial-rollout, and rollback-failure simulations plus a protected second-organization pilot workflow |
| Security verification | Threat model, immutable-workflow audit, `fast-check` property fuzzing, private vulnerability reporting, and an explicit independent penetration-test gate |
| Release evidence | SPDX, OpenVEX, SLSA provenance, and keyless GitHub OIDC/Sigstore attestations verified with `gh attestation verify` |
| Installation audit | Permission and repository-scope validation |
| GitHub event worker | Immediate repository events with a five-minute idempotent recovery poller |
| Cross-repository safety | Provider-first rollout stages, linked pull requests, dependency-cycle blocking, and post-merge regression guarding |
| Report exports | HTML, Markdown, JSON, and CSV |
| Operator interface | GitHub issues, Actions, checks, and pull requests |

[View the current release](https://github.com/Cybrense-IT-Services/Hawk/releases/latest)
or open the public
[organization health issue](https://github.com/Cybrense-IT-Services/Hawk/issues/1).

### Verification boundaries

- The external `ViperQB/hawk-e2e` fixture passed the protected
  [second-organization pilot](https://github.com/Cybrense-IT-Services/Hawk/actions/runs/29747581778)
  on 2026-07-20. The run verified denied-repository isolation and the
  `status`, `doctor`, `apply`, and `retry` command paths.
- The checked-in benchmark is an engineering baseline, not an independently
  verified comparison.
- No independent penetration test is claimed. The required evidence and retest
  gate are documented in [Independent security review](docs/SECURITY_REVIEW.md).

## GitHub health reporting

Every daily health run and dependency apply run updates one central issue and
publishes a downloadable report artifact. The report ranks repositories by
risk and exposes the reason behind every score.

The GitHub issue and report artifacts include:

- organization health and governance scores;
- a risk-ranked engineering and security queue;
- failed, pending, and stale dependency pull requests;
- critical, high, medium, and low Dependabot alert counts;
- severity-based remediation SLA breaches;
- default-branch protection, CI, CODEOWNERS, and policy coverage;
- central Renovate policy drift;
- SPDX SBOM coverage, package counts, unknown licenses, and blocked license-policy violations;
- repository policy profile, package reputation, and vulnerability priority evidence;
- repository inspection failures and unavailable security visibility;
- direct links to every repository Dependency Dashboard and source workflow run.
- weekly success rate, median repair-time evidence, blocked PRs, rollback rate, and security SLA compliance.

## Capabilities

| Area | What Hawk provides |
| --- | --- |
| Dependency maintenance | npm, Composer/PHP, Docker, GitHub Actions, Python, Maven, NuGet, lockfiles, and every ecosystem supported by Renovate |
| Migration repair | Trusted recipes for React/Next/TypeScript, ESLint, PHP/Composer, Python, Docker, GitHub Actions, and database schemas with exact file and operation allowlists |
| Repository discovery | Automatic coverage of active, non-fork organization repositories |
| Update policy | Repository-scoped strict, balanced, or fast profiles with approval-gated majors |
| Guarded merge queue | Low-risk updates only after canary/CI checks pass and a reviewer approves |
| Security | OSV/Dependabot correlation, EPSS, CISA KEV, bounded language-aware reachability, semantic compatibility, dependency abandonment/takeover/typosquatting/install-script evidence, remediation SLAs, automated zero-day containment, and explicit unknown visibility |
| Governance | Branch protection, CI, CODEOWNERS, security policy, license, central policy checks, per-organization profiles, retention, delegated admins, and isolation tests |
| Supply chain | Direct/transitive SPDX graph, keyless GitHub OIDC/Sigstore SLSA provenance and SBOM attestations, OpenVEX, immutable Action digests, multi-ecosystem canaries, and package research |
| Reporting | Daily health issue, weekly digest, signed compliance bundle, HTML, Markdown, JSON, CSV, and optional Slack alerts |
| Onboarding | Bot-authored pull requests that connect repositories to policy, a secret-free canary, and commit-pinned real-time events |
| ChatOps | Permission-checked apply, retry, cancel, status, explain, preview, full repository doctor, snooze, freeze, remediation, and guarded rollback |
| Pull request checks | Separate App-authored code-review and dependency-intelligence checks with exact-line annotations, risk, licences, vulnerabilities, tests, rollback guidance, and signed audit evidence |
| Repository context | Merged-PR patterns, approved reviewers, CODEOWNERS, coding conventions, and manifest-defined test commands scoped to each repository |
| Decisions | One canonical Safe, Review required, or Blocked verdict with explicit reason codes and a matching GitHub Check conclusion |
| Auto-fix | High-confidence JavaScript, TypeScript, PHP, Java, C#, Go, Rust, Ruby, and Kotlin compiler suggestions, config migrations, and local ESLint fixes, limited to diagnostic files and accepted only after repository tests pass |
| Authentication | Scoped, short-lived GitHub App installation tokens |
| Operations | Installation audits, GitHub workflow monitoring, failure alerts, and signed end-to-end verification |
| Cross-repository coordination | SBOM plus explicit contract graph, ordered rollout campaigns, predecessor gates, and linked GitHub pull requests |
| Post-merge protection | Same-SHA check, status, and deployment monitoring with idempotent, review-gated rollback pull requests |
| Releases | Automated version, changelog, tag, and release pull requests |
| Extensibility | Offline CLI plus analyzer and policy Plugin SDK with capability allowlists, worker isolation, timeouts, and JSON validation |

## Architecture

```mermaid
flowchart LR
    subgraph Entry["Control plane"]
        S["Scheduled workflows"]
        M["Manual workflow dispatch"]
        C["Trusted /hawk command"]
    end

    subgraph Controller["Hawk repository"]
        T["Short-lived GitHub App token"]
        R["Renovate engine"]
        O["Repository onboarding"]
        H["Health and governance reporter"]
    end

    subgraph Targets["Cybrense repositories"]
        D["Dependency dashboards"]
        P["Focused update pull requests"]
        G["Governance and SBOM signals"]
    end

    subgraph Outputs["Operational outputs"]
        I["Central health issue"]
        A["HTML / MD / JSON / CSV artifact"]
        N["Actionable Slack alert"]
    end

    S --> T
    M --> T
    C --> T
    T --> R
    T --> O
    T --> H
    R --> D
    R --> P
    O --> P
    H --> G
    G --> I
    G --> A
    G --> N
```

## Workflow map

| Workflow | Trigger | Purpose | Write behavior |
| --- | --- | --- | --- |
| `validate.yml` | Push and pull request | Validate policy, workflows, tests, and runtime dependencies | None |
| `codeql.yml` | Push, pull request, and schedule | Analyze JavaScript when the repository plan supports CodeQL | Security results only |
| `scorecard.yml` | Push, schedule, protection change, or manual | Publish OpenSSF Scorecard SARIF and evidence | Security results only |
| `benchmark.yml` | Benchmark change or manual | Generate reproducible comparison metrics | Artifact only |
| `onboard.yml` | Monday 03:47 UTC or manual | Open bot-authored policy onboarding pull requests | Dry run or explicit apply |
| `renovate.yml` | Monday 04:17 UTC or manual | Discover repositories and maintain dependencies | Dry run or explicit apply |
| `health.yml` | Daily 06:17 UTC or manual | Refresh organization health and governance intelligence | Central report issue only |
| `weekly-digest.yml` | Monday 07:47 UTC or manual | Publish the weekly digest and signed compliance bundle | Weekly report issue only |
| `impact.yml` | Manual | Rank cross-repository dependency blast radius from SBOMs | Artifact only |
| `cross-repo.yml` | Merge event, schedule, or manual | Reconcile provider-first update campaigns and dispatch only the first incomplete stage | Linked update PRs; never auto-merges |
| `incident.yml` | Manual with protected environment | Freeze affected packages and close trusted risky PRs | Explicit production approval |
| `zero-day.yml` | Every 15 minutes or manual | Detect critical advisories across organization SBOMs, contain confirmed exposure, and dispatch exact-version emergency remediation | Scoped dashboard controls and review-gated PR workflows |
| `provenance.yml` | Release or manual | Produce SPDX, OpenVEX, SLSA, and DSSE evidence | Artifact only |
| `merge-queue.yml` | Every 15 minutes or manual | Merge approved, green, low-risk updates | Guarded squash merge only |
| `remediate.yml` | Trusted ChatOps dispatch | Collect failed-check evidence, select a stable fallback, run guarded npm/Composer changes plus deterministic multi-ecosystem migration repair, rerun repository checks, and open a reviewed PR | Never auto-merges |
| `rollback.yml` | Trusted ChatOps dispatch | Open a reviewed revert PR for a merged dependency update | Never auto-merges |
| `post-merge-guardian.yml` | Trusted dependency merge | Monitor the exact merge commit and dispatch one guarded rollback on regression | Rollback PR only; never auto-merges |
| `chatops.yml` | Trusted issue comment | Dispatch approved operational workflows | Exact commands only |
| `github-events.yml` | Every 5 minutes or manual | Process trusted dashboard commands and review every ready pull request | App-scoped writes only |
| `secret-scan.yml` | Push, pull request, schedule, or manual | Scan verified committed secrets with an immutable scanner image | None |
| `security-audit.yml` | Pull request, push, weekly, or manual | Audit workflow and App-permission policy and fuzz untrusted parser inputs | Evidence artifact only |
| `installation-audit.yml` | Daily or manual | Audit App installations and permissions | Report and alert |
| `e2e-apply.yml` | Manual | Verify status, doctor, apply, and retry through real GitHub dashboard comments and workflows | Test target only |
| `p0-pilot.yml` | Manual with protected environment | Simulate production failures and verify a second-organization installation boundary | Authorized non-production test target only |
| `release.yml` | Push to `main` | Maintain the release pull request and publish releases | Release PR or release |

Concurrency controls prevent overlapping maintenance, onboarding, health, or
ChatOps jobs.

## Quick start

### Requirements

- Node.js 20 or newer
- Docker for local Renovate dry runs
- GitHub CLI authenticated with an organization owner or authorized maintainer
- permission to create and install a GitHub App

### 1. Clone and validate

```bash
git clone https://github.com/Cybrense-IT-Services/Hawk.git
cd Hawk
npm ci
npm run check
```

For local CLI access from the published package:

```bash
npm install --global cybrense-hawk
hawk --help
```

The CLI supports local inspection and operator commands. Organization-wide
automation still requires the GitHub App installation described below.

### 2. Register the GitHub App

```bash
gh auth login
npm run register-app
```

Open the local URL shown in the terminal, review the requested permissions,
create the App, and install it for all approved organization repositories. The
setup wizard writes the App ID and client ID to Actions variables and sends the
private key directly to Actions Secrets. The key is never written to disk.

See [docs/SETUP.md](docs/SETUP.md) for the full registration and manual setup
flow.

### 3. Verify with read-only runs

```bash
gh workflow run onboard.yml --repo Cybrense-IT-Services/Hawk \
  -f mode=dry-run

gh workflow run renovate.yml --repo Cybrense-IT-Services/Hawk \
  -f mode=dry-run \
  -f log_level=info

gh workflow run health.yml --repo Cybrense-IT-Services/Hawk
```

Review the planned repositories, dependency branches, pull requests, and the
generated report before enabling apply mode.

### 4. Enable normal operation

After a clean dry run:

```bash
gh workflow run onboard.yml --repo Cybrense-IT-Services/Hawk \
  -f mode=apply

gh workflow run renovate.yml --repo Cybrense-IT-Services/Hawk \
  -f mode=apply \
  -f log_level=info
```

Scheduled workflows use apply mode only after the GitHub App variables and
secret exist.

## GitHub App permissions

The App requests only the permissions needed for dependency maintenance,
governance inspection, reporting, and bot-authored pull requests.

The complete reviewed permission contract, token boundaries, and audit
procedure are documented in
[docs/GITHUB_APP_PERMISSIONS.md](docs/GITHUB_APP_PERMISSIONS.md).

### Repository permissions

| Permission | Access | Used for |
| --- | --- | --- |
| Administration | Read | Inspect default-branch protection |
| Actions | Read and write | Dispatch approved Hawk workflows and inspect their state |
| Checks | Read and write | Read CI state and maintain update checks |
| Commit statuses | Read and write | Read and publish update status |
| Contents | Read and write | Inspect manifests and create update branches |
| Dependabot alerts | Read | Security severity and SLA reporting |
| Issues | Read and write | Dependency dashboards, health issue, and ChatOps replies |
| Metadata | Read | Repository discovery and identity |
| Pull requests | Read and write | Open and maintain update/onboarding pull requests |
| Workflows | Read and write | Update pinned workflow dependencies |

### Organization permissions

| Permission | Access | Used for |
| --- | --- | --- |
| Members | Read | Trusted organization-member authorization |

The App does not require webhook subscriptions. The central
**Hawk GitHub events** workflow reads trusted issue comments and pull requests
through the GitHub API, then powers dashboard commands, the App-authored
**Hawk PR Reviewer**, and the dependency-focused **Hawk PR Check**.

## ChatOps

Trusted organization members and repository collaborators can operate the
maintainer from an issue comment in this repository.

| Command | Result |
| --- | --- |
| `/hawk status` | Returns the central GitHub health issue and workflow links |
| `/hawk health` | Dispatches a fresh organization health audit |
| `/hawk onboard dry-run` | Inspects onboarding coverage without repository writes |
| `/hawk apply` | Runs approved updates from a repository dependency dashboard |
| `/hawk retry` | Re-runs approved updates after a failed targeted run |
| `/hawk cancel` | Cancels queued or running targeted maintenance |
| `/hawk status` on a repository dashboard | Lists that repository's active update state |
| `/hawk explain <package>` | Explains PR evidence, breaking changes, abandonment, maintainer history, typosquatting, install scripts, reputation, replacement, and risk |
| `/hawk preview <package>` | Shows a read-only package, graph, registry intelligence, and existing-PR preview without creating a branch |
| `/hawk doctor` | Scores architecture, performance, tests, CI, documentation, security, permissions, and a bounded SBOM dependency sample |
| `/hawk snooze <package> <days>` | Pauses one package for 1 to 90 days with an auditable expiry |
| `/hawk unsnooze <package>` | Removes the package pause for the next run |
| `/hawk freeze` / `/hawk unfreeze` | Stops or resumes new dependency branches for that repository |
| `/hawk remediate <PR>` on a repository dashboard | Diagnoses failed checks in an isolated branch, keeps a verified target for bounded source/config repair when evidence supports it or selects a lower-risk npm/Composer fallback, generates guarded public-contract tests, applies deterministic migration repair, reruns repository checks, and opens a review-gated PR only after verification |
| `/hawk rollback <PR>` on a repository dashboard | Opens a guarded rollback PR for a merged Hawk update |
| `/hawk rollback-last` | Finds the latest merged trusted dependency PR and opens the guarded rollback flow |
| `/hawk help` | Lists the accepted commands |

The parser accepts only the documented command grammar. It verifies the exact
repository and the comment author's GitHub association before dispatching a
workflow. Workflow dispatch and App-authored replies use separate scoped
tokens.

The Repository Doctor contract, evidence sources, false-positive controls, and
limits are documented in
[`docs/REPOSITORY_DOCTOR.md`](docs/REPOSITORY_DOCTOR.md).

Repository commands are handled by the scheduled GitHub event workflow. They
work only on an official open Hawk dependency dashboard, require repository
write access, and target the repository containing that dashboard. Check the
updates you want, post `/hawk apply`, and follow Hawk's confirmation.

Exact legacy `Cybrense Maintainer Dashboard` issues remain supported during
migration. The targeted run renames and relabels them as Hawk dashboards before
processing the selected updates.

Administrators can also run **Migrate Hawk dashboards** to upgrade every legacy
dashboard without launching dependency updates. Checked approvals are preserved
and duplicate legacy dashboards are merged safely.

## Repository policy profiles

Onboarding adds `.github/hawk-policy.json` with the `balanced` profile. A
repository can select `strict`, `balanced`, or `fast`, route normal and
security reviewers, and explicitly disable a Dependency Dashboard it does not
use. Hawk validates every field and scopes the resulting Renovate rules to that
repository only.

The canary runs three promotion waves: isolated dependency resolution,
repository lint/test/build checks, and a production review gate. It detects
npm, Composer/PHP, Docker, GitHub Actions, Python, Maven, and NuGet projects.
npm projects also generate an SPDX SBOM and enforce the selected license
profile before the pull request can become merge-queue eligible.

See [docs/POLICY.md](docs/POLICY.md) for the schema and profile matrix.

## Security intelligence

Every ready pull request receives a separate **Hawk PR Reviewer** check. It
reviews the bounded GitHub diff for likely bugs, vulnerable or unsafe code,
breaking public-surface changes, missing test changes, excessive workflow
permissions, and credential-like values. Findings are attached to exact added
lines when GitHub provides a valid textual patch. Secret values are redacted,
an incomplete or binary diff can never be reported as `Safe`, and only
high-confidence critical or high-severity findings block the check.

The Hawk PR Check correlates Dependabot alerts with OSV, EPSS, CISA KEV,
repository reachability traces, semantic API-surface diffs, SPDX policy, and
OpenSSF Scorecard. Missing evidence remains `unknown`; a missing feed is never
reported as a clean result.

Repositories can generate protected evidence files for call-level
reachability, API/database/type compatibility, and private exploit knowledge.
The exact schemas, confidence rules, and trust boundaries are documented in
[docs/INTELLIGENCE.md](docs/INTELLIGENCE.md).

Use the **Cross-repository impact** workflow before a shared-package migration,
and the protected **Hawk incident containment** workflow for an active
dependency incident. Neither path auto-merges changes.

The **Hawk zero-day response** workflow runs every 15 minutes. It queries OSV
for dependencies present in organization SBOMs, enriches CVEs with EPSS and
CISA KEV evidence, and separates confirmed exposure from incomplete evidence.
For a confirmed critical exposure, Hawk closes only trusted obsolete
dependency PRs, records a signed package-scoped containment decision, blocks
vulnerable versions, and dispatches an exact fixed-version emergency
maintenance run when OSV publishes a fix. Emergency PRs still require the
repository's checks and human review; Hawk never auto-merges them.

Set the organization Actions variable `HAWK_ZERO_DAY_AUTO_CONTAIN=false` to
keep scheduled runs in analysis-only mode. `HAWK_KILL_SWITCH=true` stops the
workflow entirely. Manual runs default to `dry-run`, and every run retains its
JSON and Markdown evidence in GitHub Actions for 90 days.

## Local CLI and Plugin SDK

Hawk can inspect portable evidence before a push:

```bash
hawk scan --sbom sbom.spdx.json --offline
hawk impact --input impact.json
hawk research --input package-metadata.json
hawk verify --envelope hawk-provenance.dsse.json \
  --key security/hawk-report-signing-public-key.pub
```

Online scans query OSV. The Plugin SDK supports reviewed in-process plugins and
sandboxed community analyzers or policy plugins with explicit capabilities.
Read [docs/PLUGIN_SDK.md](docs/PLUGIN_SDK.md), the
[organization governance model](docs/GOVERNANCE.md), and the
[public benchmark rules](docs/BENCHMARK.md).

## Reports and notifications

Each health run stores the same audit in several formats:

| Output | Best use |
| --- | --- |
| Central GitHub issue | Daily engineering and security triage |
| Actions job summary | Fast review inside the workflow run |
| `index.html` | Downloadable responsive report artifact |
| `health.md` | Portable human-readable report |
| `health.json` | Integrations and programmatic processing |
| `health.csv` | Spreadsheet analysis and audits |
| `compliance.json` | Dependencies, licences, SBOM, CodeQL, secret-scanning, and canary coverage |
| `compliance-manifest.json` + `.sig` | Ed25519-signed hashes for every file in the bundle |

Verify a downloaded bundle locally with the committed public key:

```bash
REPORT_DIRECTORY=/path/to/unpacked-report npm run verify-report
```

The verifier rejects invalid signatures, modified or missing files, unsafe
manifest paths, duplicate entries, and unsigned extra files.

Hawk also embeds an RS256 signed audit marker in PR assessments and sensitive
ChatOps decisions. Save a GitHub comment as text and verify it with:

```bash
npm run verify-audit -- /path/to/hawk-comment.md
```

Add `HAWK_SLACK_WEBHOOK` as an optional Actions secret to enable
Slack. Healthy runs remain quiet. Notifications are sent only for high-risk
repositories, failed checks, critical/high alerts, SLA breaches, or inspection
errors.

Release archives are signed keylessly by GitHub Actions OIDC through Sigstore.
Consumers verify the source repository and workflow with:

```bash
gh attestation verify hawk-release-evidence.tar.gz \
  --repo Cybrense-IT-Services/Hawk
```

Hawk has no public web dashboard, public event receiver, health endpoint, or
external runtime. GitHub remains the source of truth for approvals, run
history, reports, alerts, commands, and pull requests.

## Operating policy

| Policy | Default |
| --- | --- |
| New package stability window | 3 days |
| Major updates | Dependency Dashboard approval required |
| Normal update grouping | Patch, minor, pin, and digest |
| Global automerge | Disabled |
| Pull request creation | Only after dependency branch checks succeed |
| Guarded merge queue | `risk:low` + passing checks + clean merge + approved review |
| Security / elevated-risk updates | Never entered into the automatic merge queue |
| Pull request stale threshold | 14 days |
| Critical security SLA | 24 hours |
| High security SLA | 72 hours |
| Medium security SLA | 7 days |
| Low security SLA | 30 days |
| Slack behavior | Actionable runs only |

The reusable dependency policy lives in [`default.json`](default.json).

## Repository structure

```text
.
|-- .github/
|   |-- dependabot.yml
|   |-- repository-settings.json
|   `-- workflows/
|       |-- chatops.yml
|       |-- codeql.yml
|       |-- e2e-apply.yml
|       |-- failure-alerts.yml
|       |-- github-events.yml
|       |-- health.yml
|       |-- installation-audit.yml
|       |-- release.yml
|       |-- renovate.yml
|       `-- validate.yml
|-- docs/
|-- scripts/
|-- config.js
|-- default.json
`-- package.json
```

## Local development

Run the complete validation suite:

```bash
npm ci
npm run check
npm audit --omit=dev --audit-level=high
```

Run a read-only Renovate simulation:

```bash
RENOVATE_TOKEN=github_token npm run dry-run
```

Scope the simulation to one or more repositories:

```bash
RENOVATE_TOKEN=github_token \
RENOVATE_REPOSITORIES=Cybrense-IT-Services/CBS_Mail \
npm run dry-run
```

The token is inherited through the environment. It is not written to disk or
included in the Docker command line.

## Installing for another organization

Hawk supports organization-scoped installations. An organization owner installs
the public GitHub App, and the organization configures its GitHub Actions
variables, secrets, repository scope, and allowed organization name. Each run
creates a short-lived token for the selected organization and a separate
central reporting token.

Before enabling writes:

1. review the App permission request and repository selection;
2. add the organization to the workflow allowlist;
3. run the installation audit;
4. run onboarding and Renovate in dry-run mode;
5. run the GitHub-native `/hawk apply` E2E against a test dashboard.

Do not reuse Cybrense credentials, App IDs, installation IDs, Slack webhooks, or
private keys.

Follow the automated isolation checks and live verification procedure in
[docs/MULTI_ORGANIZATION_TEST.md](docs/MULTI_ORGANIZATION_TEST.md) before
approving a new organization for production use.

## Security model

- GitHub App private keys live only in Actions Secrets.
- Installation tokens are short-lived and revoked after each job.
- Workflows declare narrow default permissions.
- GitHub Actions are pinned to immutable commit digests.
- Repository settings restrict Actions to reviewed publishers and enforce SHA
  pinning where the GitHub plan supports it.
- Write workflows support dry-run or explicit apply modes.
- Major dependency updates require human approval.
- Global automerge is disabled.
- Dependency branches run in an isolated, secret-free canary before PR creation.
- Guarded merging requires low-risk labels, green checks, a clean head SHA, and
  an approving review for that exact head commit; security, elevated-risk, and
  stale-approved updates are refused.
- ChatOps uses exact commands and trusted author associations.
- Hawk exposes no public receiver or health route; commands stay inside GitHub.
- Target inspection and central report publication use different tokens.
- Unavailable security visibility is reported as `N/A`, never as zero.
- Every health and weekly compliance artifact is signed with Ed25519 and
  verified before upload.
- Credential and permission changes require maintainer review.

Report vulnerabilities through the repository's private
**Security advisory** flow. Do not open a public issue for credentials, token
handling, repository write access, or dependency execution vulnerabilities.
Read [SECURITY.md](SECURITY.md) before reporting.

## Roadmap

The current platform includes GitHub-only operations, multi-organization
isolation, auditable commands and signed attestations, reachability-aware
vulnerability intelligence, semantic compatibility checks, cross-repository
impact, GitHub-native event idempotency, package research, incident
containment, an offline CLI, a restricted Plugin SDK, keyless release
attestations, versioned benchmark corpus, GitHub-native performance metrics,
and cross-organization governance. Planned work focuses on language-native
evidence producers, independently executed benchmark datasets, and reviewed
external integrations.

Only tested and live-verified capabilities are documented as available. See
[docs/ROADMAP.md](docs/ROADMAP.md) for delivery rules and the complete roadmap.

## Contributing

Contributions are welcome through focused pull requests.

1. Read [CONTRIBUTING.md](CONTRIBUTING.md).
2. Open an issue for major permission or policy changes.
3. Run `npm run check`.
4. Include a dry-run result for behavioral changes.
5. Add tests for report, security, or policy behavior.

Changes to token handling, repository scope, automerge, or App permissions
require explicit maintainer review.

## License and acknowledgements

Hawk is licensed under
[GPL-3.0-or-later](LICENSE). Renovate remains a separate upstream project
governed by its own license and project terms.

Created and maintained by
[MrBoodj011](https://github.com/MrBoodj011), a member of the **CBS Team** at
[Cybrense IT Services](https://cybrense.com/).

Hawk is built using
[Renovate](https://github.com/renovatebot/renovate),
[GitHub Apps](https://docs.github.com/en/apps), and
[GitHub Actions](https://github.com/features/actions).

<p align="center">
  <a href="https://cybrense.com/">
    <img src="assets/hawk.png" alt="Hawk by Cybrense IT Services" width="72">
  </a>
</p>
