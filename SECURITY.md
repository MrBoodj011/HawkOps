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

If a private key may have been exposed, revoke it immediately in the GitHub App
settings, generate a new key, replace the Actions secret, and inspect recent
workflow and audit logs.
