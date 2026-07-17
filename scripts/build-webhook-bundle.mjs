import fs from "node:fs/promises";
import { pathToFileURL } from "node:url";

const dependencyImportPattern =
  /import\s*\{[\s\S]*?\}\s*from\s*["']\.\/dependency-intelligence\.mjs["'];\r?\n/;

export function bundleWebhookSources(webhookSource, dependencySource) {
  const standaloneWebhook = webhookSource.replace(dependencyImportPattern, "");
  if (standaloneWebhook === webhookSource) {
    throw new Error("The webhook dependency import could not be located.");
  }

  const insertionPoint = standaloneWebhook.indexOf("const apiVersion");
  if (insertionPoint < 0) {
    throw new Error("The webhook bundle insertion point could not be located.");
  }

  const embeddedDependency = dependencySource.replace(/^export\s+/gm, "");
  return [
    standaloneWebhook.slice(0, insertionPoint),
    embeddedDependency.trim(),
    "",
    standaloneWebhook.slice(insertionPoint)
  ].join("\n");
}

export async function buildWebhookBundle({
  dependencyPath = "scripts/dependency-intelligence.mjs",
  outputPath,
  webhookPath = "scripts/webhook.mjs"
}) {
  if (!outputPath) {
    throw new Error("An output path is required.");
  }
  const [webhookSource, dependencySource] = await Promise.all([
    fs.readFile(webhookPath, "utf8"),
    fs.readFile(dependencyPath, "utf8")
  ]);
  const bundle = bundleWebhookSources(webhookSource, dependencySource);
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
