# Migrating to HawkOps

HawkOps is the independent project name and canonical repository identity for
the GitHub-native maintenance agent. This guide explains how to move older
installations, presets, and Actions variables to the current HawkOps naming
without losing approved dashboard selections or automation history.

## What changes

| Previous | HawkOps |
| --- | --- |
| Repository | `MrBoodj011/hawkops-maintainer` | `MrBoodj011/HawkOps` |
| GitHub App | HawkOps Maintainer | HawkOps Maintainer or a renamed installation |
| App slug | `hawkops-maintainer` | `hawkops-maintainer` |
| ChatOps | `/hawk` | `/hawk` |
| Actions variables | `HAWKOPS_LEGACY_*` | `HAWK_*` |
| Central preset | `github>MrBoodj011/hawkops-maintainer` | `github>MrBoodj011/HawkOps` |
| Report label | `hawkops-maintainer` | `hawk` |

## Compatibility window

HawkOps keeps migration support for older central presets, repository names,
issue titles, and report labels so existing dashboards and pull requests can be
migrated safely. Actions workflows now require the canonical `HAWK_*` variables
and secrets.

Before every apply run, HawkOps migrates open legacy dependency dashboards. When
both an old and a new dashboard exist, checked approvals are copied to the HawkOps
dashboard and the obsolete issue is closed with a redirect. The migration is
idempotent, so approved major updates are not lost during the product rename.

## Recommended migration

1. Update repository presets to `github>MrBoodj011/HawkOps`.
2. Keep using `/hawk` commands.
3. Create the matching `HAWK_*` Actions variables and secrets.
4. Confirm the `HawkOps`, `HawkOps Health Audit`, and `HawkOps ChatOps` workflows pass.
5. Remove legacy variables after `Validate` and `HawkOps installation audit`
   succeed with the HawkOps names.

## Actions configuration

Use the following repository variables:

- `HAWK_APP_ID`
- `HAWK_CLIENT_ID`
- `HAWK_BOT_USER_ID`
- `HAWK_ORG`

Use the following repository secrets:

- `HAWK_PRIVATE_KEY`
- `HAWK_REPORT_SIGNING_KEY` for signed compliance reports
- `HAWK_SLACK_WEBHOOK` when Slack alerts are enabled

GitHub secrets cannot be copied automatically. Add `HAWK_PRIVATE_KEY`
manually, confirm the installation audit succeeds, then remove
`HAWKOPS_LEGACY_PRIVATE_KEY` and the old Actions variables.

## Verification

Run these workflows from the Actions page:

1. `Validate`
2. `HawkOps Health Audit`
3. `HawkOps GitHub events`
4. `HawkOps` in dry-run mode

Then comment `/hawk status` on an issue in the HawkOps repository. The response
must be authored by the HawkOps GitHub App.
