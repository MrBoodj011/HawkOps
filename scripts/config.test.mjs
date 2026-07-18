import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("config loads all shared files from the mounted Actions source", () => {
  const sourceRoot = fs.mkdtempSync(path.join(os.tmpdir(), "hawk-config-"));
  fs.mkdirSync(path.join(sourceRoot, "scripts"), { recursive: true });
  fs.copyFileSync(
    path.join(root, "default.json"),
    path.join(sourceRoot, "default.json")
  );
  fs.copyFileSync(
    path.join(root, "scripts", "runtime-policy-schema.cjs"),
    path.join(sourceRoot, "scripts", "runtime-policy-schema.cjs")
  );

  const output = execFileSync(
    process.execPath,
    [
      "-e",
      [
        "const config = require(process.argv[1]);",
        "process.stdout.write(JSON.stringify({",
        "  autodiscover: config.autodiscover,",
        "  repositories: config.repositories,",
        "  ruleCount: config.packageRules.length",
        "}));"
      ].join("\n"),
      path.join(root, "config.js")
    ],
    {
      encoding: "utf8",
      env: {
        ...process.env,
        HAWK_CONFIG_SOURCE: sourceRoot,
        RENOVATE_REPOSITORIES: "Cybrense-IT-Services/CBS_WorkSpace"
      }
    }
  );
  const config = JSON.parse(output);

  assert.equal(config.autodiscover, false);
  assert.deepEqual(config.repositories, [
    "Cybrense-IT-Services/CBS_WorkSpace"
  ]);
  assert.ok(config.ruleCount > 0);
});
