import { Worker } from "node:worker_threads";

const pluginNamePattern = /^[a-z][a-z0-9-]{1,63}$/;
const versionPattern = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
const capabilityCatalog = new Set([
  "analyze",
  "findings:emit",
  "policy:evaluate",
  "decisions:emit",
  "clock:read"
]);
const pluginTypes = new Set(["analyzer", "policy"]);

function jsonClone(value, label = "Plugin value") {
  try {
    const serialized = JSON.stringify(value);
    if (serialized === undefined || serialized.length > 1_000_000) {
      throw new Error();
    }
    return JSON.parse(serialized);
  } catch {
    throw new Error(`${label} must be plain JSON smaller than 1 MB.`);
  }
}

function validateCapabilities(capabilities) {
  if (!Array.isArray(capabilities) || !capabilities.length) {
    throw new Error("Invalid HawkOps plugin capabilities.");
  }
  const unknown = capabilities.find(
    (capability) =>
      typeof capability !== "string" || !capabilityCatalog.has(capability)
  );
  if (unknown !== undefined) {
    throw new Error(`Plugin requests denied capability: ${String(unknown)}.`);
  }
}

export function defineHawkPlugin(plugin) {
  const type = plugin?.type || "analyzer";
  const capabilities =
    plugin?.capabilities ||
    (type === "policy" ? ["policy:evaluate"] : ["analyze"]);
  if (
    !plugin ||
    !pluginNamePattern.test(plugin.name || "") ||
    !versionPattern.test(plugin.version || "") ||
    !pluginTypes.has(type) ||
    !Array.isArray(plugin.ecosystems) ||
    !plugin.ecosystems.length ||
    plugin.ecosystems.some((ecosystem) => !String(ecosystem).trim()) ||
    (type === "analyzer" && typeof plugin.analyze !== "function") ||
    (type === "policy" && typeof plugin.evaluatePolicy !== "function")
  ) {
    throw new Error("Invalid HawkOps plugin manifest.");
  }
  validateCapabilities(capabilities);
  if (type === "analyzer" && !capabilities.includes("analyze")) {
    throw new Error("Analyzer plugins require the analyze capability.");
  }
  if (type === "policy" && !capabilities.includes("policy:evaluate")) {
    throw new Error("Policy plugins require the policy:evaluate capability.");
  }
  return Object.freeze({
    ...plugin,
    capabilities: Object.freeze([...new Set(capabilities)]),
    ecosystems: Object.freeze([...new Set(plugin.ecosystems.map(String))]),
    type
  });
}

export function defineSandboxedPlugin({ manifest, source }) {
  if (typeof source !== "string" || source.length < 8 || source.length > 200_000) {
    throw new Error("Sandboxed plugin source must be 8 bytes to 200 KB.");
  }
  const type = manifest?.type || "analyzer";
  const placeholder =
    type === "policy"
      ? { evaluatePolicy() {} }
      : { analyze() {} };
  const normalized = defineHawkPlugin({ ...manifest, ...placeholder, type });
  return Object.freeze({
    manifest: normalized,
    source
  });
}

function createTrustedContext(plugin) {
  const capabilities = new Set(plugin.capabilities);
  return Object.freeze({
    ...(capabilities.has("findings:emit")
      ? { emitFinding: (finding) => jsonClone(finding, "Finding") }
      : {}),
    ...(capabilities.has("decisions:emit")
      ? { emitDecision: (decision) => jsonClone(decision, "Decision") }
      : {}),
    emit: (value) => jsonClone(value),
    ...(capabilities.has("clock:read")
      ? { now: () => new Date().toISOString() }
      : {})
  });
}

function runSandboxed(plugin, input, timeoutMs) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL("./worker.mjs", import.meta.url), {
      workerData: {
        capabilities: plugin.manifest.capabilities,
        input: jsonClone(input, "Plugin input"),
        source: plugin.source,
        type: plugin.manifest.type
      }
    });
    const timer = setTimeout(() => {
      worker
        .terminate()
        .finally(() =>
          reject(
            new Error(
              `Plugin ${plugin.manifest.name} exceeded the ${timeoutMs} ms sandbox limit.`
            )
          )
        );
    }, timeoutMs);
    worker.once("message", (message) => {
      clearTimeout(timer);
      worker.terminate().catch(() => {});
      if (message?.ok) {
        resolve(jsonClone(message.result, "Plugin result"));
      } else {
        reject(new Error(message?.error || "Sandboxed plugin failed."));
      }
    });
    worker.once("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
  });
}

export class HawkPluginHost {
  constructor({
    allowedCapabilities = [
      "analyze",
      "findings:emit",
      "policy:evaluate",
      "decisions:emit",
      "clock:read"
    ],
    timeoutMs = 2_000
  } = {}) {
    this.allowedCapabilities = new Set(allowedCapabilities);
    this.plugins = new Map();
    this.timeoutMs = Math.max(50, Math.min(10_000, Number(timeoutMs) || 2_000));
  }

  assertAllowed(plugin) {
    const denied = plugin.capabilities.filter(
      (capability) => !this.allowedCapabilities.has(capability)
    );
    if (denied.length) {
      throw new Error(
        `Plugin ${plugin.name} requests denied capability: ${denied[0]}.`
      );
    }
    if (this.plugins.has(plugin.name)) {
      throw new Error(`Plugin ${plugin.name} is already registered.`);
    }
  }

  register(value) {
    const plugin = defineHawkPlugin(value);
    this.assertAllowed(plugin);
    this.plugins.set(plugin.name, { mode: "trusted", plugin });
    return plugin;
  }

  registerSandboxed(value) {
    const sandboxed = defineSandboxedPlugin(value);
    this.assertAllowed(sandboxed.manifest);
    this.plugins.set(sandboxed.manifest.name, {
      mode: "sandboxed",
      plugin: sandboxed
    });
    return sandboxed.manifest;
  }

  async execute(type, ecosystem, input) {
    const results = [];
    for (const registration of this.plugins.values()) {
      const manifest =
        registration.mode === "trusted"
          ? registration.plugin
          : registration.plugin.manifest;
      if (manifest.type !== type || !manifest.ecosystems.includes(ecosystem)) {
        continue;
      }
      let output;
      if (registration.mode === "sandboxed") {
        output = await runSandboxed(registration.plugin, input, this.timeoutMs);
      } else {
        const handler =
          type === "policy"
            ? registration.plugin.evaluatePolicy
            : registration.plugin.analyze;
        output = await handler(
          jsonClone(input, "Plugin input"),
          createTrustedContext(manifest)
        );
        output = jsonClone(output, "Plugin result");
      }
      results.push({
        [type === "policy" ? "decisions" : "findings"]: output,
        mode: registration.mode,
        plugin: manifest.name,
        version: manifest.version
      });
    }
    return results;
  }

  analyze(ecosystem, input) {
    return this.execute("analyzer", ecosystem, input);
  }

  evaluatePolicies(ecosystem, input) {
    return this.execute("policy", ecosystem, input);
  }
}
