# Zero-cost private CI

HawkOps can keep its source repository private while avoiding GitHub Actions
overage charges. The design uses an isolated self-hosted Linux runner for
regular automation and reserves a standard GitHub-hosted runner for the small
npm trusted-publishing job.

This is a **zero GitHub Actions spend** architecture when the Actions budget is
set to zero and the release job remains inside the account's included minutes.
A self-hosted machine still has its normal hardware, electricity, network, or
hosting cost. Reusing an already available machine avoids a new subscription.

## Architecture

```mermaid
flowchart LR
    G["Private GitHub repository"] --> Q["GitHub Actions queue"]
    Q --> S["Dedicated self-hosted Linux runner"]
    S --> V["Validation and tests"]
    S --> O["Semgrep, OSV, Trivy and secret scans"]
    S --> H["HawkOps ChatOps and remediation"]
    G --> R["Published GitHub release"]
    R --> N["Standard GitHub-hosted release runner"]
    N --> P["Public npm package"]
```

| Workload | Runner | GitHub Actions charge |
| --- | --- | --- |
| Validation, tests, HawkOps automation, remediation, reports | `self-hosted, linux, x64, hawkops` | No GitHub-hosted minutes |
| Semgrep, OSV, Trivy, Gitleaks and TruffleHog | `self-hosted, linux, x64, hawkops` | No GitHub-hosted minutes |
| npm trusted publishing | `ubuntu-latest` | Uses the account's included minutes |
| Private-repository CodeQL | Disabled | Not used because GitHub Code Security is a paid private-repository feature |

The npm job intentionally remains GitHub-hosted because npm trusted publishing
does not currently accept GitHub self-hosted runners. Set the GitHub Actions
budget to **USD 0** so exhaustion stops the job instead of creating a charge.

## Runner requirements

Use a dedicated Ubuntu or Debian x64 machine with:

- Linux x64;
- Git 2.39 or newer;
- Node.js 20 or newer installed system-wide;
- npm;
- Docker Engine with BuildKit;
- at least 2 CPU cores, 8 GB RAM, and 20 GB free storage;
- outbound HTTPS access to GitHub, npm, OSV, container registries, and Semgrep
  rules.

Do not use the production mail server, a workstation containing personal
credentials, or a host that shares production secrets.

## Register the runner

1. Open **Repository settings > Actions > Runners**.
2. Select **New self-hosted runner**, then choose **Linux** and **x64**.
3. On the dedicated machine, run GitHub's displayed download and checksum
   commands.
4. Configure the runner with the required `hawkops` label:

   ```bash
   ./config.sh \
     --url https://github.com/MrBoodj011/HawkOps \
     --token ONE_TIME_REGISTRATION_TOKEN \
     --name hawkops-ci-01 \
     --labels hawkops \
     --unattended \
     --replace
   ```

5. Install it as a service under a dedicated unprivileged account:

   ```bash
   sudo ./svc.sh install
   sudo ./svc.sh start
   sudo ./svc.sh status
   ```

The registration token is short-lived. Copy it only from the GitHub setup page
and never store it in a repository, shell script, issue, or password manager.

Repositories onboarded by HawkOps receive workflows with the same runner
labels. Give each trusted organization a dedicated organization-level runner
with the `hawkops` label, or register a repository-scoped runner in every
onboarded repository. Do not share one runner across unrelated or untrusted
organizations.

## Verify the runner

Run **Actions > Self-hosted runner doctor > Run workflow**. It checks:

- the expected Linux and x64 environment;
- Node.js and npm versions;
- Git and disk availability;
- Docker daemon access;
- execution of a digest-pinned container.

After the doctor is green, rerun `Validate`, `HawkOps security audit`,
`Open-source security`, and `Secret scanning`.

## Open-source security gate

HawkOps replaces private-repository CodeQL with tools that can run without a
GitHub Code Security licence:

| Tool | Gate |
| --- | --- |
| Semgrep | JavaScript static analysis using the default security rules |
| OSV-Scanner | Lockfile and dependency vulnerability analysis |
| Trivy | High and critical vulnerabilities, misconfiguration, and secrets |
| Gitleaks | Current-tree secret detection |
| TruffleHog | Verified secret detection across relevant Git history |
| npm audit | High and critical runtime dependency advisories |
| HawkOps security audit | App permissions, workflow trust, parsers, and deterministic fuzzing |

Container images are pinned by immutable digest. Renovate can propose digest
updates, which remain review-gated like source changes.

## Budget guardrail

In the personal GitHub account:

1. Open **Settings > Billing and licensing > Budgets and alerts**.
2. Create or edit the GitHub Actions budget.
3. Set the monthly budget to **USD 0** and enable alerts.
4. Do not enable paid larger runners.

If GitHub reports a failed historical payment, that account state must first be
resolved. A zero budget prevents future overage; it does not clear an existing
billing hold.

## Security hardening

- Keep the runner scoped to the HawkOps repository.
- Accept pull requests only from trusted collaborators while this runner is
  enabled.
- Never expose production credentials to `pull_request` jobs.
- Use a dedicated operating-system account.
- Treat membership in the Docker group as root-equivalent access.
- Patch the runner OS, Docker, Node.js, and the GitHub runner regularly.
- Keep automatic GitHub runner updates enabled.
- Do not mount production directories into scan containers.
- Review runner logs and remove stale offline runners.
- Rebuild the runner after a suspected compromise.

## npm publishing

`npm-publish.yml` is the only workflow that uses `ubuntu-latest`. It runs only
for a published GitHub release or an explicit manual dispatch, uses short-lived
OIDC authentication, and does not store an npm write token.

If the included GitHub-hosted minutes are exhausted, publishing stops without a
charge because the budget is zero. An owner can then wait for the allowance to
reset or publish interactively from a trusted workstation after running:

```bash
npm ci
npm run check
npm pack --dry-run
npm publish --access public
```

Never add an npm automation token to the repository merely to bypass a stopped
release.

## Operational checklist

- [ ] Dedicated Linux x64 machine is available.
- [ ] Runner carries the `hawkops` label.
- [ ] Runner doctor is green.
- [ ] Required checks are `validate`, `Analyze JavaScript`, and
      `security-audit`.
- [ ] GitHub Actions budget is USD 0.
- [ ] Paid larger runners are disabled.
- [ ] npm trusted publisher points to `npm-publish.yml`.
- [ ] No long-lived npm token is stored in GitHub.
- [ ] Runner is not connected to production secrets or production storage.
