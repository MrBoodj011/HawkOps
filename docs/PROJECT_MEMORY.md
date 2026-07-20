# Project Memory and Clear Decisions

HawkOps builds repository-specific context directly from GitHub. It does not use
an external dashboard, shared cross-tenant cache, or unreviewed pull request as
trusted memory.

## Evidence sources

For each dependency pull request, HawkOps reads:

- up to 20 recently merged pull requests;
- the latest approved reviews on up to 10 of those pull requests;
- `.github/CODEOWNERS`, `CODEOWNERS`, or `docs/CODEOWNERS`;
- repository manifests such as `package.json` and `composer.json`;
- formatting, compiler, static-analysis, test, and GitHub Actions
  configuration files.

Open, rejected, and unmerged pull requests are excluded from accepted-change
history. Bot approvals and an author's self-approval are excluded from learned
reviewer history.

## What HawkOps learns

The resulting memory is scoped to one `owner/repository` and includes:

- recent accepted change titles and labels;
- reviewers whose latest review approved a merged pull request;
- CODEOWNERS routes;
- repository test, lint, typecheck, check, and verification commands;
- detectable coding and CI conventions;
- a low, medium, or high confidence level based on available evidence.

HawkOps adds learned commands to the required test plan and uses historical
reviewers or CODEOWNERS for review guidance. The PR Check shows the memory
confidence and evidence it used.

## Safety boundary

Project Memory is advisory context. It can add tests and review requirements,
but it cannot:

- lower the calculated risk score;
- override a denied dependency or licence;
- override reachability, exploit, policy, or incident-mode blocks;
- treat missing evidence as proof of safety;
- auto-merge a pull request.

Memory is rebuilt from the target repository through its short-lived,
repository-scoped GitHub App token. No context is shared between repositories
or organisations.

## Clear Decision

Every HawkOps PR Check returns exactly one canonical verdict:

| Verdict | Check conclusion | Meaning |
| --- | --- | --- |
| `Safe` | success | All available policy and evidence gates passed. Repository CI and review remain authoritative. |
| `Review required` | neutral | The change needs a human decision because of risk, compatibility, evidence, or policy-review signals. |
| `Blocked` | failure | A critical-risk or mandatory policy gate failed. |

The check and PR comment include machine-readable reason codes such as
`risk-review-threshold`, `breaking-change`, `licence-policy`, and
`repository-policy`. When several signals exist, the strictest verdict wins.
