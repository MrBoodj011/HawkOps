import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import {
  applyDeterministicRepairs,
  buildToolRepairCommands,
  isSafeRepairPath,
  parseFailureDiagnostics
} from "./remediation-repair.mjs";

test("diagnostic parser understands TypeScript and ESLint locations", () => {
  const workspace = path.resolve("fixture");
  const diagnostics = parseFailureDiagnostics(
    [
      "src/client.ts(4,12): error TS2551: Property 'sendAsync' does not exist. Did you mean 'send'?",
      path.join(workspace, "src", "view.ts"),
      "  7:3  error  Unexpected var, use let or const instead  no-var"
    ].join("\n"),
    workspace
  );
  assert.deepEqual(
    diagnostics.map(({ code, file, line, source }) => ({
      code,
      file,
      line,
      source
    })),
    [
      {
        code: "TS2551",
        file: "src/client.ts",
        line: 4,
        source: "typescript"
      },
      {
        code: "no-var",
        file: "src/view.ts",
        line: 7,
        source: "eslint"
      }
    ]
  );
});

test("deterministic repair applies exact compiler suggestions only", async () => {
  const workspace = await fs.mkdtemp(path.join(os.tmpdir(), "hawk-repair-"));
  await fs.mkdir(path.join(workspace, "src"));
  await fs.writeFile(
    path.join(workspace, "src", "client.ts"),
    [
      'import { LegacyClient } from "client-sdk";',
      "const client = createClient();",
      "client.sendAsync(message);"
    ].join("\n")
  );
  const diagnostics = [
    {
      code: "TS2724",
      column: 10,
      file: "src/client.ts",
      line: 1,
      message:
        "Module 'client-sdk' has no exported member 'LegacyClient'. Did you mean 'Client'?",
      source: "typescript"
    },
    {
      code: "TS2551",
      column: 8,
      file: "src/client.ts",
      line: 3,
      message:
        "Property 'sendAsync' does not exist on type 'Client'. Did you mean 'send'?",
      source: "typescript"
    }
  ];
  const changes = await applyDeterministicRepairs({
    diagnostics,
    workspace
  });
  assert.deepEqual(
    changes.map(({ line, strategy }) => ({ line, strategy })),
    [
      { line: 1, strategy: "alias-export:LegacyClient->Client" },
      { line: 3, strategy: "rename-property:sendAsync->send" }
    ]
  );
  assert.equal(
    await fs.readFile(path.join(workspace, "src", "client.ts"), "utf8"),
    [
      'import { Client as LegacyClient } from "client-sdk";',
      "const client = createClient();",
      "client.send(message);"
    ].join("\n")
  );
});

test("deterministic repair supports explicit PHP method suggestions", async () => {
  const workspace = await fs.mkdtemp(path.join(os.tmpdir(), "hawk-repair-"));
  await fs.mkdir(path.join(workspace, "src"));
  await fs.writeFile(
    path.join(workspace, "src", "Client.php"),
    "<?php\n$client->sendAsync($message);\n"
  );
  const diagnostics = parseFailureDiagnostics(
    "src/Client.php:2:10 error Call to an undefined method Client::sendAsync(). Did you mean Client::send()?",
    workspace
  );
  const changes = await applyDeterministicRepairs({
    diagnostics,
    workspace
  });
  assert.equal(changes.length, 1);
  assert.equal(
    changes[0].strategy,
    "rename-php-method:sendAsync->send"
  );
  assert.equal(
    await fs.readFile(path.join(workspace, "src", "Client.php"), "utf8"),
    "<?php\n$client->send($message);\n"
  );
});

test("deterministic repair refuses ambiguous and protected changes", async () => {
  const workspace = await fs.mkdtemp(path.join(os.tmpdir(), "hawk-repair-"));
  await fs.mkdir(path.join(workspace, "src"));
  await fs.writeFile(
    path.join(workspace, "src", "client.ts"),
    "client.sendAsync(first); client.sendAsync(second);\n"
  );
  const changes = await applyDeterministicRepairs({
    diagnostics: [
      {
        column: 8,
        file: "src/client.ts",
        line: 1,
        message:
          "Property 'sendAsync' does not exist. Did you mean 'send'?"
      },
      {
        column: 1,
        file: ".github/workflows/release.yml",
        line: 1,
        message: "Unknown option 'token'. Did you mean 'id-token'?"
      }
    ],
    workspace
  });
  assert.deepEqual(changes, []);
  assert.equal(isSafeRepairPath(".github/workflows/release.yml"), false);
  assert.equal(isSafeRepairPath("package.json"), false);
  assert.equal(isSafeRepairPath("src/`injected`.ts"), false);
  assert.equal(isSafeRepairPath("src/client.ts"), true);
});

test("tool repair uses only local eslint and diagnostic files", () => {
  assert.deepEqual(
    buildToolRepairCommands({
      adapter: "npm",
      diagnostics: [
        {
          file: "src/app.ts"
        },
        {
          file: ".github/workflows/release.yml"
        }
      ],
      failureOutput: "eslint found 1 error",
      manifest: {
        devDependencies: {
          eslint: "^9.0.0"
        }
      }
    }),
    [
      {
        args: [
          "exec",
          "--offline",
          "--",
          "eslint",
          "--fix",
          "--no-error-on-unmatched-pattern",
          "src/app.ts"
        ],
        command: "npm",
        files: ["src/app.ts"],
        strategy: "eslint-local-fix"
      }
    ]
  );
});

test("repair limits include files changed by earlier attempts", async () => {
  const workspace = await fs.mkdtemp(path.join(os.tmpdir(), "hawk-repair-"));
  await fs.mkdir(path.join(workspace, "src"));
  await fs.writeFile(
    path.join(workspace, "src", "second.ts"),
    "client.sendAsync(message);\n"
  );
  await assert.rejects(
    applyDeterministicRepairs({
      diagnostics: [
        {
          file: "src/second.ts",
          line: 1,
          message:
            "Property 'sendAsync' does not exist. Did you mean 'send'?"
        }
      ],
      existingFiles: ["src/first.ts"],
      maxFiles: 1,
      workspace
    }),
    /1-file safety limit/
  );
  assert.equal(
    await fs.readFile(path.join(workspace, "src", "second.ts"), "utf8"),
    "client.sendAsync(message);\n"
  );
});
