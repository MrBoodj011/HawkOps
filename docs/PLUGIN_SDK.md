# HawkOps Plugin SDK

The SDK supports ecosystem analyzers and policy plugins through an explicit,
validated capability contract.

## Trusted analyzer

```js
import { defineHawkPlugin } from "../sdk/index.mjs";

export default defineHawkPlugin({
  name: "example-analyzer",
  version: "1.0.0",
  type: "analyzer",
  ecosystems: ["custom"],
  capabilities: ["analyze", "findings:emit"],
  async analyze(input, context) {
    return [
      context.emitFinding({
        confidence: 90,
        packageName: input.name,
        reason: "Example finding",
        severity: "review"
      })
    ];
  }
});
```

Reviewed built-in plugins can be registered with `host.register(plugin)`.

## Sandboxed community plugin

```js
const host = new HawkPluginHost({
  allowedCapabilities: ["analyze", "findings:emit"],
  timeoutMs: 2000
});

host.registerSandboxed({
  manifest: {
    name: "community-audit",
    version: "1.0.0",
    type: "analyzer",
    ecosystems: ["npm"],
    capabilities: ["analyze", "findings:emit"]
  },
  source:
    "(input, context) => [context.emitFinding({ packageName: input.name })]"
});
```

Sandboxed plugins execute in a dedicated worker with a fresh VM context,
disabled dynamic code generation, a hard timeout, JSON-only input/output, and
no `process`, `require`, filesystem, network, environment, or production
credential access. Worker termination and output-size limits contain runaway
plugins.

The VM is defense in depth, not a claim that JavaScript VM contexts alone are
a perfect hostile-code boundary. Unreviewed plugins must run in a secret-free
GitHub job or isolated container as well.

## Policy plugins

Policy plugins use `type: "policy"`, the `policy:evaluate` capability, and an
`evaluatePolicy(input, context)` handler. Sandboxed policy plugins may request
`decisions:emit` and return plain JSON decisions. The host exposes
`evaluatePolicies(ecosystem, input)`.

## Capabilities

| Capability | Purpose |
| --- | --- |
| `analyze` | Run an ecosystem analyzer |
| `findings:emit` | Emit normalized findings |
| `policy:evaluate` | Evaluate organization or repository policy |
| `decisions:emit` | Emit normalized policy decisions |
| `clock:read` | Read an ISO timestamp supplied by the host |

Unknown or denied capabilities fail registration. Duplicate names, invalid
semantic versions, incomplete manifests, output over 1 MB, and non-JSON values
are rejected.

## Publication checklist

1. Use a unique lowercase plugin name and semantic version.
2. Declare the smallest ecosystem and capability set.
3. Add deterministic tests with no credentials.
4. Document evidence sources, confidence, and unavailable-data behavior.
5. Pin third-party actions and package versions.
6. Run unreviewed plugins only in a secret-free isolated job.
7. Require security review before expanding the capability catalog.
