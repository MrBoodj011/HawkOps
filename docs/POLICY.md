# HawkOps repository policy

Each managed repository can commit `.github/hawk-policy.json`. Policy changes
use the repository's normal pull request, review, and branch-protection flow.
HawkOps rejects unknown fields instead of silently ignoring them.

## Example

```json
{
  "approvedRegistries": [
    "https://registry.npmjs.org"
  ],
  "dashboardRequired": true,
  "deniedPackages": [
    "unmaintained-package"
  ],
  "maintenanceWindows": [
    "after 04:00 and before 07:00 on monday"
  ],
  "maximumRiskScore": 75,
  "profile": "balanced",
  "reachabilityRequired": false,
  "reviewers": [
    "maintainer"
  ],
  "scorecardMinimum": 6,
  "securityReviewers": [
    "team:security"
  ]
}
```

User reviewers use their GitHub login. Team reviewers use `team:<slug>`.
HawkOps limits each reviewer list to ten entries.

## Profiles

| Profile | Release stability | Unknown licenses | Explicitly denied licenses |
| --- | --- | --- | --- |
| `strict` | 14 days | Block | AGPL 3, BUSL 1.1, SSPL 1.0 |
| `balanced` | 3 days | Warn | BUSL 1.1, SSPL 1.0 |
| `fast` | 1 day | Allow | SSPL 1.0 |

## Repository fields

| Field | Purpose |
| --- | --- |
| `profile` | Selects `strict`, `balanced`, or `fast` defaults |
| `dashboardRequired` | Reports a missing Dependency Dashboard when true |
| `reviewers` | Routes normal updates to users or `team:<slug>` |
| `securityReviewers` | Routes major updates to security reviewers |
| `approvedRegistries` | Restricts Renovate registry URLs to reviewed HTTPS endpoints |
| `deniedPackages` | Prevents matching packages from receiving update branches |
| `maintenanceWindows` | Applies reviewed Renovate schedules to this repository |
| `maximumRiskScore` | Blocks a HawkOps PR verdict above this 0-100 score |
| `reachabilityRequired` | Requires useful reachability evidence for elevated vulnerability risk |
| `scorecardMinimum` | Blocks an available OpenSSF Scorecard below this 0-10 score |
| `incidentMode` | Freezes policy approval while incident containment is active |

The profile supplies defaults for maximum risk, reachability, Scorecard, release
age, and licence handling. A repository can tighten those controls without
weakening global branch protection, checks, or review requirements.

All profiles keep major updates behind explicit approval. Global automerge
remains disabled. The guarded merge queue still requires a low-risk label,
green checks, a current approval, and a clean merge state.

`dashboardRequired` can be set to `false` for a repository that intentionally
operates without a Renovate Dependency Dashboard. HawkOps then stops reporting
the missing dashboard as a governance problem.

## Runtime behavior

Before every maintenance run, HawkOps:

1. reads the policy from the repository default branch;
2. validates it against the central profile catalog;
3. creates repository-scoped Renovate rules;
4. combines those rules with active package snoozes; and
5. writes an auditable runtime policy artifact.

If a repository policy is malformed or contains an unsupported field, HawkOps
freezes dependency updates for that repository only. Other repositories
continue normally, and the compliance report records the validation error.

The onboarding pull request installs the `balanced` profile, a three-wave
canary, SPDX SBOM generation, and the license gate. A repository can switch
profiles later through a reviewed pull request.

Security evidence contracts are documented in
[`INTELLIGENCE.md`](INTELLIGENCE.md).
