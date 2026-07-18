# Public benchmark

Hawk includes a reproducible benchmark pipeline for detection precision,
recall, F1, remediation success, and median time to merge.

## Current dataset

`benchmarks/fixtures.json` is a synthetic engineering fixture. It verifies the
metric implementation and report format; it is not evidence that Hawk
outperforms another product in production.

Run it locally:

```bash
node scripts/benchmark-report.mjs
```

The **Public benchmark** workflow uploads `benchmark.json` and `benchmark.md`
for 90 days.

## Production benchmark requirements

A publishable comparison must:

1. define the same repository corpus and time window for every tool;
2. publish expected findings before scoring;
3. record false positives and false negatives independently;
4. separate detection from successful remediation;
5. include failures, timeouts, and repositories with incomplete visibility;
6. publish the raw, redacted dataset and metric implementation; and
7. disclose tool versions, configuration, and infrastructure.

Claims must not be copied from the synthetic fixture. Replace it with an
independently reproducible dataset before publishing comparative conclusions.
