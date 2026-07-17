import assert from "node:assert/strict";
import test from "node:test";

import { bundleWebhookSources } from "./build-webhook-bundle.mjs";

test("bundleWebhookSources creates a self-contained first-upgrade payload", () => {
  const webhook = `import http from "node:http";
import { pathToFileURL } from "node:url";
import {
  parseDashboardCommand
} from "./dependency-intelligence.mjs";

const apiVersion = "2022-11-28";
export const command = parseDashboardCommand("/hawk status");
`;
  const dependency = `export function parseDashboardCommand(value) {
  return value;
}
`;

  const bundle = bundleWebhookSources(webhook, dependency);
  assert.doesNotMatch(bundle, /\.\/dependency-intelligence\.mjs/);
  assert.doesNotMatch(bundle, /export function parseDashboardCommand/);
  assert.match(bundle, /import \{ pathToFileURL \} from "node:url"/);
  assert.match(bundle, /function parseDashboardCommand/);
  assert.ok(
    bundle.indexOf("function parseDashboardCommand") <
      bundle.indexOf('const apiVersion = "2022-11-28"')
  );
});
