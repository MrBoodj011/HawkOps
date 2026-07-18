# Operations runbook

## Normal operation

Hawk runs every Monday at 04:17 UTC. Renovate applies the
organization policy in `default.json` to every active, non-fork repository it
can access in `Cybrense-IT-Services`.

Each managed repository has a **Hawk Dependency Dashboard** issue. Use the
dashboard to review pending updates and approve major versions. Updates receive
an explicit risk label and score. Global auto-merge is disabled. The guarded
Hawk queue accepts only low-risk updates after branch checks pass, the pull
request is cleanly mergeable, and a reviewer approves it.

Every apply run also creates or updates **Cybrense Organization Dependency
Health** in the bot repository. This central report contains:

- an organization maintenance score from 0 to 100;
- a weighted governance score for branch protection, CI, CODEOWNERS, security
  policy, dependency policy, license, and contribution guidance;
- central Renovate policy drift detection;
- a priority queue ordered by repository risk;
- every managed repository and its dashboard link;
- open pull requests created by Hawk;
- failed, pending, and stale update pull requests;
- visible Dependabot alerts split by severity;
- security alert SLA breaches;
- SPDX SBOM package, unknown-license, and blocked-license inventory;
- repository policy profile and highest vulnerability priority;
- CodeQL, secret-scanning, and isolated-canary coverage;
- repository inspection errors;
- the source workflow run and generation time.

Each run stores Markdown, JSON, CSV, responsive HTML, and machine-readable
compliance data in a 30-day Actions artifact. Hawk signs every file hash with
Ed25519 and verifies the bundle before upload.

The separate **Organization health** workflow refreshes this report every day at
06:17 UTC, even when no dependency update run is scheduled. Pull requests become
stale after 14 days by default.

New organization repositories are discovered automatically because the GitHub
App installation has access to all current and future repositories. The
`.github`, `Hawk`, and the legacy `cybrense-maintainer` repository name are
excluded.

## Contributor attribution

The **Onboard repositories** workflow creates a small, functional
`renovate.json` pull request in every active repository that does not already
have Renovate configuration. The commit is created with the GitHub App
installation token, so GitHub attributes it to `cybrense-hawk[bot]`.
It runs automatically every Monday at 03:47 UTC, before the main dependency
maintenance workflow, so newly created repositories are discovered as well.
The onboarding pull request also installs
`.github/workflows/hawk-canary.yml`. It runs without secrets and without
persisted checkout credentials on every `renovate/**` branch.

Run onboarding in `dry-run` mode first, then in `apply` mode. Review and merge
the resulting pull requests. After the bot-authored commit reaches each
repository's default branch, GitHub can list Hawk in that
repository's contributor graph. The workflow never pushes directly to a
default branch and never replaces existing Renovate configuration.

## Manual runs

Open the **Hawk** workflow in this repository and select
**Run workflow**.

- Use `dry-run` after changing policy, permissions, authentication, or repository
  coverage. It reads every repository but creates no issues, branches, or pull
  requests.
- Use `apply` only after a successful dry run. It may create or update dependency
  dashboards, branches, pull requests, and the central health report.

Use the optional `repositories` input to target a comma-separated repository
list such as `Cybrense-IT-Services/CBS_Mail`. Leave it blank for organization
coverage. Set `log_level` to `debug` only while troubleshooting.

The workflow must finish with the same number of repositories started and
finished, and no `ERROR` or `FATAL` log entries.

## ChatOps

Trusted organization members and repository collaborators can comment in this
repository with:

- `/hawk status` to show the central GitHub health issue and workflow links;
- `/hawk health` to refresh organization health;
- `/hawk onboard dry-run` to inspect onboarding coverage without writes;
- `/hawk help` to show available commands.

The command workflow uses an exact command grammar, verifies the comment
association and repository, dispatches workflows with the repository token,
and publishes replies through the short-lived Hawk App token. The legacy
`/cybrense` prefix remains available during migration.

Repository dependency dashboards also accept:

- `/hawk apply` to process the updates currently approved with dashboard
  checkboxes;
- `/hawk retry` to start the targeted run again after a failure;
- `/hawk cancel` to cancel queued or running targeted maintenance; and
- `/hawk status` to list current dependency pull requests for that repository.
- `/hawk explain <package>` to summarize matching pull requests, risk score,
  and breaking-change indicators;
- `/hawk preview <package>` to inspect the package and dependency graph without
  creating a branch or pull request;
- `/hawk doctor` to audit the App installation and repository configuration;
- `/hawk snooze <package> <days>` to pause one package for 1 to 90 days; and
- `/hawk unsnooze <package>` to make it eligible on the next run.
- `/hawk freeze` and `/hawk unfreeze` to stop or resume new dependency branches
  for one repository;
- `/hawk remediate <PR>` to refresh a trusted open dependency PR and rerun
  targeted maintenance; and
- `/hawk rollback <PR>` to open a reviewed revert PR for a merged Hawk update.
- `/hawk rollback-last` to select the latest merged trusted dependency update
  automatically.

The GitHub App webhook accepts that command only on an open
`Hawk Dependency Dashboard` carrying both `hawk` and `dependencies` labels.
During migration it also accepts the exact legacy `Cybrense Maintainer
Dashboard` with its `cybrense-maintainer` and `dependencies` labels; the
targeted run upgrades that dashboard to Hawk before processing dependencies.
The commenter must have write, maintain, or admin access to the repository.
Hawk dispatches an apply run scoped to that repository and replies with the
workflow link. Repeating the command is safe: Renovate reconciles existing
branches and pull requests instead of creating duplicate updates.
Snooze records are App-authored audit comments. Before every run Hawk converts
active, unexpired records into repository-scoped Renovate rules. Expired or
unsnoozed records are ignored automatically.

Repository policy lives in `.github/hawk-policy.json`. See
[`POLICY.md`](POLICY.md). Invalid policies are reported as high-risk and are
never silently accepted.

### Dashboard migration

Run the **Migrate Hawk dashboards** workflow to update legacy dashboards
without launching Renovate or creating dependency pull requests. With an empty
repository input, Hawk scans every active non-fork repository in the
organization. A comma-separated repository list limits the migration to those
targets.

The migration:

- renames the exact legacy dashboard and replaces its legacy label;
- preserves checked dependency approvals;
- merges approvals into an existing Hawk dashboard when both versions exist;
- closes only the redundant legacy dashboard; and
- publishes a migration audit in the Actions job summary.

### Webhook operations

- Health endpoint: `https://mail.cybrense.com/hawk/health`
- Webhook endpoint: `https://mail.cybrense.com/hawk/webhooks/github`
- GitHub control plane: `https://github.com/Cybrense-IT-Services/Hawk`
- Service status: `systemctl status hawk-webhook`
- Service logs: `journalctl -u hawk-webhook`
- Deployment: run the **Deploy Hawk webhook** workflow

Rotate the webhook secret independently from the GitHub App private key.
GitHub signs every delivery with HMAC SHA-256; unsigned or invalid payloads
receive HTTP 401 and are never processed.

The service journals accepted deliveries in
`/var/lib/cybrense-hawk`. Records are tenant-scoped, AES-256-GCM encrypted,
HMAC authenticated, written atomically, and keyed by GitHub delivery ID.
Pending deliveries use bounded exponential backoff. Repeated failures enter a
dead-letter state instead of being discarded. The health response reports
pending, completed, dead-lettered, duplicate, replayed, and failed delivery
counts. Keep `/etc/cybrense-hawk/journal.key` readable only by the service
account and back up the state directory and key together.

Journal encryption keys are derived independently for every allowed
organization. Completed receipts are retained for 30 days and dead-letter
records for 90 days by default. Set `HAWK_COMPLETED_RETENTION_DAYS` and
`HAWK_DEAD_LETTER_RETENTION_DAYS` in the protected service environment to
change those periods. Hawk prunes expired state at startup and hourly.

## Credentials

The workflow exchanges the GitHub App private key for a short-lived
installation token. The token is revoked automatically after each job.

- App ID variable: `HAWK_APP_ID`
- Bot user ID variable: `HAWK_BOT_USER_ID`
- Client ID variable: `HAWK_CLIENT_ID`
- Private key secret: `HAWK_PRIVATE_KEY`
- Durable journal bootstrap secret: `HAWK_JOURNAL_KEY`
- Compliance signing key secret: `HAWK_REPORT_SIGNING_KEY`
- Optional Slack webhook secret: `HAWK_SLACK_WEBHOOK`

Never store a secret value in an issue, pull request, workflow log, or chat.
The deployment migrates `HAWK_JOURNAL_KEY` into the service-only journal key
file and removes the bootstrap value from the installed environment.

## Slack reporting

Create the Actions secret `HAWK_SLACK_WEBHOOK` to send a compact
notification when a run finds high-risk repositories, failed update checks,
critical/high alerts, security SLA breaches, or inspection errors. Healthy runs
stay quiet. Dry runs never publish the central issue or send Slack
notifications.

The webhook is optional. A missing webhook does not affect dependency
maintenance or report generation.

## Update policy

- Newly published releases wait three days before normal update PRs.
- Known vulnerability remediation remains prioritized.
- Major versions require explicit Dependency Dashboard approval.
- Pull requests wait for successful dependency-branch checks.
- Patch, pin, and digest updates receive low-risk queue labels.
- Minor, major, and vulnerability updates are excluded from guarded merging.
- The queue additionally requires a clean head SHA and an approving review.
- GitHub Actions are pinned to immutable commit digests.
- Pull request volume is capped per hour and per repository.

## Private key rotation

1. Generate a new private key in the GitHub App settings.
2. Replace `HAWK_PRIVATE_KEY` in this repository's Actions
   secrets.
3. Run the workflow in `dry-run` mode and confirm success.
4. Delete the old private key from the GitHub App settings.

## Emergency stop

Use one of these controls:

1. Use `/hawk freeze` on one repository dashboard.
2. Set the `HAWK_KILL_SWITCH` Actions variable to `true` to block maintenance,
   remediation, guarded rollback, and merge-queue jobs globally.
3. Set `HAWK_GLOBAL_KILL_SWITCH=true` in the production webhook environment and
   redeploy to reject new mutating commands at the webhook boundary.
4. Suspend the GitHub App installation to revoke repository access immediately.

Do not delete the app unless credentials are compromised and recovery is not
possible.

## Expected warnings

Warnings in a successful run can describe project-specific dependency metadata,
such as an unavailable upstream release or multiple lockfiles. Investigate them
in the named repository, but do not treat them as bot authentication failures.
Authentication, config parsing, repository cloning, and write failures must be
fixed before an `apply` run.

The central report uses `N/A` when Dependabot alert data is unavailable. This
does not mean the repository has zero security alerts.

## Weekly digest and compliance verification

**Hawk weekly digest** runs Monday at 07:47 UTC. It opens or updates one weekly
GitHub issue and retains the signed compliance artifact for 90 days.

Download and unpack the artifact, then verify it with:

```bash
REPORT_DIRECTORY=/path/to/unpacked-report npm run verify-report
```

The command verifies `compliance-manifest.sig` with
`security/hawk-report-signing-public-key.pub`, checks every SHA-256 digest and
size, and rejects missing or unsigned extra files. A missing or invalid
signature fails the workflow before upload.

## Supply-chain attestations

The **Signed supply-chain provenance** workflow runs for releases or manually.
It creates:

- an SPDX SBOM;
- OpenVEX statements;
- an in-toto SLSA provenance statement; and
- an Ed25519 DSSE envelope whose subjects cover the SBOM and VEX digests.

The workflow verifies the envelope before uploading a 90-day artifact. Use the
local CLI to verify a downloaded envelope:

```bash
hawk verify --envelope hawk-provenance.dsse.json \
  --key security/hawk-report-signing-public-key.pub
```

## Security intelligence and impact

The Hawk PR Check combines Dependabot, OSV, EPSS, CISA KEV, repository
reachability traces, semantic API-surface diffs, SPDX licences, and OpenSSF
Scorecard. Evidence schemas and trust boundaries are documented in
[`INTELLIGENCE.md`](INTELLIGENCE.md).

Run **Cross-repository impact** with a comma-separated package list before a
high-blast-radius migration. It downloads visible organization SBOMs, ranks
affected repositories, services, and images, and keeps inaccessible SBOMs in
an explicit error list.

The **OpenSSF Scorecard** workflow publishes SARIF findings to GitHub code
scanning and retains the source result as an artifact.

## Incident containment

Run **Hawk incident containment** only through the protected `production`
environment. It accepts a vulnerability, packages, repositories, and optional
owners. It freezes matching updates, closes only trusted open Hawk/Renovate
pull requests for those packages, notifies the repository dashboard, and
uploads a 90-day audit. It never merges, rewrites history, or unfreezes a
repository automatically.

## Local CLI and plugins

The local CLI works without GitHub credentials for offline evidence:

```bash
hawk scan --sbom sbom.spdx.json --offline
hawk impact --input impact.json
hawk research --input package-metadata.json
hawk benchmark --input benchmark.json
hawk incident --input incident.json
```

Online `hawk scan` queries OSV. Plugin development is documented in
[`PLUGIN_SDK.md`](PLUGIN_SDK.md). Public benchmark rules are documented in
[`BENCHMARK.md`](BENCHMARK.md).

## Guarded merge queue

**Hawk guarded merge queue** runs every 15 minutes. A pull request is skipped
unless all of these are true:

- it is authored by Hawk or uses a `renovate/**` branch;
- it has `hawk-merge-queue` and `risk:low`;
- it has no security, moderate, high, or critical risk label;
- at least one CI signal exists and every signal is green;
- no reviewer's latest decision requests changes and one reviewer approved the
  exact current head commit;
- GitHub reports the exact head SHA as cleanly mergeable.

Skipped reasons are written to the Actions job summary. Manual runs default to
`dry-run`; scheduled runs use `apply`.

## Monitoring and recovery

- **Hawk production monitor** checks the live health endpoint every 15 minutes
  and records delivery, duplicate, signature-failure, processing-failure, and
  uptime telemetry in the GitHub job summary.
- **Hawk workflow failure alerts** creates or updates one actionable issue per
  failing critical workflow and can relay it to Slack.
- **Hawk installation audit** checks every App installation, permission, and
  repository selection.
- **Hawk apply E2E** sends a signed synthetic `/hawk apply` event and waits for
  the resulting targeted maintenance workflow.

Use `/hawk retry` after correcting a transient failure. Use `/hawk cancel`
before permission changes, key rotation, or an emergency stop. The commands are
idempotent and remain restricted to trusted dashboards and users with write,
maintain, or admin access.

Use `/hawk remediate <PR>` when a Hawk dependency branch is behind or its
generated state is stale. Use `/hawk rollback <PR>` only after a merged
dependency update causes a regression. Rollback always opens a new pull request
and never bypasses repository checks or human review.

## Releases

Release Please maintains the version, changelog, tag, and GitHub release.
Conventional commits on `main` update one release pull request. Merging that
release pull request publishes the tag and release notes; maintainers should
not create competing manual tags.
