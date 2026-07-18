const pluginNamePattern = /^[a-z][a-z0-9-]{1,63}$/;

export function defineHawkPlugin(plugin) {
  if (
    !plugin ||
    !pluginNamePattern.test(plugin.name || "") ||
    !/^\d+\.\d+\.\d+$/.test(plugin.version || "") ||
    !Array.isArray(plugin.ecosystems) ||
    !plugin.ecosystems.length ||
    typeof plugin.analyze !== "function"
  ) {
    throw new Error("Invalid Hawk plugin manifest.");
  }
  return Object.freeze({
    ...plugin,
    capabilities: Object.freeze([...(plugin.capabilities || ["analyze"])]),
    ecosystems: Object.freeze([...plugin.ecosystems])
  });
}

export class HawkPluginHost {
  constructor({ allowedCapabilities = ["analyze"] } = {}) {
    this.allowedCapabilities = new Set(allowedCapabilities);
    this.plugins = new Map();
  }

  register(value) {
    const plugin = defineHawkPlugin(value);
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
    this.plugins.set(plugin.name, plugin);
    return plugin;
  }

  async analyze(ecosystem, input) {
    const results = [];
    for (const plugin of this.plugins.values()) {
      if (!plugin.ecosystems.includes(ecosystem)) {
        continue;
      }
      results.push({
        findings: await plugin.analyze(
          structuredClone(input),
          Object.freeze({
            emit: (finding) => structuredClone(finding),
            now: () => new Date().toISOString()
          })
        ),
        plugin: plugin.name,
        version: plugin.version
      });
    }
    return results;
  }
}

