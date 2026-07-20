#!/usr/bin/env node

import fs from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

import {
  buildCrossRepositoryImpactGraph,
  queryOsvPackages
} from "./advanced-intelligence.mjs";
import {
  assessPackageThreats,
  buildIncidentPlan,
  calculateBenchmark
} from "./platform-controls.mjs";
import { analyzeLanguageReachability } from "./language-reachability.mjs";
import { verifyDsseEnvelope } from "./provenance.mjs";

function option(args, name) {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : null;
}

async function readJson(filePath) {
  if (!filePath) {
    throw new Error("A JSON input file is required.");
  }
  return JSON.parse(await fs.readFile(path.resolve(filePath), "utf8"));
}

function print(value, output) {
  output.write(`${JSON.stringify(value, null, 2)}\n`);
}

export async function runCli(
  args,
  {
    fetchImplementation = fetch,
    output = process.stdout
  } = {}
) {
  const [command] = args;
  if (command === "scan") {
    const sbom = await readJson(option(args, "--sbom"));
    const offline = args.includes("--offline");
    const packages = sbom.packages || [];
    const vulnerabilities = offline
      ? []
      : await queryOsvPackages(packages, fetchImplementation);
    const result = {
      mode: offline ? "offline" : "online",
      packages: packages.length,
      unknownLicences: packages.filter((entry) =>
        /^(?:NOASSERTION|NONE)?$/i.test(entry.licenseConcluded || "")
      ).length,
      vulnerabilities
    };
    print(result, output);
    return result;
  }
  if (command === "impact") {
    const input = await readJson(option(args, "--input"));
    const result = buildCrossRepositoryImpactGraph(input);
    print(result, output);
    return result;
  }
  if (command === "benchmark") {
    const input = await readJson(option(args, "--input"));
    const result = calculateBenchmark(input.results || input);
    print(result, output);
    return result;
  }
  if (command === "incident") {
    const input = await readJson(option(args, "--input"));
    const result = buildIncidentPlan(input);
    print(result, output);
    return result;
  }
  if (command === "research") {
    const input = await readJson(option(args, "--input"));
    const result = assessPackageThreats(input);
    print(result, output);
    return result;
  }
  if (command === "reachability") {
    const input = await readJson(option(args, "--input"));
    const result = analyzeLanguageReachability({
      files: input.files || [],
      packages: input.packages || [],
      vulnerableSymbols: input.vulnerableSymbols || {}
    });
    print(result, output);
    return result;
  }
  if (command === "verify") {
    const envelope = await readJson(option(args, "--envelope"));
    const publicKey = await fs.readFile(
      path.resolve(option(args, "--key")),
      "utf8"
    );
    const result = {
      valid: verifyDsseEnvelope({ envelope, publicKey })
    };
    print(result, output);
    if (!result.valid) {
      throw new Error("The HawkOps DSSE envelope is invalid.");
    }
    return result;
  }
  throw new Error(
    [
      "Usage:",
      "  hawk scan --sbom <spdx.json> [--offline]",
      "  hawk impact --input <impact.json>",
      "  hawk benchmark --input <results.json>",
      "  hawk incident --input <incident.json>",
      "  hawk research --input <package-metadata.json>",
      "  hawk reachability --input <source-evidence.json>",
      "  hawk verify --envelope <dsse.json> --key <public.pem>"
    ].join("\n")
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runCli(process.argv.slice(2)).catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}
