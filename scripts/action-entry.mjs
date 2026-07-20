import fs from "node:fs/promises";

import { readActionInput, readAppIdentifier } from "./action-input.mjs";
import { processGitHubActionsEvent } from "./github-events.mjs";

function input(name, required = false) {
  return readActionInput(name, { required });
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
      "GITHUB_EVENT_PATH and GITHUB_EVENT_NAME are required by HawkOps Action."
    );
  }
  const payload = JSON.parse(await fs.readFile(eventPath, "utf8"));
  const result = await processGitHubActionsEvent({
    allowedOrganizations: input("allowed-organizations") || undefined,
    appId: readAppIdentifier(),
    eventName,
    globalKillSwitch: input("kill-switch").toLowerCase() === "true",
    maintainerRepository:
      input("maintainer-repository") || "MrBoodj011/HawkOps",
    payload,
    privateKey: input("private-key", true).replaceAll("\\n", "\n")
  });
  await writeOutput("status", result.status);
  console.log(`HawkOps real-time event result: ${result.status}`);
  return result;
}

main().catch((error) => {
  console.error(`::error title=HawkOps real-time event failed::${error.message}`);
  process.exit(1);
});
