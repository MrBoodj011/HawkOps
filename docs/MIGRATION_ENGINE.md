# Guarded migration engine

HawkOps can repair deterministic configuration and source migrations after a
dependency fallback fails repository checks. The engine supports failure
categories for:

- React and Next.js;
- TypeScript;
- ESLint configuration;
- PHP and Composer projects;
- Python projects;
- Dockerfiles;
- GitHub Actions; and
- database schemas.

Support means that HawkOps can safely execute a reviewed recipe for the
ecosystem. It does not mean that HawkOps guesses arbitrary business-logic
changes.

## Repository contract

Add `.github/hawk-migrations.json` to the protected default branch:

```json
{
  "version": 1,
  "recipes": [
    {
      "id": "docker-modern-env",
      "ecosystem": "docker",
      "categories": ["docker"],
      "signals": ["legacy env format"],
      "operations": [
        {
          "type": "replace-exact",
          "file": "Dockerfile",
          "search": "ENV PORT 3000",
          "replacement": "ENV PORT=3000",
          "expectedMatches": 1
        }
      ],
      "verification": ["dockerfile-validate"]
    },
    {
      "id": "python-tool-mode-v2",
      "ecosystem": "python",
      "categories": ["python"],
      "signals": ["legacy tool mode"],
      "operations": [
        {
          "type": "json-set",
          "file": "config/python-tools.json",
          "path": ["tool", "mode"],
          "value": "modern"
        }
      ],
      "verification": ["python-test"]
    }
  ]
}
```

Signals are bounded, case-insensitive literal strings. They are not regular
expressions and cannot execute code.

## Allowed operations

| Operation | Contract |
| --- | --- |
| `replace-exact` | Replaces a bounded literal only when `expectedMatches` equals the actual count |
| `json-set` | Sets one reviewed JSON path; missing paths require `"required": false` |
| `json-delete` | Deletes one reviewed JSON path; optional keys require `"required": false` |

Recipes cannot run shell commands, create files, modify the recipe itself, or
edit dependency manifests and lockfiles. Dependency manifest changes remain
owned by HawkOps's separate npm/Composer guard.

Every target must be an existing regular file inside the repository. Absolute
paths, traversal, symbolic links, prototype keys, unknown fields, oversized
configuration, and ambiguous replacements are rejected.

## Failure repair loop

The executor initially refreshes the lockfile and runs the repository's
existing `check`, `test`, and `build` contracts. If a command fails:

1. HawkOps fingerprints and classifies the bounded error;
2. one matching unused recipe is applied;
3. all guarded commands run again;
4. approved migration files are compared byte-for-byte after verification; and
5. the process repeats at most three times.

The loop stops with a report when the same failure repeats, no recipe matches,
a recipe makes no progress, a check mutates an approved migration file, or an
unexpected file changes. Failed intermediate attempts are never pushed. A
review-gated pull request is created only from the final locally green state.

## Verification and review

The execution artifact contains:

- each root-cause category and fingerprint;
- selected recipe and source;
- exact changed files and operation count;
- every successful verification command;
- final stop reason;
- generated characterization tests and known limits; and
- rollback instructions.

The pull request is never auto-merged. Repository CI and human review remain
required.
