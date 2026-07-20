# Public benchmark

HawkOps ships a versioned, tool-neutral corpus and a deterministic scorer for
precision, false-positive rate, recall, F1, remediation success, and median
time-to-green.

## Versioned corpus

The first corpus is `benchmarks/corpus/v1/cases.json`. Expected outcomes are
committed before a tool execution is scored. Every run must:

- identify the exact tool version and configuration;
- cover every corpus case exactly once;
- preserve missed findings and failed remediation attempts;
- use the same expected outcomes for HawkOps, Dependabot, and Renovate; and
- publish a SHA-256 digest of the corpus with the report.

Run the checked-in engineering baseline:

```bash
node scripts/benchmark-report.mjs
```

The result is written to `reports/benchmark/benchmark.json` and
`reports/benchmark/benchmark.md`.

## Evidence qualification

The checked-in `engineering-baseline.json` validates adapters and scoring. It
is deliberately labelled **not independently verified** and must not be used
as a production superiority claim.

A run may use `independent-public` only when its raw observations, public
repository fixtures, tool versions, configuration, runner logs, failures, and
time window are reproducible by another party. HawkOps never silently promotes an
engineering baseline into an independent benchmark.

## Adding a corpus version

1. Add a new immutable directory such as `benchmarks/corpus/v2`.
2. Freeze expected results before executing any tool.
3. Include safe updates, breaking changes, false-positive controls, security
   updates, and failed remediation.
4. Execute every tool with equivalent repository access and runner limits.
5. Publish the raw execution JSON and workflow artifacts.
6. Document unavailable evidence as unavailable, never as success.

The **Public benchmark** workflow uploads the complete scored evidence for 90
days.
