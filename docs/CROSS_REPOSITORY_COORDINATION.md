# Cross-repository coordination and post-merge protection

HawkOps coordinates shared package and API changes entirely through GitHub
Actions, issues, and pull requests. It does not require an external dashboard
or webhook service.

## Repository contract metadata

HawkOps reads each repository SPDX SBOM and may extend it with
`.github/hawk-impact.json` from the protected default branch:

```json
{
  "provides": ["shared-auth", "users-api"],
  "consumes": ["billing-api"],
  "dependsOnRepositories": [
    "Example/auth-service"
  ],
  "services": ["web-portal"],
  "images": ["ghcr.io/example/web-portal"]
}
```

- `provides` names packages or API contracts owned by the repository.
- `consumes` names packages or API contracts used by the repository.
- `dependsOnRepositories` declares an explicit repository ordering edge.
- `services` and `images` enrich impact evidence without controlling order.

Repository names must use the exact `owner/name` form. Contracts are
case-insensitive for matching and are deduplicated before graph construction.

## Ordered rollout

When a trusted HawkOps or Renovate pull request merges:

1. the repository real-time workflow sends the package names and source pull
   request to `cross-repo.yml`;
2. HawkOps inventories active, non-fork organization repositories;
3. provider-to-consumer and explicit repository edges form a directed graph;
4. HawkOps computes deterministic topological stages;
5. one `hawk-rollout` GitHub issue records the graph, progress, and hidden
   idempotency state;
6. only the first incomplete stage is dispatched;
7. created pull requests receive the campaign link and predecessor links;
8. the next stage remains blocked until every predecessor pull request is
   merged.

If the graph contains a cycle, HawkOps blocks the campaign and reports every
repository in the cycle. It never invents an order. Correct the metadata,
split the contract migration into backward-compatible phases, then rerun the
workflow.

The scheduled workflow reconciles active campaigns every ten minutes. A
manual run may also provide `changed_packages`, `source_repository`, and
`source_pull_number`. Repeated runs reuse the campaign identifier and do not
create duplicate campaigns.

For a human-authored API or shared-library change, declare the contracts in
the pull request body:

```text
HawkOps-Changed-Contracts: users-api, shared-auth
```

Alternatively, apply a `hawk-contract:<contract>` label. HawkOps accepts at most
25 validated contract names. The rollout starts only after the pull request
is merged, so an untrusted author cannot start organization writes merely by
opening a pull request.

## Post-Merge Guardian

`post-merge-guardian.yml` monitors the exact merge commit for:

- GitHub check runs;
- commit statuses; and
- deployment statuses.

The guardian requires real completed evidence and three consecutive healthy
polls. It ignores checks from another SHA and does not treat a lack of signals
as success. `inactive` deployments are considered superseded, not failed.

On a confirmed regression, HawkOps:

1. verifies that the original pull request is a merged, trusted dependency
   pull request from the target repository;
2. checks for an existing guardian marker or rollback branch;
3. dispatches `rollback.yml` exactly once;
4. comments on the original pull request with failing evidence; and
5. opens a revert pull request through the guarded rollback workflow.

HawkOps never auto-merges a rollback. Repository branch protection, required
checks, conversation resolution, and human review remain authoritative.

## Permissions

The coordinator uses two separate credentials. A short-lived target
installation token reads checks, statuses, contents, and pull requests and may
label linked target pull requests. The repository `GITHUB_TOKEN` manages only
the HawkOps campaign issue and dispatches approved HawkOps workflows. This prevents
an external organization's token from crossing into the HawkOps control
repository. The guardian similarly separates target evidence access from
control-workflow dispatch. Only the guarded rollback workflow receives
repository-scoped content and pull-request write access.

Existing GitHub App installations must approve **Deployments: read** before
deployment outcomes can be monitored. Run the installation audit after the
permission change.

## Recovery

- Re-run `cross-repo.yml` to reconcile a stalled campaign.
- A closed, unmerged rollout pull request blocks its campaign until a
  maintainer replaces or reopens the required change.
- Correct dependency metadata when a campaign reports a cycle.
- Re-run `post-merge-guardian.yml` only when its first run ended with
  `monitoring-incomplete`; idempotency markers prevent duplicate rollbacks.
- Set `HAWK_KILL_SWITCH=true` to stop new coordinator and guardian writes
  during an incident.
