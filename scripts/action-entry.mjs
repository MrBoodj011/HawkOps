import fs from "node:fs/promises";

import { processGitHubActionsEvent } from "./github-events.mjs";

function input(name, required = false) {
  const value = String(
    process.env[`INPUT_${name.toUpperCase().replaceAll("-", "_")}`] || ""
  ).trim();
  if (required && !value) {
    throw new Error(`Hawk Action input "${name}" is required.`);
  }
  return value;
}

async function writeOutput(name, value) {
  if (!process.env.GITHUB_OUTPUT) {
    return;
  }
  await fs.appendFile(process.env.GITHUB_OUTPUT, `${name}=${value}\n`);
}

export async function main() {
  const eventPath = process.env.GITHUB_EVENT_PATH;
  const eventName = process.env.GITHUB_EVENT_NAME;
  if (!eventPath || !eventName) {
    throw new Error(
      "GITHUB_EVENT_PATH and GITHUB_EVENT_NAME are required by Hawk Action."
    );
  }
  const payload = JSON.parse(await fs.readFile(eventPath, "utf8"));
  const result = await processGitHubActionsEvent({
    allowedOrganizations: input("allowed-organizations") || undefined,
    appId: input("app-id", true),
    eventName,
    globalKillSwitch: input("kill-switch").toLowerCase() === "true",
    maintainerRepository:
      input("maintainer-repository") || "Cybrense-IT-Services/Hawk",
    payload,
    privateKey: input("private-key", true).replaceAll("\\n", "\n")
  });
  await writeOutput("status", result.status);
  console.log(`Hawk real-time event result: ${result.status}`);
  return result;
}

main().catch((error) => {
  console.error(`::error title=Hawk real-time event failed::${error.message}`);
  process.exit(1);
});
