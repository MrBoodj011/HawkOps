# GitHub-only distribution

HawkOps is distributed as an independently maintained GitHub App, a commit-pinned
JavaScript Action, and reviewed onboarding pull requests. It does not require
an external server, webhook receiver, database, or dashboard.

## Organization deployment

1. Fork or copy the HawkOps repository into the organization that will operate it.
2. Run `npm run register-app` from the private control repository.
3. Install the resulting GitHub App on the approved repositories.
4. Configure the control repository variables `HAWK_APP_ID`,
   `HAWK_CLIENT_ID`, and `HAWK_BOT_USER_ID`.
5. Configure the control repository secrets `HAWK_PRIVATE_KEY` and
   `HAWK_REPORT_SIGNING_KEY`.
6. Share `HAWK_CLIENT_ID` as an organization Actions variable and
   `HAWK_PRIVATE_KEY` as an organization Actions secret only with repositories
   that require real-time HawkOps commands and PR checks.
7. Run **Onboard repositories** in dry-run mode, then in apply mode.

The onboarding pull request installs:

- a Renovate configuration;
- `.github/hawk-policy.json`;
- a secret-free multi-ecosystem canary;
- `.github/workflows/hawk-realtime.yml`.

## Reusable Action

The real-time workflow obtains a repository-scoped installation token, checks
out only the HawkOps Action at a full 40-character commit SHA, and runs that
reviewed local copy. This works for both private and public target repositories
while the HawkOps control repository remains public and independently owned:

```yaml
- name: Create short-lived HawkOps source token
  id: hawk-source-token
  uses: actions/create-github-app-token@bcd2ba49218906704ab6c1aa796996da409d3eb1
  with:
    client-id: ${{ vars.HAWK_CLIENT_ID }}
    private-key: ${{ secrets.HAWK_PRIVATE_KEY }}
    owner: MrBoodj011
    repositories: HawkOps
    permission-contents: read

- name: Checkout reviewed HawkOps Action
  uses: actions/checkout@9c091bb21b7c1c1d1991bb908d89e4e9dddfe3e0
  with:
    repository: MrBoodj011/HawkOps
    ref: b286310af031577c31f5d3e4fd662439b3ed9566
    token: ${{ steps.hawk-source-token.outputs.token }}
    path: .hawk-action
    persist-credentials: false

- name: Process trusted HawkOps event
  uses: ./.hawk-action
  with:
    allowed-organizations: Cybrense-IT-Services
    client-id: ${{ vars.HAWK_CLIENT_ID }}
    maintainer-repository: MrBoodj011/HawkOps
    private-key: ${{ secrets.HAWK_PRIVATE_KEY }}
```

Do not replace the SHA with `main`, a floating major tag, or an unreviewed
branch. The workflow checks out HawkOps itself, never pull-request code. The
Action reads the GitHub event, obtains a short-lived repository-scoped
installation token, and processes only trusted `/hawk` commands and supported
dependency pull requests.

## Repository access

The HawkOps GitHub App must have read access to the private HawkOps control repository
so public target repositories can bootstrap the pinned local Action. External
organizations should use their own HawkOps fork and GitHub App so credentials,
policies, audit records, and repositories remain tenant-owned.

## Package archive

`package.json` is public-distribution ready so GitHub release archives and
Git-based installation include the CLI, Action entrypoint, policy engine, and
verification tools. Publishing to another registry is optional and is not
required by HawkOps's GitHub-only runtime.

## Security controls

- Store the App private key only in GitHub Actions Secrets.
- Limit organization-secret access to selected repositories.
- Pin HawkOps and every third-party Action to immutable commit SHAs.
- Keep target workflow permissions at `contents: read`.
- Never check out pull-request code in `pull_request_target`.
- Rotate the App key and report-signing key independently.
- Run **HawkOps installation audit** after changing App permissions or repository
  access.
