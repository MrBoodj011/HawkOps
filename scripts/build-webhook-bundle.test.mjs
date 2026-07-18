import assert from "node:assert/strict";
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
