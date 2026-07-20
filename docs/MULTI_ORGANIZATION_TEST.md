# Multi-organization verification

HawkOps isolates each organization by GitHub App installation, repository scope,
short-lived token, allowlist, audit trail, and tenant-derived encryption.

## Automated isolation checks

`scripts/multi-organization.test.mjs` verifies that:

- an allowed organization can submit a trusted command;
- the same payload is rejected when its owner is not allowlisted;
- a repository cannot claim a different owner through its full name;
- encrypted tenant data cannot be decrypted by another organization.

`scripts/organization-governance.test.mjs` additionally verifies that:

- each organization resolves only its own policy and retention settings;
- delegated administrators remain scoped to their organization;
- repository patterns cannot cross organization boundaries; and
- a resolved policy cannot be reused for another organization.

These tests run in `npm run check` and on every pull request.

## Live installation test

Use a dedicated, non-production repository in an organization other than the
HawkOps owner:

1. install the public `hawkops-maintainer` GitHub App for only the test repository;
2. add the organization to `HAWK_ALLOWED_ORGANIZATIONS`;
3. onboard that repository in dry-run mode, then apply;
4. run **HawkOps command E2E** with the external organization, repository, and
   dashboard issue;
5. exercise `status,doctor,apply,retry`;
6. confirm all bot comments and pull requests are attributed to
   `hawkops-maintainer[bot]`;
7. run **HawkOps installation audit** and retain its Actions artifact;
8. uninstall the test installation or keep it restricted to that repository.

Never reuse a production repository for destructive E2E scenarios. The live
test is successful only when the App token cannot read an unselected repository
in the same organization.
