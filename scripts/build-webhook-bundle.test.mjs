import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";

import {
  buildWebhookBundle,
  bundleWebhookSources
} from "./build-webhook-bundle.mjs";

test("bundleWebhookSources creates a self-contained first-upgrade payload", () => {
  const webhook = `import http from "node:http";
import { pathToFileURL } from "node:url";
import {
  parseDashboardCommand
} from "./dependency-intelligence.mjs";

const apiVersion = "2022-11-28";
export const command = parseDashboardCommand("/hawk status");
`;
  const dependency = `import { assessPackageReputation } from "./supply-chain.mjs";
export function parseDashboardCommand(value) {
  assessPackageReputation({});
  return value;
}
`;
  const supply = `export function assessPackageReputation() {
  return { score: 100 };
}
`;

  const bundle = bundleWebhookSources(webhook, dependency, supply);
  assert.doesNotMatch(bundle, /\.\/dependency-intelligence\.mjs/);
  assert.doesNotMatch(bundle, /\.\/supply-chain\.mjs/);
  assert.doesNotMatch(bundle, /export function parseDashboardCommand/);
  assert.match(bundle, /function assessPackageReputation/);
  assert.match(bundle, /import \{ pathToFileURL \} from "node:url"/);
  assert.match(bundle, /function parseDashboardCommand/);
  assert.ok(
    bundle.indexOf("function parseDashboardCommand") <
      bundle.indexOf('const apiVersion = "2022-11-28"')
  );
});

test("the production webhook bundle is syntactically self-contained", async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "hawk-bundle-"));
  const outputPath = path.join(directory, "webhook.mjs");
  try {
    await buildWebhookBundle({ outputPath });
    const module = await import(`${pathToFileURL(outputPath).href}?test=1`);
    assert.equal(typeof module.createWebhookServer, "function");
    assert.equal(typeof module.processPullRequestEvent, "function");
  } finally {
    await fs.rm(directory, { force: true, recursive: true });
  }
});

test("the production webhook bundle boots with durable storage", async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "hawk-runtime-"));
  const outputPath = path.join(directory, "webhook.mjs");
  const stateDirectory = path.join(directory, "state");
  const privateKeyPath = path.join(directory, "private-key.pem");
  const missingJournalKeyPath = path.join(directory, "journal.key");
  const port = 20_000 + Math.floor(Math.random() * 20_000);
  let child;
  try {
    await Promise.all([
      buildWebhookBundle({ outputPath }),
      fs.mkdir(stateDirectory, { recursive: true }),
      fs.writeFile(privateKeyPath, "smoke-test-private-key", "utf8")
    ]);
    child = spawn(process.execPath, [outputPath], {
      env: {
        ...process.env,
        HAWK_ALLOWED_ORGANIZATIONS: "Cybrense-IT-Services",
        HAWK_APP_ID: "4323504",
        HAWK_JOURNAL_KEY: "a".repeat(64),
        HAWK_JOURNAL_KEY_PATH: missingJournalKeyPath,
        HAWK_PRIVATE_KEY_PATH: privateKeyPath,
        HAWK_STATE_DIRECTORY: stateDirectory,
        HAWK_WEBHOOK_HOST: "127.0.0.1",
        HAWK_WEBHOOK_PORT: String(port),
        HAWK_WEBHOOK_SECRET: "smoke-test-secret"
      },
      stdio: ["ignore", "pipe", "pipe"]
    });
    const errors = [];
    child.stderr.on("data", (chunk) => errors.push(chunk));
    let response;
    for (let attempt = 0; attempt < 40; attempt += 1) {
      if (child.exitCode !== null) {
        break;
      }
      try {
        response = await fetch(`http://127.0.0.1:${port}/health`);
        break;
      } catch {
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
    }
    assert.equal(
      child.exitCode,
      null,
      Buffer.concat(errors).toString("utf8")
    );
    assert.equal(response?.status, 200);
    assert.equal((await response.json()).status, "ok");
  } finally {
    if (child?.exitCode === null) {
      child.kill();
      await once(child, "exit");
    }
    await fs.rm(directory, { force: true, recursive: true });
  }
});
