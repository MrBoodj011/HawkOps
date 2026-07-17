# Operations runbook

## Normal operation

Cybrense Maintainer runs every Monday at 04:17 UTC. Renovate applies the
organization policy in `default.json` to every active, non-fork repository it
can access in `Cybrense-IT-Services`.

Each managed repository has a **Cybrense Maintainer Dashboard** issue. Use the
dashboard to review pending updates and approve major versions. Patch, minor,
pin, and digest updates are grouped to keep pull request volume manageable.
Global auto-merge is disabled. Only monthly lockfile maintenance and immutable
GitHub Action digest refreshes may auto-merge, and only after repository checks
pass.

Every apply run also creates or updates **Cybrense Organization Dependency
Health** in the bot repository. This central report contains:

- an organization maintenance score from 0 to 100;
- a weighted governance score for branch protection, CI, CODEOWNERS, security
  policy, dependency policy, license, and contribution guidance;
- central Renovate policy drift detection;
- a priority queue ordered by repository risk;
- every managed repository and its dashboard link;
- open pull requests created by Cybrense Maintainer;
- failed, pending, and stale update pull requests;
- visible Dependabot alerts split by severity;
- security alert SLA breaches;
- SPDX SBOM package and unknown-license inventory;
- repository inspection errors;
- the source workflow run and generation time.

Each run stores the same report as Markdown, JSON, CSV, and a responsive HTML
dashboard in a 30-day Actions artifact and writes the Markdown view to the
Actions job summary.

The separate **Organization health** workflow refreshes this report every day at
06:17 UTC, even when no dependency update run is scheduled. Pull requests become
stale after 14 days by default.

New organization repositories are discovered automatically because the GitHub
App installation has access to all current and future repositories. The
`.github` organization profile and `cybrense-maintainer` itself are excluded.

## Contributor attribution

The **Onboard repositories** workflow creates a small, functional
`renovate.json` pull request in every active repository that does not already
have Renovate configuration. The commit is created with the GitHub App
installation token, so GitHub attributes it to `cybrense-maintainer[bot]`.
It runs automatically every Monday at 03:47 UTC, before the main dependency
maintenance workflow, so newly created repositories are discovered as well.

Run onboarding in `dry-run` mode first, then in `apply` mode. Review and merge
the resulting pull requests. After the bot-authored commit reaches each
repository's default branch, GitHub can list Cybrense Maintainer in that
repository's contributor graph. The workflow never pushes directly to a
default branch and never replaces existing Renovate configuration.

## Manual runs

Open the **Cybrense Maintainer** workflow in this repository and select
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

- `/cybrense status` to show dashboard and workflow links;
- `/cybrense health` to refresh organization health;
- `/cybrense onboard dry-run` to inspect onboarding coverage without writes;
- `/cybrense help` to show available commands.

The command workflow uses an exact command grammar, verifies the comment
association and repository, dispatches workflows with the repository token,
and publishes replies through the short-lived Cybrense Maintainer App token.

## Credentials

The workflow exchanges the GitHub App private key for a short-lived
installation token. The token is revoked automatically after each job.

- App ID variable: `CYBRENSE_MAINTAINER_APP_ID`
- Bot user ID variable: `CYBRENSE_MAINTAINER_BOT_USER_ID`
- Client ID variable: `CYBRENSE_MAINTAINER_CLIENT_ID`
- Private key secret: `CYBRENSE_MAINTAINER_PRIVATE_KEY`
- Optional Slack webhook secret: `CYBRENSE_MAINTAINER_SLACK_WEBHOOK`

Never store the private key in a file, issue, pull request, workflow log, or
chat.

## Slack reporting

Create the Actions secret `CYBRENSE_MAINTAINER_SLACK_WEBHOOK` to send a compact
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
- Lockfile maintenance runs monthly and can merge only after checks pass.
- GitHub Actions are pinned to immutable commit digests.
- Pull request volume is capped per hour and per repository.

## Private key rotation

1. Generate a new private key in the GitHub App settings.
2. Replace `CYBRENSE_MAINTAINER_PRIVATE_KEY` in this repository's Actions
   secrets.
3. Run the workflow in `dry-run` mode and confirm success.
4. Delete the old private key from the GitHub App settings.

## Emergency stop

Use one of these controls:

1. Disable the **Cybrense Maintainer** workflow to stop scheduled runs.
2. Suspend the GitHub App installation to revoke repository access immediately.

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
