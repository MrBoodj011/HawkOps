import fs from "node:fs/promises";
import { pathToFileURL } from "node:url";

const localNamedImportPattern =
  /^import\s*\{[^;]+\}\s*from\s*["']\.\/[^"']+["'];\r?\n/gm;
const anyImportPattern = /^import\s+[^;]+;\r?\n/gm;

function standaloneModule(source) {
  return source
    .replace(anyImportPattern, "")
    .replace(/^export\s+/gm, "")
    .trim();
}

export function bundleWebhookSources(
  webhookSource,
  dependencySource,
  supplySource,
  additionalSources = []
) {
  const standaloneWebhook = webhookSource.replace(localNamedImportPattern, "");
  if (standaloneWebhook === webhookSource) {
    throw new Error("The webhook local imports could not be located.");
  }
  const insertionPoint = standaloneWebhook.indexOf("const apiVersion");
  if (insertionPoint < 0) {
    throw new Error("The webhook bundle insertion point could not be located.");
  }
  const embeddedModules = [
    supplySource,
    ...additionalSources,
    dependencySource
  ].map(standaloneModule);
  return [
    standaloneWebhook.slice(0, insertionPoint),
    ...embeddedModules.flatMap((source) => [source, ""]),
    standaloneWebhook.slice(insertionPoint)
  ].join("\n");
}

export async function buildWebhookBundle({
  advancedIntelligencePath = "scripts/advanced-intelligence.mjs",
  auditPath = "scripts/audit-trail.mjs",
  dependencyGraphPath = "scripts/dependency-graph.mjs",
  dependencyPath = "scripts/dependency-intelligence.mjs",
  outputPath,
  prIntelligencePath = "scripts/pr-intelligence.mjs",
  reliabilityPath = "scripts/reliability.mjs",
  repositoryInspectionPath = "scripts/repository-inspection.mjs",
  supplyPath = "scripts/supply-chain.mjs",
  webhookPath = "scripts/webhook.mjs"
}) {
  if (!outputPath) {
    throw new Error("An output path is required.");
  }
  const [
    webhookSource,
    dependencySource,
    supplySource,
    dependencyGraphSource,
    auditSource,
    prIntelligenceSource,
    repositoryInspectionSource,
    advancedIntelligenceSource,
    reliabilitySource
  ] = await Promise.all([
    fs.readFile(webhookPath, "utf8"),
    fs.readFile(dependencyPath, "utf8"),
    fs.readFile(supplyPath, "utf8"),
    fs.readFile(dependencyGraphPath, "utf8"),
    fs.readFile(auditPath, "utf8"),
    fs.readFile(prIntelligencePath, "utf8"),
    fs.readFile(repositoryInspectionPath, "utf8"),
    fs.readFile(advancedIntelligencePath, "utf8"),
    fs.readFile(reliabilityPath, "utf8")
  ]);
  const bundle = bundleWebhookSources(
    webhookSource,
    dependencySource,
    supplySource,
    [
      dependencyGraphSource,
      auditSource,
      advancedIntelligenceSource,
      reliabilitySource,
      prIntelligenceSource,
      repositoryInspectionSource
    ]
  );
  await fs.writeFile(outputPath, bundle, "utf8");
  return outputPath;
}

async function main() {
  const outputPath = process.argv[2];
  await buildWebhookBundle({ outputPath });
  console.log(`Webhook deployment bundle written to ${outputPath}`);
}

if (
  globalThis.process?.argv?.[1] &&
  import.meta.url === pathToFileURL(globalThis.process.argv[1]).href
) {
  main().catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}
