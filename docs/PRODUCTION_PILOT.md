# P0 production pilot

The P0 pilot validates HawkOps in a second GitHub organization without granting
access to production repositories. It combines deterministic failure
simulation with a live, non-destructive installation-isolation test.

## Prerequisites

- Install the HawkOps GitHub App in a second organization.
- Select one non-production pilot repository instead of granting all
  repositories.
- Keep a second repository outside the installation as the denied-access
  control.
- Create an open HawkOps Dependency Dashboard issue in the pilot repository.
- Create a protected `hawk-pilot` environment in the HawkOps repository.
- Add `HAWK_CLIENT_ID` as an environment variable and `HAWK_PRIVATE_KEY` as an
  environment secret.
- Require a human environment approval from the pilot owner.

The HawkOps repository currently uses `MrBoodj011` as the sole protected
`hawk-pilot` environment reviewer. The public `ViperQB/hawk-e2e` repository is
the designated non-production fixture, `ViperQB/ViperQB-Middleware` is the
denied-access control, and issue `ViperQB/hawk-e2e#2` is the command target.

Do not use a repository that deploys to production, stores customer data, or
contains credentials intended for destructive integration tests.

## Run the pilot

Open **Actions**, select **HawkOps P0 production pilot**, and use
**Run workflow**. Provide:

- `authorization`: exactly `AUTHORIZED-PILOT`;
- `organization`: the second organization login;
- `repository`: `owner/name` of the authorized pilot repository;
- `denied_repository`: `owner/name` of the inaccessible control repository;
- `issue`: the open Dependency Dashboard issue number.

The first job runs deterministic simulations for:

1. temporary GitHub API outage and recovery;
2. expired installation-token refresh;
3. duplicate delivery idempotency;
4. rate-limit backoff and token refill;
5. resumable partial cross-repository rollout; and
6. rollback-failure dead-letter escalation.

After the protected environment is approved, the live job mints one
short-lived installation token and verifies `/hawk status`, `/hawk doctor`,
`/hawk apply`, and `/hawk retry`. It also confirms that the denied repository
cannot be accessed.

## Acceptance criteria

- All six deterministic failure scenarios pass.
- The App token is scoped to the second organization and authorized
  repository.
- The denied repository returns an authorization/not-found response, or
  exposes only public read access with no admin, maintain, or push permission.
- Every trusted command receives one App-authored response.
- Replayed commands remain idempotent.
- The workflow creates no direct default-branch commit and performs no merge.
- The 90-day `hawk-p0-pilot-*` evidence artifact is retained with the reviewed
  commit SHA.

Passing the local simulation alone is not evidence that the live external
pilot has run. The current external evidence is the
[successful protected run on 2026-07-20](https://github.com/MrBoodj011/HawkOps/actions/runs/29747581778)
for commit `c31e490`. It verified the selected `ViperQB/hawk-e2e` repository,
denied access to `ViperQB/ViperQB-Middleware`, and passed the `status`,
`doctor`, `apply`, and `retry` scenarios. The retained workflow artifact
contains the deterministic failure-simulation report.

## Independent security review

The pilot is an operational verification, not a penetration test. Before
unattended production use, complete the independent review described in
[`THREAT_MODEL.md`](THREAT_MODEL.md), remediate its findings, and associate the
review with a released HawkOps version.
