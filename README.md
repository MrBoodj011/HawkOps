<p align="center">
  <img src="assets/cybrense-maintainer.png" alt="Cybrense Maintainer" width="128">
</p>

<h1 align="center">Cybrense Maintainer</h1>

<p align="center">
  Branded, security-conscious dependency automation for Cybrense repositories.
</p>

<p align="center">
  <a href="https://github.com/Cybrense-IT-Services/cybrense-maintainer/actions/workflows/validate.yml">
    <img src="https://github.com/Cybrense-IT-Services/cybrense-maintainer/actions/workflows/validate.yml/badge.svg" alt="Validate">
  </a>
  <a href="https://github.com/Cybrense-IT-Services/cybrense-maintainer/actions/workflows/renovate.yml">
    <img src="https://github.com/Cybrense-IT-Services/cybrense-maintainer/actions/workflows/renovate.yml/badge.svg" alt="Maintainer">
  </a>
  <a href="https://github.com/Cybrense-IT-Services/cybrense-maintainer/actions/workflows/health.yml">
    <img src="https://github.com/Cybrense-IT-Services/cybrense-maintainer/actions/workflows/health.yml/badge.svg" alt="Organization health">
  </a>
</p>

## At a glance

| Capability | Policy |
| --- | --- |
| Repository coverage | All active, non-fork Cybrense repositories |
| Normal schedule | Monday at 04:17 UTC |
| Major updates | Explicit Dependency Dashboard approval |
| Low-risk automerge | Lockfiles and pinned Action digests, only after checks pass |
| Release stability | Three-day minimum release age |
| Security remediation | Vulnerability alerts prioritized |
| Authentication | Short-lived GitHub App installation token |
| Reporting | Daily risk/governance score, HTML/CSV/JSON, priority queue, smart Slack |
| Operations | Secure `/cybrense` ChatOps commands |

## What it does

Cybrense Maintainer is a private, organization-owned GitHub App powered by the
proven Renovate engine. It scans active Cybrense repositories and opens focused dependency pull
requests under the `cybrense-maintainer[bot]` identity.

- Detects npm, Docker, GitHub Actions, and other supported dependencies.
- Automatically discovers new repositories in `Cybrense-IT-Services`.
- Ignores forks, archived repositories, the organization profile, and itself.
- Opens grouped pull requests for patch, minor, pin, and digest updates.
- Requires Dependency Dashboard approval before opening major-update PRs.
- Prioritizes known vulnerability remediation.
- Pins GitHub Actions to immutable commit digests.
- Auto-merges only guarded low-risk updates after repository checks pass.
- Waits three days before accepting newly published package releases.
- Produces one central organization health report after every apply run.
- Refreshes an actionable organization health score every day.
- Detects failed and pending update checks, stale PRs, and security severity.
- Builds a prioritized maintenance queue instead of a count-only report.
- Audits branch protection, CI, CODEOWNERS, security policy, dependency policy,
  license, and contribution guidance.
- Detects repositories whose Renovate configuration no longer inherits the
  central Cybrense policy.
- Tracks security remediation against severity-based SLAs.
- Inventories GitHub dependency-graph SPDX SBOMs and unclassified package
  licenses without changing repositories.
- Exports a responsive HTML dashboard plus CSV, JSON, and Markdown.
- Keeps healthy Slack runs quiet and alerts only when action is required.
- Supports permission-checked `/cybrense` ChatOps commands.
- Uses short-lived GitHub App installation tokens.
- Creates safe bot-authored onboarding pull requests so repositories can
  explicitly inherit the shared policy and credit the App as a contributor
  after merge.
- Runs on a controlled schedule or through a manual dry run.

## How it works

```mermaid
flowchart LR
    A["Weekly maintenance or daily health run"] --> B["Short-lived GitHub App token"]
    B --> C["Renovate scans Cybrense repositories"]
    C --> D["Dashboard approvals and dependency PRs"]
    D --> E["Repository CI and human review"]
    C --> F["Central organization health report"]
    F --> G["Risk and governance score, HTML, CSV, JSON"]
    F --> H["Optional Slack notification"]
    I["Trusted /cybrense command"] --> F
```

## Central health dashboard

Daily health runs and dependency apply runs create or update a single
**Cybrense Organization Dependency Health** issue in this repository. It
includes organization health and governance scores, critical/high alert counts,
security SLAs, failed and pending update checks, stale PR detection, a
prioritized action queue, every Dependency Dashboard, and repository inspection
errors.

Open the [organization health reports](https://github.com/Cybrense-IT-Services/cybrense-maintainer/issues?q=is%3Aissue+label%3Amaintenance-report)
or download the responsive HTML, CSV, JSON, and Markdown report artifact from
the corresponding Actions run.

## ChatOps

Trusted organization members and repository collaborators can operate the
maintainer directly from an issue comment:

```text
/cybrense status
/cybrense health
/cybrense onboard dry-run
/cybrense help
```

Commands use a strict parser and association check. Workflow dispatch uses the
repository token, while replies are authored by the short-lived Cybrense
Maintainer GitHub App identity.

## Safety model

The bot uses least-privilege GitHub App permissions and is installed on the
`Cybrense-IT-Services` organization. Its private key is stored as a GitHub
Actions secret and is exchanged for a short-lived installation token at runtime.

No credentials belong in this repository. The validation workflow rejects
tracked private-key file formats and guards the critical safety policy.

Automerge is not globally enabled. It is restricted to monthly lockfile
maintenance and immutable GitHub Action digest refreshes. Renovate still
requires repository checks to pass.

## Configuration

- `config.js` contains self-hosted Renovate settings and the organization boundary.
- `default.json` contains the reusable Cybrense dependency policy.
- `.github/workflows/renovate.yml` authenticates and runs the bot.
- `.github/workflows/health.yml` refreshes the actionable report every day.
- `.github/workflows/chatops.yml` handles trusted operational commands.
- `.github/workflows/validate.yml` checks every configuration change.
- `scripts/report.mjs` generates the central organization health report.

See [the setup guide](docs/SETUP.md) for GitHub App registration, installation,
and secret configuration. See the [operations runbook](docs/OPERATIONS.md) for
scheduled runs, manual verification, credential rotation, and emergency stops.

## Local validation

```bash
npm run check
```

The check validates the safety policy, required workflow controls, and report
rendering tests.

For a read-only Renovate simulation:

```bash
RENOVATE_TOKEN=github_token npm run dry-run
```

To limit the simulation to specific repositories:

```bash
RENOVATE_TOKEN=github_token \
RENOVATE_REPOSITORIES=Cybrense-IT-Services/CBS_Mail \
npm run dry-run
```

The token is inherited by the container through its environment. It is not
written to disk or included in the process command line.

## Repository coverage

The production workflow discovers every non-fork repository available through
the GitHub App installation inside `Cybrense-IT-Services`. New organization
repositories are included automatically when the app is installed for all
repositories.

Set `RENOVATE_REPOSITORIES` to a comma-separated list only for a scoped manual
test. Start major policy changes with a manual dry run.

The manual workflow also exposes a `repositories` input for scoped GitHub-hosted
tests and a `log_level` input for troubleshooting.

## License

GPL-3.0-or-later. Renovate remains a separate upstream project governed by its
own license and project terms.
