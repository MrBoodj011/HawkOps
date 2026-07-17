# Contributing

Changes to bot permissions, repository allowlists, token handling, update
grouping, or automerge policy require explicit maintainer review.

Before opening a pull request:

1. Run `npm run check`.
2. Keep credentials and generated private keys out of the repository.
3. Explain the effect on existing target repositories.
4. Include a dry-run result for behavior changes.
5. Add or update tests for report and policy behavior.

New repositories must be introduced in dry-run mode before write mode is used.
