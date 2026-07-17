# Operations runbook

## Normal operation

Cybrense Maintainer runs every Monday at 04:17 UTC. Renovate applies the
organization policy in `default.json` to every active, non-fork repository it
can access in `Cybrense-IT-Services`.

Each managed repository has a **Cybrense Maintainer Dashboard** issue. Use the
dashboard to review pending updates and approve major versions. Patch, minor,
pin, and digest updates are grouped to keep pull request volume manageable.
Global auto-merge is disabled.

New organization repositories are discovered automatically because the GitHub
App installation has access to all current and future repositories. The
`.github` organization profile and `cybrense-maintainer` itself are excluded.

## Manual runs

Open the **Cybrense Maintainer** workflow in this repository and select
**Run workflow**.

- Use `dry-run` after changing policy, permissions, authentication, or repository
  coverage. It reads every repository but creates no issues, branches, or pull
  requests.
- Use `apply` only after a successful dry run. It may create or update dependency
  dashboards, branches, and pull requests.

The workflow must finish with the same number of repositories started and
finished, and no `ERROR` or `FATAL` log entries.

## Credentials

The workflow exchanges the GitHub App private key for a short-lived
installation token. The token is revoked automatically after each job.

- App ID variable: `CYBRENSE_MAINTAINER_APP_ID`
- Client ID variable: `CYBRENSE_MAINTAINER_CLIENT_ID`
- Private key secret: `CYBRENSE_MAINTAINER_PRIVATE_KEY`

Never store the private key in a file, issue, pull request, workflow log, or
chat.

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
