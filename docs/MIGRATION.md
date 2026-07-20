# Migrating to HawkOps

HawkOps is the new name of Cybrense Maintainer. The rename keeps the existing
GitHub App installation, permissions, repository access, and automation history
intact.

## What changes

| Previous | HawkOps |
| --- | --- |
| Repository | `Cybrense-IT-Services/cybrense-maintainer` | `MrBoodj011/HawkOps` |
| GitHub App | Cybrense Maintainer | HawkOps Maintainer |
| App slug | `cybrense-maintainer` | `hawkops-maintainer` |
| ChatOps | `/cybrense` | `/hawk` |
| Actions variables | `CYBRENSE_MAINTAINER_*` | `HAWK_*` |
| Central preset | `github>Cybrense-IT-Services/cybrense-maintainer` | `github>MrBoodj011/HawkOps` |
| Report label | `cybrense-maintainer` | `hawk` |

## Compatibility window

HawkOps continues to recognize the previous ChatOps prefix, central preset,
repository name, issue title, and report label so existing dashboards and pull
requests can be migrated safely. Actions workflows now require the canonical
`HAWK_*` variables and secrets.

Before every apply run, HawkOps migrates open legacy dependency dashboards. When
both an old and a new dashboard exist, checked approvals are copied to the HawkOps
dashboard and the obsolete issue is closed with a redirect. The migration is
idempotent, so approved major updates are not lost during the product rename.

## Recommended migration

1. Update repository presets to `github>MrBoodj011/HawkOps`.
2. Replace `/cybrense` commands with `/hawk`.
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
`CYBRENSE_MAINTAINER_PRIVATE_KEY` and the old Actions variables.

## Verification

Run these workflows from the Actions page:

1. `Validate`
2. `HawkOps Health Audit`
3. `HawkOps GitHub events`
4. `HawkOps` in dry-run mode

Then comment `/hawk status` on an issue in the HawkOps repository. The response
must be authored by the HawkOps GitHub App.
