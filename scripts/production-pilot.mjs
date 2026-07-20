import fs from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { runProductionFailureSimulation } from "./fault-injection.mjs";

export function buildPilotMarkdown(report) {
  return [
    "# HawkOps P0 production pilot",
    "",
    `Result: **${report.passed ? "passed" : "failed"}**`,
    "",
    "| Scenario | Result |",
    "| --- | --- |",
    ...report.scenarios.map(
      (scenario) =>
        `| ${scenario.name} | ${scenario.passed ? "passed" : "failed"} |`
    ),
    "",
    "The live cross-organization command test is executed separately with a",
    "short-lived GitHub App token and an explicitly authorized pilot repository.",
    ""
  ].join("\n");
}

export async function main() {
  const report = await runProductionFailureSimulation();
  const directory = path.resolve("reports", "p0-pilot");
  await fs.mkdir(directory, { recursive: true });
  await fs.writeFile(
    path.join(directory, "fault-simulation.json"),
    `${JSON.stringify(report, null, 2)}\n`
  );
  const markdown = buildPilotMarkdown(report);
  await fs.writeFile(path.join(directory, "fault-simulation.md"), markdown);
  if (process.env.GITHUB_STEP_SUMMARY) {
    await fs.appendFile(process.env.GITHUB_STEP_SUMMARY, markdown);
  }
  console.log(
    `P0 pilot simulation: ${report.summary.passed}/${report.summary.total} scenarios passed.`
  );
  if (!report.passed) {
    process.exitCode = 2;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}
