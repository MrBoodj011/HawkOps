# Security policy

## Reporting

Do not open a public issue for a vulnerability involving credentials,
repository write access, token handling, or dependency-update execution.

Use the repository's private **Security advisory** reporting flow.

## Credential handling

- Never commit a GitHub App private key.
- Store the App ID as an Actions variable.
- Store the PEM private key as an Actions secret.
- Use short-lived installation tokens generated during each workflow run.
- Restrict the GitHub App installation to approved repositories.
- Review permission changes before accepting them.
- Keep normal dependency releases behind the configured stability window.
- Keep automerge restricted to updates covered by passing repository checks.
- Treat an unavailable Dependabot alert count as unknown, not as zero.
- Keep ChatOps commands restricted to exact command names, trusted repository
  context, and organization member or collaborator associations.
- Keep workflow dispatch and App-authored comments on separate scoped tokens.
- Allow webhook commands only for organizations listed in
  `HAWK_ALLOWED_ORGANIZATIONS`.
- Use separate short-lived tokens for target-organization inspection and
  central report publication.
- Keep Actions restricted to reviewed publishers and immutable commit SHAs.
- Require pull requests, passing checks, and resolved conversations on the
  default branch where the GitHub repository plan supports rulesets.
- Keep `HAWK_KILL_SWITCH` and `HAWK_GLOBAL_KILL_SWITCH` false during normal
  operation and require an organization owner to change them.
- Treat Hawk PR verdicts as policy evidence, not as a replacement for
  repository CI or human review.
- Verify exported sensitive decision comments with `npm run verify-audit`.
- Keep tenant identifiers in authenticated GitHub installation context and
  reject any cross-organization decryption or repository target.
- Keep `/etc/cybrense-hawk/journal.key` outside the repository, readable only
  by the service account, and backed up with the encrypted delivery journal.
- Treat reachability, semantic-surface, and exploit evidence as untrusted until
  it comes from a protected branch or reviewed workflow.
- Never use a `Safe` verdict to bypass required checks, review, or a protected
  production environment.

If a private key may have been exposed, revoke it immediately in the GitHub App
settings, generate a new key, replace the Actions secret, and inspect recent
workflow and audit logs.

## GitHub-only data

Hawk keeps approvals, reports, run history, alerts, and pull requests inside
GitHub. The deployed service exposes only the signed webhook and a minimal
health endpoint. It does not expose repository reports or persist dashboard
snapshots.

Accepted webhook deliveries are persisted only in the encrypted operational
journal required for idempotency, retry, replay, and dead-letter recovery.
Payload envelopes are tenant-scoped and authenticated; report snapshots remain
GitHub-only.

## Platform limitations

Private repositories on GitHub Free cannot enable every repository ruleset or
code-scanning feature. Hawk reports an unsupported plan as a blocked control;
it does not claim that the control is active. Enable GitHub Pro, Team, or
Advanced Security as required before treating those checks as enforced.
