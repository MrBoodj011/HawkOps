# Cross-organization governance

HawkOps keeps organization policy separate through GitHub App installations,
repository-scoped tokens, tenant-derived encryption, and a versioned
governance registry.

`governance/organizations.json` defines:

- a policy profile per organization;
- repository name patterns covered by HawkOps;
- GitHub artifact retention from 7 to 400 days; and
- delegated organization administrators.

Resolve and validate a policy locally:

```bash
HAWK_ORG=Cybrense-IT-Services npm run governance
```

The weekly workflow resolves the selected organization's retention before it
uploads evidence. An unknown organization or out-of-scope repository fails
closed.

Delegated administrators never receive a reusable token from HawkOps. They must
still pass repository permission checks for write commands. Delegation only
adds a reviewed governance identity; GitHub repository authorization remains
authoritative.

## Isolation rules

- Organization slugs and delegated logins are strictly validated.
- A resolved policy carries its organization identity.
- Reusing a policy for another organization is rejected.
- Repository patterns are evaluated only inside the selected organization.
- Missing policy is an error, not an implicit global default.
- Retention and policy overrides cannot leak across organizations.

The automated test suite covers delegated administration, repository scope,
retention bounds, and cross-organization policy rejection.
