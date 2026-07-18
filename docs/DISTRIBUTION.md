# GitHub-only distribution

Hawk is distributed as an organization-owned GitHub App, a commit-pinned
JavaScript Action, and reviewed onboarding pull requests. It does not require
an external server, webhook receiver, database, or dashboard.

## Organization deployment

1. Fork or copy the Hawk repository into the organization that will operate it.
2. Run `npm run register-app` from the private control repository.
3. Install the resulting GitHub App on the approved repositories.
4. Configure the control repository variables `HAWK_APP_ID`,
   `HAWK_CLIENT_ID`, and `HAWK_BOT_USER_ID`.
5. Configure the control repository secrets `HAWK_PRIVATE_KEY` and
   `HAWK_REPORT_SIGNING_KEY`.
6. Share `HAWK_APP_ID` as an organization Actions variable and
   `HAWK_PRIVATE_KEY` as an organization Actions secret only with repositories
   that require real-time Hawk commands and PR checks.
7. Run **Onboard repositories** in dry-run mode, then in apply mode.

The onboarding pull request installs:

- a Renovate configuration;
- `.github/hawk-policy.json`;
- a secret-free multi-ecosystem canary;
- `.github/workflows/hawk-realtime.yml`.

## Reusable Action

The real-time workflow invokes the root Action using a full 40-character
commit SHA:

```yaml
- name: Process trusted Hawk event
  uses: Cybrense-IT-Services/Hawk@56950c47a7180a9fcf1bf37aa1613d5f4d78fa81
  with:
    allowed-organizations: Cybrense-IT-Services
    app-id: ${{ vars.HAWK_APP_ID }}
    maintainer-repository: Cybrense-IT-Services/Hawk
    private-key: ${{ secrets.HAWK_PRIVATE_KEY }}
```

Do not replace the SHA with `main`, a floating major tag, or an unreviewed
branch. The Action does not check out or execute pull-request code. It reads
the GitHub event, obtains a short-lived repository-scoped installation token,
and processes only trusted `/hawk` commands and supported dependency pull
requests.

## Repository access

Private Hawk repositories must enable organization access for Actions. External
organizations should use their own Hawk fork and GitHub App so credentials,
policies, audit records, and repositories remain tenant-owned.

## Package archive

`package.json` is public-distribution ready so GitHub release archives and
Git-based installation include the CLI, Action entrypoint, policy engine, and
verification tools. Publishing to another registry is optional and is not
required by Hawk's GitHub-only runtime.

## Security controls

- Store the App private key only in GitHub Actions Secrets.
- Limit organization-secret access to selected repositories.
- Pin Hawk and every third-party Action to immutable commit SHAs.
- Keep target workflow permissions at `contents: read`.
- Never check out pull-request code in `pull_request_target`.
- Rotate the App key and report-signing key independently.
- Run **Hawk installation audit** after changing App permissions or repository
  access.
