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
  const runner = async (command, args) => {
    if (command !== "git") {
      return { code: 0, output: "" };
    }
    return args[0] === "diff"
      ? {
          code: 0,
          output: "1\t1\tcomposer.json\n12\t7\tcomposer.lock\n"
        }
      : { code: 0, output: " M composer.json\n M composer.lock\n" };
  };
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

test("guarded executor repairs compiler-directed source changes and reruns tests", async () => {
  const workspace = await fs.mkdtemp(path.join(os.tmpdir(), "hawk-remediation-"));
  const reports = path.join(workspace, "..", `${path.basename(workspace)}-reports`);
  await fs.mkdir(path.join(workspace, "src"));
  await fs.writeFile(
    path.join(workspace, "package.json"),
    `${JSON.stringify({
      dependencies: { "client-sdk": "^1.0.0" },
      scripts: { test: "node test.mjs" }
    }, null, 2)}\n`
  );
  await fs.writeFile(
    path.join(workspace, "src", "client.ts"),
    "client.sendAsync(message);\n"
  );
  let testAttempts = 0;
  const runner = async (command, args) => {
    if (command === "git") {
      return args[0] === "diff"
        ? {
            code: 0,
            output: "1\t1\tpackage.json\n1\t1\tsrc/client.ts\n"
          }
        : {
            code: 0,
            output: " M package.json\n M package-lock.json\n M src/client.ts\n"
          };
    }
    if (command === "npm" && args.join(" ") === "run test") {
      testAttempts += 1;
      if (testAttempts === 1) {
        throw new Error(
          "npm exited with 2.\nsrc/client.ts(1,8): error TS2551: Property 'sendAsync' does not exist. Did you mean 'send'?"
        );
      }
      assert.equal(
        await fs.readFile(path.join(workspace, "src", "client.ts"), "utf8"),
        "client.send(message);\n"
      );
    }
    return { code: 0, output: "" };
  };
  const report = await executeRemediation({
    plan: {
      autonomous: {
        adapter: "npm",
        allowedFiles: [
          "package.json",
          "package-lock.json",
          "npm-shrinkwrap.json"
        ],
        autoFix: {
          enabled: true,
          maxAttempts: 2,
          maxChangedLines: 20,
          maxEdits: 4,
          maxFiles: 2
        },
        executable: true,
        mode: "source-repair",
        targetVersion: "2.0.0"
      },
      current: "1.0.0",
      fallbackVersion: "1.5.0",
      packageName: "client-sdk"
    },
    reportDirectory: reports,
    runner,
    workspace
  });
  assert.equal(report.status, "passed");
  assert.equal(report.targetVersion, "2.0.0");
  assert.equal(report.repairs.length, 1);
  assert.equal(report.repairs[0].strategy, "rename-property:sendAsync->send");
  assert.equal(report.attempts.length, 1);
  assert.equal(testAttempts, 2);
});
