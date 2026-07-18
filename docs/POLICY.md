# Hawk repository policy

Each managed repository can commit `.github/hawk-policy.json`. Policy changes
use the repository's normal pull request, review, and branch-protection flow.
Hawk rejects unknown fields instead of silently ignoring them.

## Example

```json
{
  "dashboardRequired": true,
  "profile": "balanced",
  "reviewers": [
    "maintainer"
  ],
  "securityReviewers": [
    "team:security"
  ]
}
```

User reviewers use their GitHub login. Team reviewers use `team:<slug>`.
Hawk limits each reviewer list to ten entries.

## Profiles

| Profile | Release stability | Unknown licenses | Explicitly denied licenses |
| --- | --- | --- | --- |
| `strict` | 14 days | Block | AGPL 3, BUSL 1.1, SSPL 1.0 |
| `balanced` | 3 days | Warn | BUSL 1.1, SSPL 1.0 |
| `fast` | 1 day | Allow | SSPL 1.0 |

All profiles keep major updates behind explicit approval. Global automerge
remains disabled. The guarded merge queue still requires a low-risk label,
green checks, a current approval, and a clean merge state.

`dashboardRequired` can be set to `false` for a repository that intentionally
operates without a Renovate Dependency Dashboard. Hawk then stops reporting
the missing dashboard as a governance problem.

## Runtime behavior

Before every maintenance run, Hawk:

1. reads the policy from the repository default branch;
2. validates it against the central profile catalog;
3. creates repository-scoped Renovate rules;
4. combines those rules with active package snoozes; and
5. writes an auditable runtime policy artifact.

If a repository policy is malformed or contains an unsupported field, Hawk
freezes dependency updates for that repository only. Other repositories
continue normally, and the compliance report records the validation error.

The onboarding pull request installs the `balanced` profile, a three-wave
canary, SPDX SBOM generation, and the license gate. A repository can switch
profiles later through a reviewed pull request.
