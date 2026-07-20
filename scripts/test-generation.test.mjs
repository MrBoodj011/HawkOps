import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import test from "node:test";

import {
  extractPublicContract,
  generateCharacterizationTests,
  generatedTestPath,
  planTestGeneration
} from "./test-generation.mjs";

const execFileAsync = promisify(execFile);

function standaloneTestEnvironment() {
  const environment = { ...process.env };
  delete environment.NODE_TEST_CONTEXT;
  return environment;
}

test("generation plan targets uncovered JavaScript without duplicating coverage", () => {
  const value = planTestGeneration({
    changedFiles: [
      { filename: "src/math.js", status: "modified" },
      { filename: "src/covered.js", status: "modified" },
      { filename: "src/types.ts", status: "modified" },
      { filename: "src/removed.js", status: "removed" }
    ],
    repositoryFiles: [
      "src/math.js",
      "src/covered.js",
      "src/covered.test.js",
      "src/types.ts"
    ]
  });
  assert.equal(value.enabled, true);
  assert.deepEqual(value.candidates, [
    {
      sourceFile: "src/math.js",
      testFile: generatedTestPath("src/math.js")
    }
  ]);
  assert.deepEqual(value.covered, ["src/covered.js"]);
  assert.equal(value.unsupported.length, 1);
  assert.equal(value.unsupported[0].sourceFile, "src/types.ts");
});

test("existing deterministic HawkOps tests count as coverage", () => {
  const value = planTestGeneration({
    changedFiles: [{ filename: "src/math.js", status: "modified" }],
    repositoryFiles: [
      "src/math.js",
      generatedTestPath("src/math.js")
    ]
  });
  assert.equal(value.enabled, false);
  assert.deepEqual(value.covered, ["src/math.js"]);
});

test("public contract extraction covers ESM and CommonJS exports", () => {
  assert.deepEqual(
    extractPublicContract(`
      export function add(left, right) { return left + right; }
      export const handler = (value) => value;
      const internal = true;
      export { internal as visible };
      export default class Calculator {}
    `),
    [
      { name: "add", type: "function" },
      { name: "default", type: "function" },
      { name: "handler", type: "function" },
      { name: "visible" }
    ]
  );
  assert.deepEqual(
    extractPublicContract(`
      exports.start = async function start() {};
      module.exports.stop = () => {};
      module.exports.ready = true;
    `),
    [
      { name: "ready" },
      { name: "start", type: "function" },
      { name: "stop", type: "function" }
    ]
  );
});

test("generated characterization test executes against a real module", async () => {
  const workspace = await fs.mkdtemp(path.join(os.tmpdir(), "hawk-tests-"));
  await fs.mkdir(path.join(workspace, "src"));
  await fs.writeFile(
    path.join(workspace, "package.json"),
    `${JSON.stringify({ type: "module" }, null, 2)}\n`
  );
  await fs.writeFile(
    path.join(workspace, "src", "math.js"),
    [
      "export function add(left, right) { return left + right; }",
      'export const version = "1.0.0";',
      ""
    ].join("\n")
  );
  const testFile = generatedTestPath("src/math.js");
  const result = await generateCharacterizationTests({
    testGeneration: {
      candidates: [{ sourceFile: "src/math.js", testFile }],
      enabled: true,
      mode: "public-contract",
      required: true,
      unsupported: []
    },
    workspace
  });
  assert.equal(result.generated[0].contractCount, 2);
  await execFileAsync(process.execPath, ["--test", testFile], {
    cwd: workspace,
    env: standaloneTestEnvironment(),
    windowsHide: true
  });
  assert.match(
    await fs.readFile(path.join(workspace, testFile), "utf8"),
    /HawkOps preserves the public contract/
  );
});

test("generated characterization test fails when the public contract disappears", async () => {
  const workspace = await fs.mkdtemp(path.join(os.tmpdir(), "hawk-tests-"));
  await fs.mkdir(path.join(workspace, "src"));
  await fs.writeFile(
    path.join(workspace, "package.json"),
    `${JSON.stringify({ type: "module" }, null, 2)}\n`
  );
  const sourcePath = path.join(workspace, "src", "client.js");
  await fs.writeFile(
    sourcePath,
    "export function createClient() { return {}; }\n"
  );
  const testFile = generatedTestPath("src/client.js");
  await generateCharacterizationTests({
    testGeneration: {
      candidates: [{ sourceFile: "src/client.js", testFile }],
      enabled: true,
      mode: "public-contract",
      required: true,
      unsupported: []
    },
    workspace
  });
  await fs.writeFile(sourcePath, "export const replacement = true;\n");
  await assert.rejects(
    execFileAsync(process.execPath, ["--test", testFile], {
      cwd: workspace,
      env: standaloneTestEnvironment(),
      windowsHide: true
    })
  );
});

test("generation rejects a test path that was not deterministically planned", async () => {
  const workspace = await fs.mkdtemp(path.join(os.tmpdir(), "hawk-tests-"));
  await fs.mkdir(path.join(workspace, "src"));
  await fs.writeFile(path.join(workspace, "src", "math.js"), "export const n = 1;\n");
  await assert.rejects(
    generateCharacterizationTests({
      testGeneration: {
        candidates: [
          {
            sourceFile: "src/math.js",
            testFile: "hawk-tests/forged.hawk.test.mjs"
          }
        ],
        enabled: true,
        required: true,
        unsupported: []
      },
      workspace
    }),
    /does not match HawkOps's deterministic plan/
  );
});

test("planning rejects source paths outside the repository", () => {
  assert.throws(
    () =>
      planTestGeneration({
        changedFiles: [{ filename: "../secrets.js", status: "modified" }],
        repositoryFiles: ["../secrets.js"]
      }),
    /Unsafe repository path/
  );
});
