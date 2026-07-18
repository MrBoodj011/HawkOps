# Hawk plugin SDK

The plugin SDK lets maintainers add an ecosystem-specific analyzer without
changing the core policy engine.

## Minimal plugin

```js
import { defineHawkPlugin } from "../sdk/index.mjs";

export default defineHawkPlugin({
  name: "example-analyzer",
  version: "1.0.0",
  ecosystems: ["custom"],
  capabilities: ["analyze"],
  async analyze(input, context) {
    return [
      context.emit({
        confidence: 90,
        packageName: input.name,
        reason: "Example finding",
        severity: "review"
      })
    ];
  }
});
```

See [`examples/plugins/example-analyzer.mjs`](../examples/plugins/example-analyzer.mjs).

## Host policy

```js
import { HawkPluginHost } from "../sdk/index.mjs";
import example from "../examples/plugins/example-analyzer.mjs";

const host = new HawkPluginHost({
  allowedCapabilities: ["analyze"]
});

host.register(example);
const results = await host.analyze("custom", {
  name: "dependency"
});
```

Plugins receive a structured clone of the input and a frozen context. The
default host accepts only the declared `analyze` capability. This is a
capability contract, not a process sandbox: plugin code runs in the Hawk
process and must come from a reviewed, pinned, trusted source. Duplicate names,
invalid semantic versions, and undeclared ecosystems are rejected.

## Compatibility

Plugin manifests use semantic versions. A plugin should return plain JSON
findings and must not mutate input. Any new capability requires a security
review, tests, documentation, and an explicit host allowlist change.

## Publication checklist

1. Use a unique lowercase plugin name.
2. Declare the smallest ecosystem and capability set.
3. Add deterministic tests with no production credentials.
4. Document evidence sources, confidence, and failure behavior.
5. Pin third-party actions and dependencies.
6. Treat unavailable evidence as unknown.
7. Never load an untrusted plugin in the production Hawk process.
