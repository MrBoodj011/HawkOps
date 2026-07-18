import fs from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { calculateBenchmark } from "./platform-controls.mjs";

export function renderBenchmark(results, description = "") {
  return [
    "# Hawk dependency automation benchmark",
    "",
    description ? `> ${description}` : "",
    "",
    "| Tool | Precision | Recall | F1 | Remediation success | Median merge time |",
    "| --- | ---: | ---: | ---: | ---: | ---: |",
    ...results.map(
      (result) =>
        `| ${result.tool} | ${(result.precision * 100).toFixed(1)}% | ${(result.recall * 100).toFixed(1)}% | ${result.f1.toFixed(3)} | ${(result.remediationSuccess * 100).toFixed(1)}% | ${result.medianTimeToMergeHours}h |`
    ),
    "",
    "_Publish real comparative claims only after replacing the synthetic fixtures with independently reproducible production datasets._"
  ]
    .filter(Boolean)
    .join("\n");
}

async function main() {
  const input = JSON.parse(
    await fs.readFile(
      path.resolve(process.env.HAWK_BENCHMARK_INPUT || "benchmarks/fixtures.json"),
      "utf8"
    )
  );
  const results = calculateBenchmark(input.results);
  const outputDirectory = path.resolve("reports/benchmark");
  await fs.mkdir(outputDirectory, { recursive: true });
  await Promise.all([
    fs.writeFile(
      path.join(outputDirectory, "benchmark.json"),
      `${JSON.stringify({ ...input, metrics: results }, null, 2)}\n`
    ),
    fs.writeFile(
      path.join(outputDirectory, "benchmark.md"),
      `${renderBenchmark(results, input.description)}\n`
    )
  ]);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}

