<p align="center">
  <img src="assets/readme/hero.png" alt="Hawk - security-conscious dependency maintenance and governance automation by Cybrense" width="100%">
</p>

<h1 align="center">Hawk</h1>

<p align="center">
  Organization-wide dependency maintenance, governance intelligence, security
  SLA tracking, health reporting, and trusted ChatOps.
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
repository governance, security remediation visibility, onboarding, and
operational commands.

It is designed around four rules:

1. **Short-lived credentials only.** Every workflow exchanges the GitHub App
   private key for a scoped installation token that expires after the job.
2. **Safe automation before broad automation.** Major updates require approval,
   global automerge is disabled, and write operations have dry-run modes.
3. **Unknown is not healthy.** Missing security visibility or repository data
   is reported as unknown instead of being counted as zero.
4. **One organization, one operating picture.** Every managed repository is
   summarized in a central, risk-ranked health dashboard.

> Hawk is an automation and policy layer. It does not replace
> GitHub, Renovate, a package registry, or a vulnerability scanner.

## Current verification

| Signal | Status |
| --- | --- |
| Automated tests | 43 passing |
| Runtime dependency audit | 0 known vulnerabilities |
| Signed webhook commands | Apply, retry, cancel, and status |
| Tenant boundary | Explicit organization allowlist |
| Installation audit | Permission and repository-scope validation |
| Production monitor | Every 15 minutes |
| Report exports | HTML, Markdown, JSON, and CSV |
| Web dashboard | Trends, risks, queue, search, and filters |

[View the current release](https://github.com/Cybrense-IT-Services/Hawk/releases/latest),
open the [live Hawk dashboard](https://mail.cybrense.com/hawk/dashboard), or
open the private
[organization health dashboard](https://github.com/Cybrense-IT-Services/Hawk/issues/1).

## Health dashboard

Every daily health run and dependency apply run updates one central issue and
publishes a downloadable report artifact. The report ranks repositories by
risk and exposes the reason behind every score.

<p align="center">
  <img src="assets/readme/dashboard-overview.png" alt="Hawk organization health dashboard showing health, governance, security SLA, SBOM coverage, and a priority queue" width="100%">
</p>

<p align="center">
  <sub>Sanitized product preview generated from the real report UI. Live repository counts and scores change with each run.</sub>
</p>

The dashboard includes:

- organization health and governance scores;
- a risk-ranked engineering and security queue;
- failed, pending, and stale dependency pull requests;
- critical, high, medium, and low Dependabot alert counts;
- severity-based remediation SLA breaches;
- default-branch protection, CI, CODEOWNERS, and policy coverage;
- central Renovate policy drift;
- SPDX SBOM coverage, package counts, and unknown licenses;
- repository inspection failures and unavailable security visibility;
- direct links to every repository dashboard and source workflow run.

## Capabilities

| Area | What Hawk provides |
| --- | --- |
| Dependency maintenance | npm, Docker, GitHub Actions, lockfiles, and every ecosystem supported by Renovate |
| Repository discovery | Automatic coverage of active, non-fork organization repositories |
| Update policy | Grouped patch/minor updates, approval-gated majors, and a three-day release stability window |
| Guarded automerge | Monthly lockfiles and immutable GitHub Action digests only after checks pass |
| Security | Vulnerability prioritization, severity counts, remediation SLAs, and explicit unknown visibility |
| Governance | Branch protection, CI, CODEOWNERS, security policy, license, contribution guide, and central policy checks |
| Supply chain | Immutable Action digests, SPDX SBOM inventory, and unclassified-license reporting |
| Reporting | Central issue, live trend dashboard, Actions summary, HTML, Markdown, JSON, CSV, and optional Slack alerts |
| Onboarding | Bot-authored pull requests that connect repositories to the shared policy |
| ChatOps | Permission-checked apply, retry, cancel, and status commands from trusted dashboards |
| Authentication | Scoped, short-lived GitHub App installation tokens |
| Operations | Installation audits, production monitoring, failure alerts, and signed end-to-end verification |
| Releases | Automated version, changelog, tag, and release pull requests |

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
| `onboard.yml` | Monday 03:47 UTC or manual | Open bot-authored policy onboarding pull requests | Dry run or explicit apply |
| `renovate.yml` | Monday 04:17 UTC or manual | Discover repositories and maintain dependencies | Dry run or explicit apply |
| `health.yml` | Daily 06:17 UTC or manual | Refresh organization health and governance intelligence | Central report issue only |
| `chatops.yml` | Trusted issue comment | Dispatch approved operational workflows | Exact commands only |
| `monitor.yml` | Every 15 minutes | Verify the production Hawk service | Alert on failure |
| `installation-audit.yml` | Daily or manual | Audit App installations and permissions | Report and alert |
| `e2e-apply.yml` | Manual or scheduled | Verify the complete signed apply path | Test target only |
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

### Repository permissions

| Permission | Access | Used for |
| --- | --- | --- |
| Actions | Read | Inspect targeted workflow state and complete E2E verification |
| Administration | Read | Inspect default-branch protection |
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

Subscribe to **Issue comment**. Scheduled runs still operate independently, but
the signed webhook subscription powers repository dashboard commands.

## ChatOps

Trusted organization members and repository collaborators can operate the
maintainer from an issue comment in this repository.

| Command | Result |
| --- | --- |
| `/hawk status` | Returns the central dashboard and workflow links |
| `/hawk health` | Dispatches a fresh organization health audit |
| `/hawk onboard dry-run` | Inspects onboarding coverage without repository writes |
| `/hawk apply` | Runs approved updates from a repository dependency dashboard |
| `/hawk retry` | Re-runs approved updates after a failed targeted run |
| `/hawk cancel` | Cancels queued or running targeted maintenance |
| `/hawk status` on a repository dashboard | Lists that repository's active update state |
| `/hawk help` | Lists the accepted commands |

The parser accepts only the documented command grammar. It verifies the exact
repository and the comment author's GitHub association before dispatching a
workflow. Workflow dispatch and App-authored replies use separate scoped
tokens.

Repository commands are handled by the signed GitHub App webhook. They work
only on an official open Hawk dependency dashboard, require repository write
access, and target the repository containing that dashboard. Check the updates
you want, post `/hawk apply`, and follow Hawk's confirmation.

Exact legacy `Cybrense Maintainer Dashboard` issues remain supported during
migration. The targeted run renames and relabels them as Hawk dashboards before
processing the selected updates.

Administrators can also run **Migrate Hawk dashboards** to upgrade every legacy
dashboard without launching dependency updates. Checked approvals are preserved
and duplicate legacy dashboards are merged safely.

## Reports and notifications

Each health run stores the same audit in several formats:

| Output | Best use |
| --- | --- |
| Central GitHub issue | Daily engineering and security triage |
| Actions job summary | Fast review inside the workflow run |
| `index.html` | Responsive visual dashboard |
| `health.md` | Portable human-readable report |
| `health.json` | Integrations and programmatic processing |
| `health.csv` | Spreadsheet analysis and audits |

Add `HAWK_SLACK_WEBHOOK` as an optional Actions secret to enable
Slack. Healthy runs remain quiet. Notifications are sent only for high-risk
repositories, failed checks, critical/high alerts, SLA breaches, or inspection
errors.

The live dashboard stores the latest 90 snapshots and exposes organization
trends, risk filters, an attention queue, and repository-level health. Snapshot
writes require `HAWK_DASHBOARD_TOKEN`, and every snapshot is restricted to the
configured organization allowlist.

## Operating policy

| Policy | Default |
| --- | --- |
| New package stability window | 3 days |
| Major updates | Dependency Dashboard approval required |
| Normal update grouping | Patch, minor, pin, and digest |
| Global automerge | Disabled |
| Guarded automerge | Monthly lockfiles and pinned Action digests after passing checks |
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
|       |-- deploy-webhook.yml
|       |-- e2e-apply.yml
|       |-- failure-alerts.yml
|       |-- health.yml
|       |-- installation-audit.yml
|       |-- monitor.yml
|       |-- release.yml
|       |-- renovate.yml
|       `-- validate.yml
|-- deploy/
|-- docs/
|-- scripts/
|-- site/
|   |-- dashboard.html
|   |-- index.html
|   |-- privacy.html
|   `-- support.html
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
the public GitHub App, and the platform operator adds the exact organization
name to `HAWK_ALLOWED_ORGANIZATIONS`. Each run creates a short-lived token for
the selected organization and a separate central reporting token.

Before enabling writes:

1. review the App permission request and repository selection;
2. add the organization to the service allowlist;
3. run the installation audit;
4. run onboarding and Renovate in dry-run mode;
5. run the signed `/hawk apply` E2E against a test dashboard.

Do not reuse Cybrense credentials, App IDs, installation IDs, Slack webhooks, or
private keys.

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
- ChatOps uses exact commands and trusted author associations.
- Dashboard snapshots are authenticated and tenant-scoped.
- Target inspection and central report publication use different tokens.
- Unavailable security visibility is reported as `N/A`, never as zero.
- Credential and permission changes require maintainer review.

Report vulnerabilities through the repository's private
**Security advisory** flow. Do not open a public issue for credentials, token
handling, repository write access, or dependency execution vulnerabilities.
Read [SECURITY.md](SECURITY.md) before reporting.

## Roadmap

The current platform includes the persistent web service, historical dashboard,
multi-organization isolation, command webhook, monitoring, and installation
auditing. Planned work focuses on GitHub OAuth for private dashboard access,
repository-side SBOM generation, policy profiles, external ticket routing,
deployment canaries, telemetry, and signed compliance exports.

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

Built by [Cybrense IT Services](https://cybrense.com/) using
[Renovate](https://github.com/renovatebot/renovate),
[GitHub Apps](https://docs.github.com/en/apps), and
[GitHub Actions](https://github.com/features/actions).

<p align="center">
  <a href="https://cybrense.com/">
    <img src="assets/hawk.png" alt="Hawk by Cybrense IT Services" width="72">
  </a>
</p>
