# Operations runbook

## Normal operation

HawkOps runs every Monday at 04:17 UTC. Renovate applies the
organization policy in `default.json` to every active, non-fork repository it
can access in `Cybrense-IT-Services`.

Each managed repository has a **HawkOps Dependency Dashboard** issue. Use the
dashboard to review pending updates and approve major versions. Updates receive
an explicit risk label and score. Global auto-merge is disabled. The guarded
HawkOps queue accepts only low-risk updates after branch checks pass, the pull
request is cleanly mergeable, and a reviewer approves it.

Every apply run also creates or updates **Cybrense Organization Dependency
Health** in the bot repository. This central report contains:

- an organization maintenance score from 0 to 100;
- a weighted governance score for branch protection, CI, CODEOWNERS, security
  policy, dependency policy, license, and contribution guidance;
- central Renovate policy drift detection;
- a priority queue ordered by repository risk;
- every managed repository and its dashboard link;
- open pull requests created by HawkOps;
- failed, pending, and stale update pull requests;
- visible Dependabot alerts split by severity;
- security alert SLA breaches;
- SPDX SBOM package, unknown-license, and blocked-license inventory;
- repository policy profile and highest vulnerability priority;
- open-source static analysis, secret-scanning, and isolated-canary coverage;
- repository inspection errors;
- the source workflow run and generation time.

Each run stores Markdown, JSON, CSV, responsive HTML, and machine-readable
compliance data in a 30-day Actions artifact. HawkOps signs every file hash with
Ed25519 and verifies the bundle before upload.

The separate **Organization health** workflow refreshes this report every day at
06:17 UTC, even when no dependency update run is scheduled. Pull requests become
stale after 14 days by default.

New organization repositories are discovered automatically because the GitHub
App installation has access to all current and future repositories. The
`.github`, `HawkOps`, and the legacy `cybrense-maintainer` repository name are
excluded.

## Contributor attribution

The **Onboard repositories** workflow creates a small, functional
`renovate.json` pull request in every active repository that does not already
have Renovate configuration. The commit is created with the GitHub App
installation token, so GitHub attributes it to `hawkops-maintainer[bot]`.
It runs automatically every Monday at 03:47 UTC, before the main dependency
maintenance workflow, so newly created repositories are discovered as well.
The onboarding pull request also installs
`.github/workflows/hawk-canary.yml`. It runs without secrets and without
persisted checkout credentials on every `renovate/**` branch.

Run onboarding in `dry-run` mode first, then in `apply` mode. Review and merge
the resulting pull requests. After the bot-authored commit reaches each
repository's default branch, GitHub can list HawkOps in that
repository's contributor graph. The workflow never pushes directly to a
default branch and never replaces existing Renovate configuration.

HawkOps rebuilds Project Memory from each target repository when it assesses a
dependency pull request. No memory refresh job or external datastore is
required. The PR Check must always display exactly one `Safe`,
`Review required`, or `Blocked` verdict; investigate any check that does not
follow this contract.

## Manual runs

Open the **HawkOps** workflow in this repository and select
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

## P0 production verification

Run `npm run pilot` before changing App permissions, retry behavior,
cross-repository rollout, or rollback controls. It exercises deterministic API
outage, expired-token, duplicate-delivery, rate-limit, partial-rollout, and
rollback-failure scenarios.

For a real second-organization verification, follow
[`PRODUCTION_PILOT.md`](PRODUCTION_PILOT.md). The live job requires the
protected `hawk-pilot` environment and the exact `AUTHORIZED-PILOT`
confirmation. A local simulation pass must never be reported as a completed
external pilot.

Run `npm run security-audit` and
`node --test scripts/security-fuzz.test.mjs` before a release. The audit
rejects mutable Actions, dangerous event interpolation, broad workflow
permissions, credential-shaped files, and GitHub App permission drift.
Independent penetration testing remains the release gate described in
[`THREAT_MODEL.md`](THREAT_MODEL.md).

## ChatOps

Trusted organization members and repository collaborators can comment in this
repository with:

- `/hawk status` to show the central GitHub health issue and workflow links;
- `/hawk health` to refresh organization health;
- `/hawk onboard dry-run` to inspect onboarding coverage without writes;
- `/hawk help` to show available commands.

The command workflow uses an exact command grammar, verifies the comment
association and repository, dispatches workflows with the repository token,
and publishes replies through the short-lived HawkOps App token. The legacy
`/cybrense` prefix remains available during migration.

Repository dependency dashboards also accept:

- `/hawk apply` to process the updates currently approved with dashboard
  checkboxes;
- `/hawk retry` to start the targeted run again after a failure;
- `/hawk cancel` to cancel queued or running targeted maintenance; and
- `/hawk status` to list current dependency pull requests for that repository.
- `/hawk explain <package>` to summarize matching pull requests, risk score,
  breaking changes, package ownership, lifecycle scripts, reputation, and
  replacement evidence;
- `/hawk preview <package>` to inspect the package and dependency graph without
  creating a branch or pull request;
- `/hawk doctor` to score repository architecture, performance, tests, CI,
  documentation, security controls, and a bounded dependency sample;
- `/hawk snooze <package> <days>` to pause one package for 1 to 90 days; and
- `/hawk unsnooze <package>` to make it eligible on the next run.
- `/hawk freeze` and `/hawk unfreeze` to stop or resume new dependency branches
  for one repository;
- `/hawk remediate <PR>` to refresh a trusted open dependency PR and rerun
  targeted maintenance; and
- `/hawk rollback <PR>` to open a reviewed revert PR for a merged HawkOps update.
- `/hawk rollback-last` to select the latest merged trusted dependency update
  automatically.

The **HawkOps GitHub events** workflow accepts that command only on an open
`HawkOps Dependency Dashboard` carrying both `hawk` and `dependencies` labels.
During migration it also accepts the exact legacy `Cybrense Maintainer
Dashboard` with its `cybrense-maintainer` and `dependencies` labels; the
targeted run upgrades that dashboard to HawkOps before processing dependencies.
The commenter must have write, maintain, or admin access to the repository.
HawkOps dispatches an apply run scoped to that repository and replies with the
workflow link. Repeating the command is safe: Renovate reconciles existing
branches and pull requests instead of creating duplicate updates.
Snooze records are App-authored audit comments. Before every run HawkOps converts
active, unexpired records into repository-scoped Renovate rules. Expired or
unsnoozed records are ignored automatically.

The doctor is read-only. It scans at most five npm packages identified in the
repository SPDX SBOM and reports registry evidence with confidence instead of
changing a dependency. Full evidence rules and limits are in
[`REPOSITORY_DOCTOR.md`](REPOSITORY_DOCTOR.md).

Repository policy lives in `.github/hawk-policy.json`. See
[`POLICY.md`](POLICY.md). Invalid policies are reported as high-risk and are
never silently accepted.

### Dashboard migration

Run the **Migrate HawkOps dashboards** workflow to update legacy dashboards
without launching Renovate or creating dependency pull requests. With an empty
repository input, HawkOps scans every active non-fork repository in the
organization. A comma-separated repository list limits the migration to those
targets.

The migration:

- renames the exact legacy dashboard and replaces its legacy label;
- preserves checked dependency approvals;
- merges approvals into an existing HawkOps dashboard when both versions exist;
- closes only the redundant legacy dashboard; and
- publishes a migration audit in the Actions job summary.

### GitHub event operations

- Control plane: `https://github.com/MrBoodj011/HawkOps`
- Workflow: **HawkOps GitHub events**
- Schedule: every five minutes
- Manual mode: `all`, `commands`, or `pull-requests`
- Optional scope: a comma-separated repository list

The workflow uses a short-lived GitHub App installation token to read trusted
dashboard comments and open dependency pull requests. It claims each command
with an App-authored reaction before processing it. Completed and failed
reactions prevent duplicate execution; an interrupted in-progress claim is
retried by the next non-overlapping workflow run. Pull request checks use the
head SHA as their stable idempotency key.

Use **Run workflow** when a command must be handled immediately. Scheduled
polling remains the fallback. Workflow failures are reported by
**HawkOps workflow failure alerts** and remain visible in GitHub Actions.

There is no public listener, server process, health route, database, or
delivery journal to operate. GitHub Actions logs, job summaries, checks,
issues, comments, and artifacts are the operational record.

## Credentials

The workflow exchanges the GitHub App private key for a short-lived
installation token. The token is revoked automatically after each job.

- App ID variable: `HAWK_APP_ID`
- Bot user ID variable: `HAWK_BOT_USER_ID`
- Client ID variable: `HAWK_CLIENT_ID`
- Private key secret: `HAWK_PRIVATE_KEY`
- Compliance signing key secret: `HAWK_REPORT_SIGNING_KEY`
- Optional Slack webhook secret: `HAWK_SLACK_WEBHOOK`

Never store a secret value in an issue, pull request, workflow log, or chat.

## Slack reporting

Create the Actions secret `HAWK_SLACK_WEBHOOK` to send a compact
notification when a run finds high-risk repositories, failed update checks,
critical/high alerts, security SLA breaches, or inspection errors. Healthy runs
stay quiet. Dry runs never publish the central issue or send Slack
notifications.

Slack is optional. A missing Slack secret does not affect dependency
maintenance, event processing, or report generation.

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

## Autonomous source repair

Run `/hawk remediate <PR>` on an open HawkOps dependency pull request with failed
checks. HawkOps first validates the pull owner, repository, target version, and
failure evidence. Semantic or configuration diagnostics use the bounded
source-repair loop; dependency-resolution failures use the stable fallback
path.

The source-repair loop never force-pushes the original pull request. It works
on an isolated `hawk/remediate-*` branch, blocks install lifecycle scripts,
uses no shell execution, and opens a separate pull request requiring normal
checks and human review. A failed or oversized repair is reported on the
source pull request and is not pushed.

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
3. Disable the **HawkOps GitHub events** workflow to stop command processing.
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

**HawkOps weekly digest** runs Monday at 07:47 UTC. It opens or updates one weekly
GitHub issue and uses the selected organization's reviewed artifact-retention
policy. The issue includes success rate, median repair-time evidence, blocked
PRs, rollback rate, and security SLA compliance.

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
- an in-toto SLSA provenance predicate; and
- keyless provenance bound to the GitHub Actions OIDC identity.

The workflow needs `id-token: write`, but no long-lived release-signing secret.
Public repositories use GitHub-native provenance and SPDX SBOM attestations:

```bash
gh attestation verify hawk-release-evidence.tar.gz \
  --repo MrBoodj011/HawkOps \
  --signer-workflow MrBoodj011/HawkOps/.github/workflows/provenance.yml
```

GitHub does not expose its native attestation API to user-owned private
repositories. In that mode, the same workflow signs the immutable evidence
archive directly with Sigstore Cosign and the GitHub OIDC identity, verifies
the certificate identity and issuer, and uploads the portable Sigstore bundle:

```bash
cosign verify-blob hawk-release-evidence.tar.gz \
  --bundle hawk-release-evidence.sigstore.json \
  --certificate-identity-regexp \
  '^https://github.com/MrBoodj011/HawkOps/.github/workflows/provenance.yml@refs/(heads/main|tags/.+)$' \
  --certificate-oidc-issuer https://token.actions.githubusercontent.com
```

The Ed25519 report key remains limited to weekly compliance bundles and legacy
offline DSSE compatibility; release provenance does not depend on it.

## Security intelligence and impact

The HawkOps PR Check combines Dependabot, OSV, EPSS, CISA KEV, repository
reachability traces, semantic API-surface diffs, SPDX licences, and OpenSSF
Scorecard. Evidence schemas and trust boundaries are documented in
[`INTELLIGENCE.md`](INTELLIGENCE.md).

The **OpenSSF Scorecard** workflow downloads a checksum-pinned official CLI and
scans the checked-out repository in local mode. This keeps private-repository
analysis free and repository-local without GitHub Advanced Security or a
long-lived personal access token. Its JSON evidence is retained as a workflow
artifact and the score is rendered in the GitHub Actions job summary.

Run **Cross-repository impact** with a comma-separated package list before a
high-blast-radius migration. It downloads visible organization SBOMs, ranks
affected repositories, services, and images, and keeps inaccessible SBOMs in
an explicit error list.

Merged HawkOps or Renovate pull requests automatically start **HawkOps
cross-repository coordinator**. The coordinator builds a provider-to-consumer
graph from SBOMs and `.github/hawk-impact.json`, opens one GitHub campaign
issue, and dispatches only the first incomplete rollout stage. A downstream
stage remains blocked until all predecessor pull requests are merged. Cycles
block the campaign instead of producing an unsafe guessed order. Configuration
and recovery procedures are documented in
[`CROSS_REPOSITORY_COORDINATION.md`](CROSS_REPOSITORY_COORDINATION.md).

The **OpenSSF Scorecard** workflow publishes SARIF findings to GitHub code
scanning and retains the source result as an artifact.

## Zero-day response

**HawkOps zero-day response** runs every 15 minutes and can also be dispatched
manually with a CVE, GHSA, or OSV identifier. An empty advisory input scans the
PURLs present in every visible organization SBOM against OSV.

The response sequence is:

1. inventory active, non-fork repositories through the dependency graph SBOM;
2. enrich matching advisories with EPSS and CISA KEV evidence;
3. classify each repository as confirmed affected, possible, or not matched;
4. identify affected services and images from `.github/hawk-impact.json`;
5. close only trusted obsolete HawkOps or Renovate pull requests;
6. record a signed, repository-scoped zero-day marker on the dependency
   dashboard;
7. freeze the package when no fixed version exists, or block vulnerable
   versions and dispatch exact fixed-version remediation when a fix exists;
8. retain `response.json` and `response.md` as 90-day GitHub Actions evidence.

Missing SBOMs, missing versions, unsupported version syntax, and inaccessible
repositories are incomplete visibility. HawkOps never reports them as unaffected.
Dispatch failures produce `containment-partial`; the marker remains retryable
on the next run. Existing markers and emergency PRs make processing idempotent.

Scheduled runs contain confirmed critical exposure by default. Set the
organization Actions variable `HAWK_ZERO_DAY_AUTO_CONTAIN=false` to make the
schedule analysis-only. Manual runs default to `dry-run`. Set
`HAWK_KILL_SWITCH=true` to stop all zero-day writes during an operator freeze.

Target-repository access and HawkOps-control access use separate short-lived App
tokens. This keeps external organization installations isolated while allowing
the central HawkOps repository to dispatch the reviewed maintenance workflow.
Emergency remediation never auto-merges.

## Incident containment

Run **HawkOps incident containment** only through the protected `production`
environment. It accepts a vulnerability, packages, repositories, and optional
owners. It freezes matching updates, closes only trusted open HawkOps/Renovate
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

**HawkOps guarded merge queue** runs every 15 minutes. A pull request is skipped
unless all of these are true:

- it is authored by HawkOps or uses a `renovate/**` branch;
- it has `hawk-merge-queue` and `risk:low`;
- it has no security, moderate, high, or critical risk label;
- at least one CI signal exists and every signal is green;
- no reviewer's latest decision requests changes and one reviewer approved the
  exact current head commit;
- GitHub reports the exact head SHA as cleanly mergeable.

Skipped reasons are written to the Actions job summary. Manual runs default to
`dry-run`; scheduled runs use `apply`.

## Monitoring and recovery

- **HawkOps GitHub events** runs every five minutes, processes trusted commands and
  dependency pull requests, and records its result in the GitHub job summary.
- **HawkOps workflow failure alerts** creates or updates one actionable issue per
  failing critical workflow and can relay it to Slack.
- **HawkOps installation audit** checks every App installation, permission, and
  repository selection.
- **HawkOps command E2E** posts real `/hawk status`, `/hawk doctor`,
  `/hawk apply`, and `/hawk retry` comments, dispatches the GitHub event
  workflow, verifies App-authored replies, and waits for targeted maintenance.

Use `/hawk retry` after correcting a transient failure. Use `/hawk cancel`
before permission changes, key rotation, or an emergency stop. The commands are
idempotent and remain restricted to trusted dashboards and users with write,
maintain, or admin access.

Use `/hawk remediate <PR>` when a trusted dependency update has failed checks.
HawkOps collects check-run annotations and commit statuses, chooses a lower-risk
stable version, and can execute npm or Composer lockfile regeneration with
install scripts disabled. Exact generated-test and migration paths may also
change when they were approved by HawkOps's deterministic plan or a reviewed
`.github/hawk-migrations.json` file on the protected base branch.

If a guarded command fails, HawkOps classifies its bounded output and can apply a
matching React/Next/TypeScript, ESLint, PHP/Composer, Python, Docker, GitHub
Actions, or database recipe. It then reruns the lockfile refresh and the
complete repository check suite. The loop stops after three attempts, repeated
evidence, no safe recipe, no progress, or any unexpected file mutation. Failed
intermediate states are not pushed. Only a locally green final state opens a
review-gated pull request, and target repository CI still has to pass.

Recipe configuration and operation limits are documented in
[`MIGRATION_ENGINE.md`](MIGRATION_ENGINE.md). Ecosystems without a matching
reviewed recipe remain on the targeted Renovate fallback.

Use `/hawk rollback <PR>` only after a merged dependency update causes a
regression. Rollback always opens a new pull request and never bypasses
repository checks or human review.

The **HawkOps Post-Merge Guardian** starts automatically for merged trusted
dependency pull requests. It monitors check runs, commit statuses, and
deployments tied to the exact merge SHA. Three stable successful polls mark
the merge healthy. A confirmed failure dispatches one guarded rollback and
records the evidence on the original pull request. Missing evidence, pending
signals, and superseded deployments never count as a successful or failed
deployment.

## Releases

Release Please maintains the version, changelog, tag, and GitHub release.
Conventional commits on `main` update one release pull request. Merging that
release pull request publishes the tag and release notes; maintainers should
not create competing manual tags. Before npm publication,
`release-readiness.mjs` requires the package manifest, lockfile, changelog, and
release tag to agree exactly. A mismatch blocks publication and writes a
machine-readable release evidence report.

## Operational SLO

The weekly **HawkOps production readiness** workflow measures workflow success,
queue delay, execution duration, stalled jobs, and pull-request merge lead
time. It updates one GitHub issue and attaches JSON and Markdown evidence.

The default production objectives are:

- at least 10 completed workflow runs in 30 days;
- at least 95% workflow success;
- median queue delay no greater than five minutes;
- median workflow duration no greater than 30 minutes;
- no workflow stalled in the queue for more than 20 minutes.

A missing evidence volume or stalled runner is **Blocked**, not healthy.
Override thresholds only through reviewed workflow configuration.
