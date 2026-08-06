# CI runner modes

HawkOps supports two runner models. The public repository defaults to standard
GitHub-hosted Ubuntu runners. A private fork can instead adopt the optional
repository-scoped, one-job self-hosted design.

## Public repository default

Every automated job runs on `ubuntu-24.04` and receives a fresh environment.
This keeps the project usable without an always-online personal machine and
prevents jobs from accumulating in the queue while an offline runner is
expected.

```mermaid
flowchart LR
    G["Public GitHub repository"] --> Q["GitHub Actions queue"]
    Q --> U["Fresh ubuntu-24.04 runner"]
    U --> V["Validation and tests"]
    U --> S["Security and supply-chain gates"]
    U --> O["Authorized HawkOps automation"]
    G --> R["GitHub release"]
    R --> N["OIDC npm publication"]
```

Secrets are available only to the workflows and events allowed by GitHub.
Pull-request jobs must never receive production credentials. Mutating workflows
continue to use short-lived GitHub App tokens with explicit permissions.

## Optional private-fork mode

Organizations that require their own runner boundary can replace
`ubuntu-24.04` with `[self-hosted, linux, x64, hawkops]` after deploying the
[ephemeral runner](EPHEMERAL_RUNNER.md). Use a dedicated Linux host, one job per
registration, a separate unprivileged account, and a clean workspace for every
run. Never place the runner on a production server or a workstation holding
personal credentials.

The manual **Self-hosted runner doctor** workflow remains available to verify
that optional deployment. It checks Linux, x64, Node.js, npm, Git, disk space,
Docker, and a digest-pinned container.

## Open-source security gates

| Tool | Gate |
| --- | --- |
| Semgrep | JavaScript static analysis |
| OSV-Scanner | Lockfile and dependency analysis |
| Trivy | Vulnerabilities, misconfiguration, and secrets |
| Gitleaks | Current-tree secret detection |
| TruffleHog | Verified-secret detection in relevant Git history |
| npm audit | High and critical runtime advisories |
| HawkOps audit | App permissions, workflow trust, parsers, and fuzzing |

Container images and third-party Actions are pinned to immutable digests.
Dependency updates remain review-gated.

## npm trusted publishing

Publication is disabled safely until the repository variable
`HAWK_NPM_PUBLISH_ENABLED` is set to `true` and the npm package has a trusted
publisher for `.github/workflows/npm-publish.yml`. The workflow uses GitHub OIDC
and does not require a long-lived npm token.

Before enabling publication:

1. Confirm `npm run check` and `npm pack --dry-run` pass.
2. Configure the package's trusted publisher on npm.
3. Set `HAWK_NPM_PUBLISH_ENABLED=true` in GitHub Actions variables.
4. Dispatch the workflow with an existing release tag.

## Operational checklist

- [ ] Hosted validation and security workflows are green.
- [ ] GitHub App credentials are scoped to the intended organization.
- [ ] Mutating runs have approval and rollback evidence.
- [ ] `HAWK_NPM_PUBLISH_ENABLED` stays false until OIDC is configured.
- [ ] No long-lived npm write token is stored in GitHub.
- [ ] Private forks use the ephemeral runner runbook before changing labels.
