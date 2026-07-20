<p align="center">
  <img src="assets/hawk.png" alt="HawkOps" width="156">
</p>

<h1 align="center">HawkOps</h1>

<p align="center">
  <strong>GitHub-native dependency intelligence and autonomous remediation.</strong>
</p>

<p align="center">
  HawkOps reviews dependency risk, coordinates safe updates, repairs failed
  migrations, and keeps every decision inside GitHub.
</p>

<p align="center">
  <a href="https://github.com/MrBoodj011/HawkOps/actions/workflows/validate.yml">
    <img src="https://github.com/MrBoodj011/HawkOps/actions/workflows/validate.yml/badge.svg" alt="Validate">
  </a>
  <a href="https://github.com/MrBoodj011/HawkOps/actions/workflows/security-audit.yml">
    <img src="https://github.com/MrBoodj011/HawkOps/actions/workflows/security-audit.yml/badge.svg" alt="Security audit">
  </a>
  <a href="https://github.com/MrBoodj011/HawkOps/actions/workflows/oss-security.yml">
    <img src="https://github.com/MrBoodj011/HawkOps/actions/workflows/oss-security.yml/badge.svg" alt="Open-source security">
  </a>
  <a href="https://www.npmjs.com/package/cybrense-hawk">
    <img src="https://img.shields.io/npm/v/cybrense-hawk?logo=npm&logoColor=white" alt="npm version">
  </a>
  <img src="https://img.shields.io/badge/Node.js-20%2B-339933?logo=nodedotjs&logoColor=white" alt="Node.js 20+">
  <a href="LICENSE">
    <img src="https://img.shields.io/badge/license-GPL--3.0--or--later-0969DA" alt="GPL-3.0-or-later">
  </a>
</p>

<p align="center">
  <a href="#quick-start">Quick start</a>
  &nbsp;&bull;&nbsp;
  <a href="#chatops">Commands</a>
  &nbsp;&bull;&nbsp;
  <a href="docs/FREE_CI.md">Zero-cost CI</a>
  &nbsp;&bull;&nbsp;
  <a href="docs/SETUP.md">Setup</a>
  &nbsp;&bull;&nbsp;
  <a href="docs/OPERATIONS.md">Operations</a>
  &nbsp;&bull;&nbsp;
  <a href="SECURITY.md">Security</a>
  &nbsp;&bull;&nbsp;
  <a href="CHANGELOG.md">Changelog</a>
</p>

---

## Why HawkOps

Dependency maintenance is rarely just a version bump. An update can change an
API, break a build, introduce a licence conflict, expose a vulnerable path, or
require coordinated changes across several repositories.

HawkOps turns that work into one reviewable GitHub workflow:

| Intelligence | Automation | Governance |
| --- | --- | --- |
| Vulnerability, exploit, licence, reachability, reputation, and compatibility evidence | Update PRs, bounded repair loops, migration recipes, test generation, and guarded rollback | Short-lived App tokens, policy profiles, approval gates, signed evidence, and auditable decisions |

HawkOps is built on the proven
[Renovate](https://github.com/renovatebot/renovate) engine and adds a
GitHub-native control plane for security, remediation, and organization-wide
coordination.

> HawkOps is an automation and policy layer. It does not replace GitHub,
> package registries, CI, or a dedicated vulnerability scanner.

## How it works

```mermaid
flowchart LR
    A["GitHub events and schedules"] --> B["Scoped GitHub App token"]
    B --> C["Dependency and repository analysis"]
    C --> D{"Decision"}
    D -->|Safe| E["Verified update PR"]
    D -->|Review required| F["Evidence and reviewer gate"]
    D -->|Blocked| G["Containment and remediation plan"]
    E --> H["CI and canary"]
    F --> H
    H -->|Green| I["Human-approved merge"]
    H -->|Failed| J["Bounded repair loop"]
    J --> H
    I --> K["Post-merge guardian"]
    K -->|Regression| L["Rollback PR"]
```

1. HawkOps discovers repository and dependency changes.
2. It collects security, compatibility, policy, and repository evidence.
3. It publishes one clear verdict: **Safe**, **Review required**, or
   **Blocked**.
4. Approved changes run through repository CI and a bounded repair loop.
5. Nothing merges without the configured GitHub checks and review policy.

## Core capabilities

| Area | What HawkOps does |
| --- | --- |
| Dependency intelligence | Correlates Dependabot, OSV, EPSS, CISA KEV, reachability, package reputation, licence policy, and OpenSSF signals |
| PR review | Detects likely bugs, unsafe code, secrets, excessive permissions, breaking changes, and missing tests |
| Autonomous remediation | Reads failed checks, applies bounded source or configuration repairs, refreshes lockfiles, reruns tests, and updates the PR |
| Migration engine | Applies reviewed recipes for JavaScript, TypeScript, React, Next.js, ESLint, PHP, Python, Docker, GitHub Actions, and database schemas |
| Multi-ecosystem coverage | Supports npm, Composer, Docker, GitHub Actions, Python, Maven, NuGet, and Renovate-compatible ecosystems |
| Zero-day response | Finds affected repositories, ranks exposure, contains confirmed risk, and opens review-gated emergency updates |
| Cross-repository coordination | Orders provider and consumer changes, links dependent PRs, and blocks unsafe rollout cycles |
| Repository Doctor | Reviews architecture, tests, CI, documentation, policy, permissions, and security posture |
| Supply-chain evidence | Produces SPDX, OpenVEX, SLSA provenance, attestations, and signed audit records |
| Post-merge protection | Watches the exact merged revision and opens a guarded rollback PR when a regression is confirmed |

## Security model

HawkOps is deliberately conservative:

- installation tokens are scoped and short-lived;
- GitHub Actions are pinned to immutable commit digests;
- global automerge is disabled;
- major and elevated-risk updates require approval;
- missing evidence is reported as `unknown`, never as a clean result;
- repair attempts are file-scoped, bounded, and accepted only after tests pass;
- commands use an exact grammar and verify the author association;
- cross-repository rollouts are ordered and review-gated;
- every sensitive decision carries evidence and a rollback plan;
- regular automation runs on repository-scoped, one-job ephemeral
  self-hosted runners;
- no external dashboard, event receiver, or runtime is required.

GitHub issues, checks, Actions, and pull requests remain the source of truth.

## Zero-cost private CI

HawkOps keeps routine automation on a disposable JIT runner labelled
`self-hosted`, `linux`, `x64`, and `hawkops`. This avoids GitHub-hosted runner
charges for tests, security scans, ChatOps, remediation, reports, and release
coordination. Each runner accepts one job, deregisters, and has its workspace
deleted before another job can start.

Private-repository CodeQL is replaced by digest-pinned Semgrep, OSV-Scanner,
Trivy, Gitleaks, and TruffleHog gates. The npm trusted-publishing workflow is
the only GitHub-hosted job because npm does not currently accept GitHub
self-hosted runners for OIDC publishing. A GitHub Actions budget of **USD 0**
ensures that an exhausted allowance stops publication instead of creating an
overage charge.

This design eliminates GitHub Actions spend when an existing runner machine is
used. The machine itself still has its normal hardware, electricity, network,
or hosting cost. Read [Zero-cost private CI](docs/FREE_CI.md) and the
[ephemeral runner runbook](docs/EPHEMERAL_RUNNER.md) before enabling it.

## GitHub-only operating model

HawkOps does not depend on an external dashboard or long-running public
service. Operators approve work in issues, trigger it through ChatOps or
workflow dispatch, inspect evidence in checks and Actions, and review every
code change in pull requests.

This keeps authorization, history, evidence, and rollback state beside the
repositories they govern. See [Distribution](docs/DISTRIBUTION.md) for the
reusable GitHub-only installation model.

## Quick start

### Requirements

- Node.js 20 or newer
- a Linux x64 ephemeral GitHub Actions runner controller for the `hawkops`
  label
- Docker Engine available to the runner account
- GitHub CLI authenticated as an authorized maintainer
- Docker for local Renovate dry runs
- permission to create or install a GitHub App

### 1. Clone and validate

```bash
gh repo clone MrBoodj011/HawkOps
cd HawkOps
npm ci
npm run check
```

### 2. Install the CLI

```bash
npm install --global cybrense-hawk
hawk --help
```

The CLI supports local inspection and evidence verification. Organization-wide
automation additionally requires the GitHub App.

### 3. Register or configure the GitHub App

```bash
npm run register-app
```

Review the requested permissions, install the App only on approved
repositories, and store the App ID and private key in GitHub Actions variables
and secrets. The guided setup never writes the private key to the repository.

Follow the complete [setup guide](docs/SETUP.md) before enabling write mode.

### 4. Run read-only verification

```bash
gh workflow run onboard.yml --repo MrBoodj011/HawkOps -f mode=dry-run

gh workflow run renovate.yml --repo MrBoodj011/HawkOps \
  -f mode=dry-run \
  -f log_level=info

gh workflow run health.yml --repo MrBoodj011/HawkOps
```

Review the planned scope, generated evidence, and repository selection before
running apply mode.

## ChatOps

Trusted repository collaborators operate HawkOps from GitHub issue comments.

| Command | Purpose |
| --- | --- |
| `/hawk status` | Show the current repository or organization state |
| `/hawk health` | Run a fresh organization health audit |
| `/hawk apply` | Apply checked updates from a dependency dashboard |
| `/hawk retry` | Retry a failed targeted update |
| `/hawk cancel` | Cancel queued or running maintenance |
| `/hawk explain <package>` | Explain risk, compatibility, reputation, and replacement evidence |
| `/hawk preview <package>` | Preview a package update without creating a branch |
| `/hawk doctor` | Run a full repository architecture and security review |
| `/hawk snooze <package> <days>` | Pause one package update for 1 to 90 days |
| `/hawk unsnooze <package>` | Remove a package pause |
| `/hawk freeze` | Stop new dependency branches for the repository |
| `/hawk unfreeze` | Resume dependency maintenance |
| `/hawk remediate <PR>` | Diagnose a failed dependency PR and run bounded repair |
| `/hawk rollback <PR>` | Open a guarded rollback PR |
| `/hawk rollback-last` | Roll back the latest merged trusted dependency update |
| `/hawk help` | List accepted commands |

Commands are permission-checked, repository-scoped, idempotent, and recorded in
GitHub.

## GitHub-native workflows

| Workflow | Purpose |
| --- | --- |
| `validate.yml` | Validate source, policy, workflows, tests, and dependencies |
| `oss-security.yml` | Run Semgrep, OSV, Trivy, and Gitleaks without private CodeQL |
| `security-audit.yml` | Audit workflow trust, App permissions, and parser safety |
| `runner-doctor.yml` | Verify the dedicated self-hosted runner and Docker isolation |
| `renovate.yml` | Discover repositories and maintain dependencies |
| `onboard.yml` | Connect repositories to central HawkOps policy |
| `github-events.yml` | Process trusted commands and review ready PRs |
| `health.yml` | Publish repository and organization health evidence |
| `zero-day.yml` | Detect and contain critical dependency exposure |
| `remediate.yml` | Diagnose failed checks and open a repaired PR |
| `cross-repo.yml` | Coordinate ordered multi-repository rollouts |
| `post-merge-guardian.yml` | Detect regressions after merge |
| `rollback.yml` | Open a review-gated revert PR |
| `provenance.yml` | Build SPDX, OpenVEX, SLSA, and attestation evidence |
| `release.yml` | Maintain release PRs, tags, notes, and package publication |
| `npm-publish.yml` | Publish through npm OIDC on the single GitHub-hosted job |

Write-capable workflows use concurrency controls, repository allowlists, and
explicit dry-run or approval gates.

## Local CLI

```bash
# Analyze an SBOM without network access
hawk scan --sbom sbom.spdx.json --offline

# Calculate cross-repository impact
hawk impact --input impact.json

# Inspect package reputation and risk
hawk research --input package-metadata.json

# Verify signed HawkOps evidence
hawk verify \
  --envelope hawk-provenance.dsse.json \
  --key security/hawk-report-signing-public-key.pub
```

Online scans can query OSV. Community analyzers and policy extensions run
through the capability-limited [Plugin SDK](docs/PLUGIN_SDK.md).

## Repository policy

Repositories can use `strict`, `balanced`, or `fast` profiles through
`.github/hawk-policy.json`. Profiles control:

- update grouping and stability windows;
- licence and vulnerability thresholds;
- normal and security reviewers;
- canary commands and required checks;
- package pauses and blocked registries;
- merge-queue eligibility.

Read [Policy profiles](docs/POLICY.md) for the schema and examples.

## Project structure

```text
.
|-- .github/workflows/   # GitHub-native automation
|-- assets/              # Product identity
|-- benchmarks/          # Reproducible benchmark corpus
|-- docs/                # Operator and security documentation
|-- examples/            # Integration examples
|-- governance/          # Organization policy and controls
|-- scripts/             # Runtime, CLI, reports, and tests
|-- sdk/                 # Analyzer and policy Plugin SDK
|-- security/            # Verification keys and security evidence
|-- action.yml           # Reusable GitHub Action
|-- config.js            # Renovate runtime configuration
|-- default.json         # Shared dependency policy
`-- package.json
```

## Development

Run the complete local gate:

```bash
npm ci
npm run check
npm audit --omit=dev --audit-level=high
```

Run a read-only Renovate simulation:

```bash
RENOVATE_TOKEN=github_token npm run dry-run
```

Scope it to selected repositories:

```bash
RENOVATE_TOKEN=github_token \
RENOVATE_REPOSITORIES=Cybrense-IT-Services/CBS_Mail \
npm run dry-run
```

Never commit tokens, private keys, installation IDs, or generated credentials.

## Documentation

| Guide | Scope |
| --- | --- |
| [Setup](docs/SETUP.md) | GitHub App registration, secrets, and first dry run |
| [Zero-cost private CI](docs/FREE_CI.md) | Self-hosted runner, open-source scans, budget guardrails, and npm publishing |
| [Ephemeral runner](docs/EPHEMERAL_RUNNER.md) | One-job JIT runner controller, isolation, rotation, and verification |
| [Migration](docs/MIGRATION.md) | Upgrade paths and legacy dashboard compatibility |
| [Operations](docs/OPERATIONS.md) | Scheduling, incidents, retries, and recovery |
| [Distribution](docs/DISTRIBUTION.md) | GitHub-only installation and package distribution |
| [Permissions](docs/GITHUB_APP_PERMISSIONS.md) | Reviewed GitHub App permission contract |
| [Policy](docs/POLICY.md) | Repository profiles and enforcement |
| [Intelligence](docs/INTELLIGENCE.md) | Risk evidence, confidence, and verdict rules |
| [Migration engine](docs/MIGRATION_ENGINE.md) | Supported repair and migration recipes |
| [Multi-organization verification](docs/MULTI_ORGANIZATION_TEST.md) | Tenant isolation and onboarding checks |
| [Production pilot](docs/PRODUCTION_PILOT.md) | Protected external pilot and failure simulation |
| [Repository Doctor](docs/REPOSITORY_DOCTOR.md) | Architecture and security review contract |
| [Cross-repository coordination](docs/CROSS_REPOSITORY_COORDINATION.md) | Ordered rollout and rollback safety |
| [Project Memory](docs/PROJECT_MEMORY.md) | Repository-scoped learned conventions |
| [Threat model](docs/THREAT_MODEL.md) | Trust boundaries and attack analysis |
| [Security review](docs/SECURITY_REVIEW.md) | Verification evidence and external review gate |
| [Roadmap](docs/ROADMAP.md) | Delivery rules and planned work |

## Security

Report vulnerabilities through the repository's private **Security advisory**
flow. Do not open a public issue for credentials, token handling, repository
write access, or dependency execution vulnerabilities.

Read [SECURITY.md](SECURITY.md) and the
[threat model](docs/THREAT_MODEL.md) before reporting.

## Ownership

HawkOps is created and maintained by
[MrBoodj011](https://github.com/MrBoodj011), a member of the **CBS Team** at
[Cybrense IT Services](https://cybrense.com/).

The project is licensed under
[GPL-3.0-or-later](LICENSE). Renovate remains a separate upstream project under
its own licence and project terms.

<p align="center">
  <strong>Review the evidence. Control the change. Ship with confidence.</strong>
</p>
