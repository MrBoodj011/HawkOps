# Migrating to the current HawkOps namespace

This guide moves an existing HawkOps installation to the independent
`MrBoodj011/HawkOps` namespace without losing repository access, dashboard
approvals, or automation history.

## Canonical identity

| Component | Current value |
| --- | --- |
| Repository | `MrBoodj011/HawkOps` |
| GitHub App | HawkOps Maintainer |
| App slug | `hawkops-maintainer` |
| ChatOps prefix | `/hawk` |
| Actions variables | `HAWK_*` |
| Central preset | `github>MrBoodj011/HawkOps` |
| Report label | `hawk` |

## Compatibility window

HawkOps recognizes the previous `HawkOps Dashboard` issue format and its
`hawkops-maintainer` label long enough to copy checked approvals into the
current `HawkOps Dependency Dashboard`. The migration is idempotent: if both
formats exist, HawkOps keeps the current dashboard and closes the obsolete
duplicate only after approvals are preserved.

## Recommended migration

1. Update repository presets to `github>MrBoodj011/HawkOps`.
2. Use `/hawk` for every ChatOps command.
3. Create the canonical `HAWK_*` Actions variables and secrets.
4. Run `Validate`, `HawkOps Health Audit`, and `HawkOps ChatOps`.
5. Remove obsolete variables only after all checks pass.

## Actions configuration

Use these repository variables:

- `HAWK_APP_ID`
- `HAWK_CLIENT_ID`
- `HAWK_BOT_USER_ID`
- `HAWK_ORG`

Use these repository secrets:

- `HAWK_PRIVATE_KEY`
- `HAWK_REPORT_SIGNING_KEY` for signed compliance reports
- `HAWK_SLACK_WEBHOOK` when Slack alerts are enabled

GitHub secrets cannot be copied automatically. Add the required secrets
manually and confirm the installation audit before deleting obsolete settings.

## Verification

Run these workflows from the Actions page:

1. `Validate`
2. `HawkOps Health Audit`
3. `HawkOps GitHub events`
4. `HawkOps` in dry-run mode

Then comment `/hawk status` on an issue in the HawkOps repository. The response
must be authored by the HawkOps GitHub App.
