# GitHub App permission audit

HawkOps uses a GitHub App so every workflow can exchange the App private key for
a short-lived installation token with only the repositories and permissions
needed by that operation. No user token is used for normal maintenance.

This document is the reviewed permission contract for the public
`hawkops-maintainer` App. Any permission increase requires a pull request, a security
review, updated tests, and an installation audit.

## Repository permissions

| Permission | Level | Required operation | Write boundary |
| --- | --- | --- | --- |
| Actions | Write | Dispatch approved HawkOps workflows, zero-day remediation, cancel targeted runs, and inspect run conclusions | HawkOps workflows only |
| Administration | Read | Inspect branch protection, rulesets, merge settings, and repository security configuration | No administration writes |
| Checks | Write | Publish the HawkOps PR Reviewer, dependency-focused HawkOps PR Check, and exact-line findings | Pull requests evaluated by HawkOps |
| Commit statuses | Write | Publish update and remediation state for guarded branches | HawkOps-created dependency branches |
| Contents | Write | Create update branches, refresh lockfiles, onboard configuration, and open rollback branches | Installation-selected repositories |
| Dependabot alerts | Read | Correlate visible advisories with OSV, EPSS, reachability, remediation SLAs, and zero-day exposure | No alert mutation |
| Deployments | Read | Monitor deployment conclusions for the exact merged dependency commit | No deployment creation or mutation |
| Issues | Write | Maintain dependency dashboards, zero-day containment markers, weekly digests, alerts, and trusted ChatOps replies | HawkOps-labeled issues |
| Metadata | Read | Resolve repository identity and installation scope | Required by GitHub for every App |
| Pull requests | Write | Open, update, label, comment on, and close HawkOps pull requests | HawkOps-authored or explicitly targeted PRs |
| Workflows | Write | Update immutable GitHub Action pins and onboard the repository-owned HawkOps workflow | Workflow updates still require protected-branch review |

## Organization permissions

| Permission | Level | Required operation |
| --- | --- | --- |
| Members | Read | Verify that ChatOps actors belong to an allowed organization |

## Why the write permissions are not global writes

The App installation may cover several repositories, but each operation asks
GitHub for a new installation token with an explicit repository list and a
reduced permission set. GitHub revokes the token when the workflow ends.
Commands also require:

1. an allowed organization;
2. an open, correctly labeled HawkOps Dependency Dashboard;
3. a trusted organization member or repository collaborator;
4. an exact documented `/hawk` command;
5. idempotency evidence showing that the event was not processed already.

Organization-wide zero-day response creates two independent short-lived
tokens: one scoped to the target organization repositories for SBOM inspection
and containment, and one scoped only to `MrBoodj011/HawkOps` for
dispatching the reviewed maintenance workflow. A target-organization token is
never reused as a central control token.

`HAWK_KILL_SWITCH` blocks write-oriented commands during an incident. Protected
branches, required checks, CODEOWNERS review, and conversation resolution remain
authoritative; a HawkOps verdict never bypasses them.

## Audit procedure

Run the GitHub-native **HawkOps installation audit** workflow after:

- changing App permissions or repository selection;
- adding an organization installation;
- rotating the App private key;
- changing a workflow that creates installation tokens.

The audit compares every visible installation against the permission contract
and uploads a report to the workflow run. `/hawk doctor` checks the selected
repository from the same contract.

After adding the Post-Merge Guardian to an existing App, approve the new
**Deployments: read** permission on each installation before expecting
deployment-aware rollback protection. Check-run and commit-status monitoring
continues to work independently.

For a manual review:

```bash
npm run audit-installations
```

The command requires `HAWK_APP_ID` and `HAWK_PRIVATE_KEY` in the environment.
Never pass the private key on the command line or commit it to a file.

## Permission reduction policy

When a capability is removed, remove its App permission in the same release.
When GitHub adds a narrower permission that covers an existing operation,
prefer the narrower permission. HawkOps must remain functional with no OAuth user
tokens, no classic personal access token, and no external webhook receiver.
