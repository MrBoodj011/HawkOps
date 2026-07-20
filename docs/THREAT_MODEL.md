# HawkOps threat model

This threat model covers the GitHub-native HawkOps control plane, short-lived
GitHub App tokens, repository write operations, dependency evidence, and
cross-organization isolation.

## Trust boundaries

1. **GitHub event boundary:** issue comments, pull-request metadata, patches,
   package names, failure logs, and repository files are untrusted input.
2. **Installation boundary:** every organization and selected repository is a
   separate authorization boundary.
3. **Workflow boundary:** GitHub Actions jobs receive only the permissions and
   short-lived tokens required for one operation.
4. **Write boundary:** generated branches and pull requests remain subject to
   protected-branch checks, review, and conversation resolution.
5. **Evidence boundary:** reachability, SBOM, VEX, Scorecard, and semantic
   evidence is advisory until verified from a protected ref.
6. **Runner boundary:** workflow code executes on a disposable JIT runner
   instance under an identity different from the root controller. The
   controller credential remains outside the job environment and process
   boundary, and the complete instance directory is deleted after one job.

## Primary threats and controls

| Threat | Impact | Required controls |
| --- | --- | --- |
| Prompt, shell, or Markdown injection through repository data | Arbitrary commands or misleading review evidence | No shell construction from event text; bounded parsers; Markdown escaping; deterministic fuzz tests |
| GitHub App private-key exposure | Organization-wide token minting | Actions secret storage, key rotation, short-lived installation tokens, no key files, installation audit |
| Cross-organization confused deputy | Read or write access outside the caller tenant | Authenticated installation owner, organization allowlist, repository-scope token, encrypted tenant envelope, denied-repository pilot assertion |
| Duplicate or replayed delivery | Repeated branches, comments, or rollbacks | App-authored idempotency markers, bounded delivery identifiers, replay-safe stage state |
| Mutable third-party Action | Supply-chain execution compromise | Selected publishers and immutable 40-character Action SHAs |
| Persistent self-hosted runner compromise | A malicious job survives, reads the controller token, or receives later credentials | Repository-scoped JIT registration, separate controller/job identities, one-job runners, sanitized process environment, workspace deletion, no production host |
| Malicious compiler or test output | Arbitrary file writes or commands | Diagnostic-only paths, no recipe commands, no symlinks, protected path denylist, file/edit limits |
| False reachability claim | Unsafe dependency accepted | Language-aware bounded traces, explicit `unknown`, no automatic `unreachable` without protected evidence |
| Partial cross-repository rollout | Provider/consumer incompatibility | Ordered stages, predecessor gates, replay-safe completion state, review-gated rollback |
| GitHub outage or rate limit | Lost event or incomplete remediation | Bounded retry, token bucket, circuit breaker, recovery polling, failure issue, manual replay |
| Rollback failure | Production regression remains active | Dead-letter evidence, actionable failure issue, kill switch, incident freeze, human escalation |

## Security verification

- `node scripts/security-audit.mjs` checks workflow pins, dangerous triggers,
  broad permissions, credential-shaped files, App permission drift, and Action
  policy.
- `node --test scripts/security-fuzz.test.mjs scripts/adversarial-audit.test.mjs`
  uses the pinned `fast-check`
  property engine and reproducible seeds to send untrusted values through
  command, repair-path, and delivery-id parsers, and verifies that hostile
  workflow fixtures are blocked.
- `node scripts/production-pilot.mjs` exercises outage, expired-token,
  duplicate-delivery, rate-limit, partial-rollout, and rollback-failure
  invariants.
- **HawkOps P0 production pilot** validates live installation isolation in an
  explicitly authorized non-production repository.

## Independent review gate

The automated controls do not constitute an independent penetration test.
Before treating HawkOps as an unattended production control, commission a review
covering GitHub App permissions, workflow injection, token scope, tenant
isolation, package-manager adapters, rollback behavior, and incident response.
Track findings through private GitHub Security Advisories and record the
reviewed commit SHA and remediation release. The complete evidence checklist is
in [`SECURITY_REVIEW.md`](SECURITY_REVIEW.md).
