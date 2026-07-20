# Ephemeral runner

HawkOps uses a repository-scoped, just-in-time GitHub Actions runner for
private-repository automation. A new runner is registered for one job, GitHub
deregisters it after that job, and the controller deletes its working
directory. This prevents a later job from inheriting files or process state
from an earlier job.

GitHub recommends ephemeral runners for autoscaling because persistent
self-hosted runners can retain a compromise and receive another job.

## Trust boundary

- Use a dedicated Linux host or disposable virtual machine.
- Do not install the runner on a mail server or a host containing production
  credentials.
- Run the controller in the hardened root service and run workflow code as the
  separate unprivileged `hawkops-runner` user.
- Scope the administration token to `MrBoodj011/HawkOps` with repository
  **Administration: write** only.
- The root controller consumes the administration token. The workflow process
  changes identity before execution, gets a sanitized environment, and cannot
  read the controller credential or process state.
- Keep pull-request workflows read-only and accept untrusted forks only on
  GitHub-hosted infrastructure.

The supplied controller uses GitHub's
`generate-jitconfig` REST endpoint and starts the runner with `--jitconfig`.
Registration secrets are short lived and every work directory is removed after
the runner exits.

## Install

1. Provision Ubuntu 22.04 or newer with Node.js 20, Git, Docker, `curl`, `jq`,
   and `util-linux` (`setpriv`).
2. Create the unprivileged `hawkops-runner` account, install an unconfigured
   root-owned copy of the current GitHub Actions runner in
   `/opt/actions-runner`, and create the root-owned
   `/var/lib/hawkops-runner` directory with mode `0700`.
3. Copy the controller and service:

   ```bash
   sudo install -m 0755 scripts/ephemeral-runner.sh \
     /usr/local/lib/hawkops/ephemeral-runner.sh
   sudo install -m 0644 deploy/systemd/hawkops-jit-runner.service \
     /etc/systemd/system/hawkops-jit-runner.service
   ```

4. Create `/etc/hawkops/runner.env` with mode `0600`:

   ```dotenv
   HAWK_RUNNER_ADMIN_TOKEN=github_pat_REDACTED
   HAWK_RUNNER_REPOSITORY=MrBoodj011/HawkOps
   HAWK_RUNNER_GROUP_ID=1
   HAWK_RUNNER_TEMPLATE=/opt/actions-runner
   HAWK_RUNNER_STATE=/var/lib/hawkops-runner
   HAWK_RUNNER_JOB_USER=hawkops-runner
   HAWK_RUNNER_LABELS=self-hosted,linux,x64,hawkops
   ```

5. Enable the controller:

   ```bash
   sudo systemctl daemon-reload
   sudo systemctl enable --now hawkops-jit-runner
   sudo systemctl status hawkops-jit-runner
   ```

## Token rotation

The controller credential is not a workflow secret. Store it only in the
root-owned environment file. The controller and job identities must never be
the same account. Prefer a local broker that mints short-lived GitHub App
installation tokens; otherwise rotate the fine-grained token every 30 days and
immediately after a suspected host compromise.

## Verification

1. Run **Self-hosted runner doctor** manually.
2. Confirm that exactly one temporary runner appears while the job executes.
3. Confirm that the runner disappears when the job finishes.
4. Confirm that `/var/lib/hawkops-runner/hawkops-job.*` contains no stale
   directory.
5. Run **HawkOps production readiness** and retain the SLO artifact.

## Logs

Retain systemd and GitHub runner diagnostic logs locally with encrypted storage
and rotation. Do not publish logs containing repository names, tokens, or
unredacted workflow input. Runner logs are operational evidence, not a public
artifact or a separate dashboard.
