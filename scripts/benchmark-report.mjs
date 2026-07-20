import fs from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

import crypto from "node:crypto";

function ratio(numerator, denominator) {
  return denominator ? numerator / denominator : 0;
}

function median(values) {
  const sorted = [...values].sort((left, right) => left - right);
  if (!sorted.length) {
    return null;
  }
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2
    ? sorted[middle]
    : (sorted[middle - 1] + sorted[middle]) / 2;
}

export function validateBenchmark(corpus, execution) {
  if (
    corpus?.schemaVersion !== 2 ||
    !/^\d+\.\d+\.\d+$/.test(corpus.version || "") ||
    !Array.isArray(corpus.cases) ||
    !corpus.cases.length
  ) {
    throw new Error("Invalid versioned benchmark corpus.");
  }
  if (
    execution?.schemaVersion !== 2 ||
    !["engineering-baseline", "independent-public"].includes(
      execution.qualification
    ) ||
    !Array.isArray(execution.runs) ||
    !execution.runs.length
  ) {
    throw new Error("Invalid benchmark execution.");
  }
  const caseIds = new Set();
  for (const value of corpus.cases) {
    if (
      !/^[a-z0-9][a-z0-9-]{2,79}$/.test(value.id || "") ||
      caseIds.has(value.id) ||
      typeof value.expected?.finding !== "boolean"
    ) {
      throw new Error(`Invalid or duplicate benchmark case: ${value.id || "unknown"}.`);
    }
    caseIds.add(value.id);
  }
  for (const run of execution.runs) {
    if (!run.tool || !run.version || !Array.isArray(run.observations)) {
      throw new Error("Every benchmark run needs a tool, version, and observations.");
    }
    const observed = new Set();
    for (const observation of run.observations) {
      if (!caseIds.has(observation.caseId) || observed.has(observation.caseId)) {
        throw new Error(
          `Unknown or duplicate benchmark observation: ${observation.caseId}.`
        );
      }
      observed.add(observation.caseId);
    }
    if (observed.size !== caseIds.size) {
      throw new Error(`${run.tool} does not cover the complete corpus.`);
    }
  }
  return true;
}

export function scoreBenchmark(corpus, execution) {
  validateBenchmark(corpus, execution);
  const expected = new Map(corpus.cases.map((value) => [value.id, value.expected]));
  return execution.runs
    .map((run) => {
      let truePositives = 0;
      let falsePositives = 0;
      let falseNegatives = 0;
      let remediationAttempts = 0;
      let remediationSuccesses = 0;
      const timeToGreen = [];
      for (const observation of run.observations) {
        const target = expected.get(observation.caseId);
        if (target.finding && observation.detected) {
          truePositives += 1;
        } else if (!target.finding && observation.detected) {
          falsePositives += 1;
        } else if (target.finding && !observation.detected) {
          falseNegatives += 1;
        }
        if (
          target.finding &&
          !["not-attempted", "not-required"].includes(observation.remediation)
        ) {
          remediationAttempts += 1;
          if (["success", "review"].includes(observation.remediation)) {
            remediationSuccesses += 1;
          }
        }
        if (Number.isFinite(observation.timeToGreenMinutes)) {
          timeToGreen.push(observation.timeToGreenMinutes);
        }
      }
      const precision = ratio(
        truePositives,
        truePositives + falsePositives
      );
      const recall = ratio(
        truePositives,
        truePositives + falseNegatives
      );
      return {
        falsePositiveRate: Number(
          ratio(falsePositives, falsePositives + truePositives).toFixed(3)
        ),
        f1: Number(ratio(2 * precision * recall, precision + recall).toFixed(3)),
        medianTimeToGreenMinutes: median(timeToGreen),
        precision: Number(precision.toFixed(3)),
        recall: Number(recall.toFixed(3)),
        remediationSuccess: Number(
          ratio(remediationSuccesses, remediationAttempts).toFixed(3)
        ),
        tool: run.tool,
        version: run.version
      };
    })
    .sort((left, right) => right.f1 - left.f1);
}

export function renderBenchmark(results, {
  corpus,
  description = "",
  qualification
} = {}) {
  const independent = qualification === "independent-public";
  return [
    "# HawkOps dependency automation benchmark",
    "",
    description ? `> ${description}` : "",
    "",
    `- Corpus: \`${corpus?.id || "unknown"}@${corpus?.version || "unknown"}\``,
    `- Cases: **${corpus?.cases?.length || 0}**`,
    `- Qualification: **${qualification || "unknown"}**`,
    `- Comparative claim: **${independent ? "independently reproducible" : "not independently verified"}**`,
    "",
    "| Tool | Version | Precision | False positives | Recall | F1 | Remediation success | Median time-to-green |",
    "| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |",
    ...results.map(
      (result) =>
        `| ${result.tool} | ${result.version} | ${(result.precision * 100).toFixed(1)}% | ${(result.falsePositiveRate * 100).toFixed(1)}% | ${(result.recall * 100).toFixed(1)}% | ${result.f1.toFixed(3)} | ${(result.remediationSuccess * 100).toFixed(1)}% | ${result.medianTimeToGreenMinutes ?? "N/A"} min |`
    ),
    "",
    independent
      ? "_The raw corpus, tool versions, configurations, and observations are part of the published evidence._"
      : "_This run validates the scoring harness. Do not present it as proof that one product outperforms another in production._"
  ]
    .filter(Boolean)
    .join("\n");
}

async function main() {
  const executionPath = path.resolve(
    process.env.HAWK_BENCHMARK_INPUT ||
      "benchmarks/corpus/v1/engineering-baseline.json"
  );
  const execution = JSON.parse(await fs.readFile(executionPath, "utf8"));
  const corpusPath = path.resolve(
    process.env.HAWK_BENCHMARK_CORPUS || execution.corpus
  );
  const corpusContent = await fs.readFile(corpusPath, "utf8");
  const corpus = JSON.parse(corpusContent);
  const results = scoreBenchmark(corpus, execution);
  const outputDirectory = path.resolve("reports/benchmark");
  await fs.mkdir(outputDirectory, { recursive: true });
  const integrity = crypto
    .createHash("sha256")
    .update(corpusContent)
    .digest("hex");
  await Promise.all([
    fs.writeFile(
      path.join(outputDirectory, "benchmark.json"),
      `${JSON.stringify(
        {
          corpus: {
            id: corpus.id,
            integrity: `sha256:${integrity}`,
            version: corpus.version
          },
          execution,
          metrics: results
        },
        null,
        2
      )}\n`
    ),
    fs.writeFile(
      path.join(outputDirectory, "benchmark.md"),
      `${renderBenchmark(results, {
        corpus,
        description: execution.description,
        qualification: execution.qualification
      })}\n`
    )
  ]);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}
