import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { runCli } from "./hawk-cli.mjs";

async function fixture(name, value) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "hawk-cli-"));
  const filePath = path.join(directory, name);
  await fs.writeFile(filePath, JSON.stringify(value));
  return filePath;
}

function sink() {
  let value = "";
  return {
    output: {
      write(chunk) {
        value += chunk;
      }
    },
    value: () => value
  };
}

test("offline CLI scans an SPDX document without network access", async () => {
  const filePath = await fixture("sbom.json", {
    packages: [
      { licenseConcluded: "MIT", name: "safe" },
      { licenseConcluded: "NOASSERTION", name: "unknown" }
    ]
  });
  const stream = sink();
  const result = await runCli(
    ["scan", "--sbom", filePath, "--offline"],
    {
      fetchImplementation: async () => {
        throw new Error("Network must not be used.");
      },
      output: stream.output
    }
  );
  assert.equal(result.mode, "offline");
  assert.equal(result.unknownLicences, 1);
  assert.match(stream.value(), /"packages": 2/);
});

test("CLI builds cross-repository impact and incident plans", async () => {
  const impactFile = await fixture("impact.json", {
    changedPackages: ["shared"],
    repositories: [
      {
        dependencies: ["shared"],
        dependents: ["web"],
        name: "Example/api",
        services: ["api"]
      }
    ]
  });
  const incidentFile = await fixture("incident.json", {
    affectedPackages: ["shared"],
    owners: ["security"],
    repositories: ["Example/api"],
    vulnerability: "CVE-2026-12345"
  });
  assert.equal(
    (
      await runCli(["impact", "--input", impactFile], {
        output: sink().output
      })
    ).impacted[0].repository,
    "Example/api"
  );
  assert.equal(
    (
      await runCli(["incident", "--input", incidentFile], {
        output: sink().output
      })
    ).mergeAllowed,
    false
  );
});

test("CLI reports language-aware reachability evidence", async () => {
  const inputFile = await fixture("reachability.json", {
    files: [
      {
        path: "src/main.ts",
        content: [
          'import { vulnerable } from "example-package";',
          "function main() {",
          "  vulnerable();",
          "}",
          "main();"
        ].join("\n")
      }
    ],
    packages: ["example-package"],
    vulnerableSymbols: {
      "example-package": ["vulnerable"]
    }
  });
  const result = await runCli(["reachability", "--input", inputFile], {
    output: sink().output
  });
  assert.equal(result.packages["example-package"].status, "reachable");
  assert.ok(result.traces.length > 0);
});
