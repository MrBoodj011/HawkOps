import { pathToFileURL } from "node:url";

import { createAppJwt } from "./webhook.mjs";

const apiVersion = "2022-11-28";

export async function configureWebhook({
  appId,
  fetchImplementation = fetch,
  privateKey,
  secret,
  url
}) {
  const response = await fetchImplementation(
    "https://api.github.com/app/hook/config",
    {
      body: JSON.stringify({
        content_type: "json",
        insecure_ssl: "0",
        secret,
        url
      }),
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${createAppJwt(appId, privateKey)}`,
        "Content-Type": "application/json",
        "User-Agent": "cybrense-hawk-webhook-config",
        "X-GitHub-Api-Version": apiVersion
      },
      method: "PATCH"
    }
  );

  if (!response.ok) {
    const body = await response.text();
    throw new Error(
      `GitHub App webhook configuration failed (${response.status}): ${body.slice(0, 300)}`
    );
  }

  const result = await response.json();
  return {
    contentType: result.content_type,
    insecureSsl: String(result.insecure_ssl),
    url: result.url
  };
}

export async function main() {
  const appId = process.env.HAWK_APP_ID;
  const privateKey = (process.env.HAWK_PRIVATE_KEY || "").replaceAll(
    "\\n",
    "\n"
  );
  const secret = process.env.HAWK_WEBHOOK_SECRET;
  const url =
    process.env.HAWK_WEBHOOK_URL ||
    "https://mail.cybrense.com/hawk/webhooks/github";
  if (!appId || !privateKey || !secret) {
    throw new Error(
      "HAWK_APP_ID, HAWK_PRIVATE_KEY, and HAWK_WEBHOOK_SECRET are required."
    );
  }

  const result = await configureWebhook({
    appId,
    privateKey,
    secret,
    url
  });
  console.log(`Hawk webhook configured at ${result.url}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}
