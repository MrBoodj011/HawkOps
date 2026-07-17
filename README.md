<p align="center">
  <img src="assets/cybrense-maintainer.png" alt="Cybrense Maintainer" width="128">
</p>

<h1 align="center">Cybrense Maintainer</h1>

<p align="center">
  Branded, security-conscious dependency automation for Cybrense repositories.
</p>

## What it does

Cybrense Maintainer is a private GitHub App powered by the proven Renovate
engine. It scans approved repositories and opens focused dependency pull
requests under the `cybrense-maintainer[bot]` identity.

- Detects npm, Docker, GitHub Actions, and other supported dependencies.
- Opens grouped pull requests for patch, minor, pin, and digest updates.
- Requires Dependency Dashboard approval before opening major-update PRs.
- Prioritizes known vulnerability remediation.
- Never auto-merges globally.
- Uses short-lived GitHub App installation tokens.
- Runs on a controlled schedule or through a manual dry run.

## Safety model

The bot uses least-privilege GitHub App permissions and is installed only on
explicitly selected repositories. Its private key is stored as a GitHub Actions
secret and is exchanged for a short-lived installation token at runtime.

No credentials belong in this repository. The validation workflow rejects
tracked private-key file formats and guards the critical safety policy.

## Configuration

- `config.js` contains self-hosted Renovate settings and the repository allowlist.
- `default.json` contains the reusable Cybrense dependency policy.
- `.github/workflows/renovate.yml` authenticates and runs the bot.
- `.github/workflows/validate.yml` checks every configuration change.

See [the setup guide](docs/SETUP.md) for GitHub App registration, installation,
and secret configuration.

## Local validation

```bash
npm run check
```

For a read-only Renovate simulation:

```bash
RENOVATE_TOKEN=github_token npm run dry-run
```

The token is read from the environment and is not written to disk.

## Adding repositories

Add the repository to both:

1. The GitHub App installation.
2. `RENOVATE_REPOSITORIES` or the allowlist in `config.js`.
3. The `repositories` input of the app-token workflow step.

Start every new repository with a manual dry run.

## License

GPL-3.0-or-later. Renovate remains a separate upstream project governed by its
own license and project terms.

