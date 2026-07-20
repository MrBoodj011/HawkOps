import vm from "node:vm";
import { parentPort, workerData } from "node:worker_threads";

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

try {
  const capabilities = new Set(workerData.capabilities || []);
  const contextApi = Object.freeze({
    ...(capabilities.has("findings:emit")
      ? { emitFinding: (value) => clone(value) }
      : {}),
    ...(capabilities.has("decisions:emit")
      ? { emitDecision: (value) => clone(value) }
      : {}),
    emit: (value) => clone(value),
    ...(capabilities.has("clock:read")
      ? { now: () => new Date().toISOString() }
      : {})
  });
  const context = vm.createContext(
    {
      context: contextApi,
      input: clone(workerData.input)
    },
    {
      codeGeneration: { strings: false, wasm: false },
      name: "hawk-plugin-sandbox"
    }
  );
  const script = new vm.Script(
    `"use strict"; Promise.resolve((${workerData.source})(input, context))`,
    { filename: "community-plugin.js" }
  );
  const result = await script.runInContext(context, { timeout: 1_000 });
  parentPort.postMessage({ ok: true, result: clone(result) });
} catch (error) {
  parentPort.postMessage({
    error: String(error?.message || error).slice(0, 500),
    ok: false
  });
}
