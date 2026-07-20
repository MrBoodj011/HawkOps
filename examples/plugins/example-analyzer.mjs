import { defineHawkPlugin } from "../../sdk/index.mjs";

export default defineHawkPlugin({
  analyze: async (input, context) => [
    context.emitFinding({
      confidence: 90,
      packageName: String(input.name || "unknown"),
      reason: "Example ecosystem-specific analysis",
      severity: "review"
    })
  ],
  capabilities: ["analyze", "findings:emit"],
  ecosystems: ["custom"],
  name: "example-analyzer",
  type: "analyzer",
  version: "1.0.0"
});
