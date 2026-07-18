import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import {
  executeRemediation,
  updateManifest,
  validateManifestMutation
} from "./remediation-executor.mjs";

test("npm manifest update preserves the existing dependency constraint", () => {
  const result = updateManifest({
    adapter: "npm",
    content: `${JSON.stringify({
      devDependencies: { eslint: "^9.39.0" }
    }, null, 2)}\n`,
    packageName: "eslint",
    version: "9.41.2"
  });
  assert.equal(JSON.parse(result.content).devDependencies.eslint, "^9.41.2");
  assert.equal(result.change.section, "devDependencies");
});

test("manifest guard rejects a second dependency mutation", () => {
  assert.throws(
    () =>
      validateManifestMutation({
        adapter: "npm",
        finalDocument: {
          dependencies: {
            react: "^18.3.2",
            zod: "^4.0.0"
          }
        },
        originalDocument: {
          dependencies: {
            react: "^18.3.0",
            zod: "^3.0.0"
          }
        },
        packageName: "react",
        version: "18.3.2"
      }),
    /outside the requested dependency/
  );
});

test("guarded executor rejects unexpected source changes", async () => {
  const workspace = await fs.mkdtemp(path.join(os.tmpdir(), "hawk-remediation-"));
  const reports = path.join(workspace, "..", `${path.basename(workspace)}-reports`);
  await fs.writeFile(
    path.join(workspace, "package.json"),
    `${JSON.stringify({
      dependencies: { react: "^18.3.0" },
      scripts: {}
    }, null, 2)}\n`
  );
  const runner = async (command, args) => {
    if (command === "git") {
      assert.deepEqual(args, [
        "status",
        "--porcelain=v1",
        "--untracked-files=all"
      ]);
      return { code: 0, output: " M package.json\n?? src/app.js\n" };
    }
    assert.equal(command, "npm");
    assert.equal(args.includes("--ignore-scripts"), true);
    return { code: 0, output: "" };
  };
  await assert.rejects(
    executeRemediation({
      plan: {
        autonomous: {
          adapter: "npm",
          allowedFiles: ["package.json", "package-lock.json"],
          executable: true
        },
        current: "18.3.0",
        fallbackVersion: "18.3.2",
        packageName: "react"
      },
      reportDirectory: reports,
      runner,
      workspace
    }),
    /unexpected files/
  );
  const report = JSON.parse(
    await fs.readFile(path.join(reports, "remediation-execution.json"), "utf8")
  );
  assert.equal(report.status, "failed");
});

test("guarded executor records a successful dependency-only change", async () => {
  const workspace = await fs.mkdtemp(path.join(os.tmpdir(), "hawk-remediation-"));
  const reports = path.join(workspace, "..", `${path.basename(workspace)}-reports`);
  await fs.writeFile(
    path.join(workspace, "composer.json"),
    `${JSON.stringify({
      require: { "vendor/package": "^2.1.0" },
      scripts: {}
    }, null, 2)}\n`
  );
  const runner = async (command) =>
    command === "git"
      ? { code: 0, output: " M composer.json\n M composer.lock\n" }
      : { code: 0, output: "" };
  const report = await executeRemediation({
    plan: {
      autonomous: {
        adapter: "composer",
        allowedFiles: ["composer.json", "composer.lock"],
        executable: true
      },
      current: "2.1.0",
      fallbackVersion: "2.1.4",
      packageName: "vendor/package"
    },
    reportDirectory: reports,
    runner,
    workspace
  });
  assert.equal(report.status, "passed");
  assert.equal(
    JSON.parse(await fs.readFile(path.join(workspace, "composer.json"), "utf8"))
      .require["vendor/package"],
    "^2.1.4"
  );
});
