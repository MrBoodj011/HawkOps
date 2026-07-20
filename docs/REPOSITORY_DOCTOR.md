# Repository Doctor and dependency intelligence

`/hawk doctor` is a read-only repository assessment. It uses evidence visible
to the repository-scoped GitHub App token and public package registries. It
does not edit code, settings, workflows, dependencies, or pull requests.

## Repository assessment

The doctor returns a health score, a status, category counts, evidence, and a
specific recommendation for every finding.

| Category | Evidence inspected |
| --- | --- |
| Security | App permissions, default-branch protection, open-source static analysis, secret scanning, Dependabot alerts, lockfiles, and CODEOWNERS |
| CI | Workflow coverage, HawkOps canary visibility, validation workflow naming, and event automation |
| Tests | Code/test layout and visible coverage configuration |
| Dependencies | Bounded npm registry and supply-chain evidence from the repository SBOM |
| Architecture | Package boundaries, workspace signals, archived state, and root-level code concentration |
| Performance | Large tracked files, generated output, source maps, and ignore rules |
| Documentation | README, licence, security policy, and contribution guide |

The score is a prioritization heuristic, not a security certification. Missing
evidence is reported as missing or unavailable and is never converted into a
safe result.

## Dependency evidence

For up to five npm packages identified by the repository SPDX SBOM, HawkOps
collects bounded public evidence:

- npm deprecation and replacement notices;
- latest publication time and weekly downloads;
- current and previous release maintainer sets;
- package provenance or signatures when the registry exposes them;
- source repository archived state;
- `preinstall`, `install`, and `postinstall` script behavior; and
- high-popularity npm search results close to the requested package name.

HawkOps can report:

- `abandoned` for explicit deprecation, an archived source repository, or an
  old low-adoption package;
- `maintainer-takeover` when the complete maintainer set changed between
  releases;
- `typosquatting` when a low-confidence package name is one edit away from a
  high-popularity search result;
- `malicious-install-script` when a lifecycle script executes a network or
  shell-capable command;
- `weak-reputation` for very low public adoption; and
- `replacement` when the registry deprecation notice names a valid npm
  package.

Every signal includes severity, confidence, bounded evidence, and a
recommendation. HawkOps blocks only high-confidence combinations or dangerous
script evidence. Registry outages remain `unavailable`; they do not produce a
clean verdict.

## Limits

- Repository architecture is inferred from the Git tree and language summary;
  HawkOps does not claim to understand business architecture from filenames.
- Popular and stable packages can release infrequently. Age alone does not
  mark a package abandoned; the stale heuristic also requires low adoption.
- Maintainer changes and install scripts require human review. They are risk
  evidence, not an accusation.
- The npm scan is deliberately capped to protect GitHub and registry rate
  limits. Use `/hawk explain <package>` or `/hawk preview <package>` for a
  focused package assessment.
