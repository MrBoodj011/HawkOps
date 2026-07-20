import assert from "node:assert/strict";
import test from "node:test";

import { HawkPluginHost } from "../sdk/index.mjs";

test("sandboxed analyzer runs with declared capabilities", async () => {
  const host = new HawkPluginHost();
  host.registerSandboxed({
    manifest: {
      capabilities: ["analyze", "findings:emit"],
      ecosystems: ["npm"],
      name: "community-audit",
      type: "analyzer",
      version: "1.0.0"
    },
    source:
      "(input, context) => [context.emitFinding({ packageName: input.name, severity: 'review' })]"
  });
  assert.deepEqual(await host.analyze("npm", { name: "example" }), [
    {
      findings: [{ packageName: "example", severity: "review" }],
      mode: "sandboxed",
      plugin: "community-audit",
      version: "1.0.0"
    }
  ]);
});

test("sandboxed policy plugin returns decisions", async () => {
  const host = new HawkPluginHost();
  host.registerSandboxed({
    manifest: {
      capabilities: ["policy:evaluate", "decisions:emit"],
      ecosystems: ["docker"],
      name: "registry-policy",
      type: "policy",
      version: "1.0.0"
    },
    source:
      "(input, context) => [context.emitDecision({ allowed: input.registry === 'ghcr.io' })]"
  });
  const result = await host.evaluatePolicies("docker", {
    registry: "docker.io"
  });
  assert.equal(result[0].decisions[0].allowed, false);
});

test("sandbox blocks process and denied capabilities", async () => {
  const host = new HawkPluginHost({ allowedCapabilities: ["analyze"] });
  assert.throws(
    () =>
      host.registerSandboxed({
        manifest: {
          capabilities: ["analyze", "clock:read"],
          ecosystems: ["npm"],
          name: "clock-reader",
          version: "1.0.0"
        },
        source: "() => []"
      }),
    /denied capability/
  );

  const isolated = new HawkPluginHost();
  isolated.registerSandboxed({
    manifest: {
      capabilities: ["analyze"],
      ecosystems: ["npm"],
      name: "escape-attempt",
      version: "1.0.0"
    },
    source: "() => process.env"
  });
  await assert.rejects(isolated.analyze("npm", {}), /process is not defined/);
});

test("sandbox terminates plugins that exceed the execution budget", async () => {
  const host = new HawkPluginHost({ timeoutMs: 75 });
  host.registerSandboxed({
    manifest: {
      capabilities: ["analyze"],
      ecosystems: ["npm"],
      name: "never-finishes",
      version: "1.0.0"
    },
    source: "() => new Promise(() => {})"
  });
  await assert.rejects(host.analyze("npm", {}), /exceeded the 75 ms/);
});
