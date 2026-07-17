<p align="center">
  <img src="assets/cybrense-maintainer.png" alt="Cybrense Maintainer" width="128">
</p>

<h1 align="center">Cybrense Maintainer</h1>

<p align="center">
  Branded, security-conscious dependency automation for Cybrense repositories.
</p>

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
- Never auto-merges globally.
- Uses short-lived GitHub App installation tokens.
- Runs on a controlled schedule or through a manual dry run.

## Safety model

The bot uses least-privilege GitHub App permissions and is installed on the
`Cybrense-IT-Services` organization. Its private key is stored as a GitHub
Actions secret and is exchanged for a short-lived installation token at runtime.

No credentials belong in this repository. The validation workflow rejects
tracked private-key file formats and guards the critical safety policy.

## Configuration

- `config.js` contains self-hosted Renovate settings and the organization boundary.
- `default.json` contains the reusable Cybrense dependency policy.
- `.github/workflows/renovate.yml` authenticates and runs the bot.
- `.github/workflows/validate.yml` checks every configuration change.

See [the setup guide](docs/SETUP.md) for GitHub App registration, installation,
and secret configuration. See the [operations runbook](docs/OPERATIONS.md) for
scheduled runs, manual verification, credential rotation, and emergency stops.

## Local validation

```bash
npm run check
```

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

## License

GPL-3.0-or-later. Renovate remains a separate upstream project governed by its
own license and project terms.
