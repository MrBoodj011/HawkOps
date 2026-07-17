import crypto from "node:crypto";
import fs from "node:fs/promises";
import http from "node:http";
import { pathToFileURL } from "node:url";

const apiVersion = "2022-11-28";
const defaultOrganization = "Cybrense-IT-Services";
const defaultMaintainerRepository = "Cybrense-IT-Services/Hawk";
const trustedAssociations = new Set(["OWNER", "MEMBER", "COLLABORATOR"]);
const trustedDashboardProfiles = [
  {
    labels: new Set(["dependencies", "hawk"]),
    title: "Hawk Dependency Dashboard"
  },
  {
    labels: new Set(["dependencies", "cybrense-maintainer"]),
    title: "Cybrense Maintainer Dashboard"
  }
];
const maximumBodyBytes = 1_048_576;

function encodeJson(value) {
  return Buffer.from(JSON.stringify(value)).toString("base64url");
}

export function createAppJwt(appId, privateKey, now = Date.now()) {
  const issuedAt = Math.floor(now / 1_000) - 60;
  const unsigned = [
    encodeJson({ alg: "RS256", typ: "JWT" }),
    encodeJson({ exp: issuedAt + 600, iat: issuedAt, iss: String(appId) })
  ].join(".");
  const signature = crypto
    .sign("RSA-SHA256", Buffer.from(unsigned), privateKey)
    .toString("base64url");

  return `${unsigned}.${signature}`;
}

export function verifyWebhookSignature(secret, body, signature = "") {
  if (!secret || !signature.startsWith("sha256=")) {
    return false;
  }

  const expected = Buffer.from(
    `sha256=${crypto.createHmac("sha256", secret).update(body).digest("hex")}`
  );
  const received = Buffer.from(signature);
  return (
    expected.length === received.length &&
    crypto.timingSafeEqual(expected, received)
  );
}

export function parseWebhookCommand(body = "") {
  return /^\/hawk\s+apply\s*$/i.test(String(body).trim())
    ? { name: "apply" }
    : null;
}

function dashboardLabels(issue) {
  return new Set(
    (issue?.labels || []).map((label) =>
      String(typeof label === "string" ? label : label?.name || "").toLowerCase()
    )
  );
}

function hasTrustedDashboardProfile(issue, labels) {
  return trustedDashboardProfiles.some(
    (profile) =>
      issue?.title === profile.title &&
      [...profile.labels].every((label) => labels.has(label))
  );
}

export function isTrustedApplyEvent(
  payload,
  organization = defaultOrganization
) {
  const labels = dashboardLabels(payload.issue);
  return (
    payload.action === "created" &&
    parseWebhookCommand(payload.comment?.body)?.name === "apply" &&
    payload.repository?.owner?.login === organization &&
    payload.repository?.full_name?.startsWith(`${organization}/`) &&
    !payload.issue?.pull_request &&
    payload.issue?.state === "open" &&
    hasTrustedDashboardProfile(payload.issue, labels) &&
    trustedAssociations.has(payload.comment?.author_association) &&
    Boolean(payload.comment?.user?.login) &&
    Number.isInteger(payload.installation?.id)
  );
}

class GitHubClient {
  constructor(token, fetchImplementation = fetch) {
    this.token = token;
    this.fetch = fetchImplementation;
  }

  async request(path, options = {}) {
    const response = await this.fetch(`https://api.github.com${path}`, {
      ...options,
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${this.token}`,
        "Content-Type": "application/json",
        "User-Agent": "cybrense-hawk-webhook",
        "X-GitHub-Api-Version": apiVersion,
        ...options.headers
      }
    });

    if (!response.ok) {
      const body = await response.text();
      throw new Error(
        `${options.method || "GET"} ${path}: ${response.status} ${body.slice(0, 300)}`
      );
    }

    return response.status === 204 ? null : response.json();
  }
}

async function createInstallationToken({
  appId,
  fetchImplementation,
  installationId,
  maintainerRepository,
  privateKey,
  targetRepository
}) {
  const appClient = new GitHubClient(
    createAppJwt(appId, privateKey),
    fetchImplementation
  );
  const repositories = new Set([
    maintainerRepository.split("/")[1],
    targetRepository.split("/")[1]
  ]);
  const result = await appClient.request(
    `/app/installations/${encodeURIComponent(installationId)}/access_tokens`,
    {
      body: JSON.stringify({
        permissions: {
          administration: "read",
          issues: "write",
          metadata: "read"
        },
        repositories: [...repositories]
      }),
      method: "POST"
    }
  );

  return result.token;
}

function canApply(permission) {
  return (
    ["admin", "maintain", "write"].includes(permission?.permission) ||
    permission?.user?.permissions?.admin === true ||
    permission?.user?.permissions?.maintain === true ||
    permission?.user?.permissions?.push === true
  );
}

export async function processWebhookApply({
  appId,
  deliveryId,
  fetchImplementation = fetch,
  maintainerRepository = defaultMaintainerRepository,
  organization = defaultOrganization,
  payload,
  privateKey
}) {
  if (!isTrustedApplyEvent(payload, organization)) {
    return { status: "ignored" };
  }

  const targetRepository = payload.repository.full_name;
  const token = await createInstallationToken({
    appId,
    fetchImplementation,
    installationId: payload.installation.id,
    maintainerRepository,
    privateKey,
    targetRepository
  });
  const client = new GitHubClient(token, fetchImplementation);
  const [maintainerOwner, maintainerName] = maintainerRepository.split("/");
  const permission = await client.request(
    `/repos/${targetRepository}/collaborators/${encodeURIComponent(payload.comment.user.login)}/permission`
  );

  if (!canApply(permission)) {
    await client.request(
      `/repos/${targetRepository}/issues/${encodeURIComponent(payload.issue.number)}/comments`,
      {
        body: JSON.stringify({
          body: "Hawk refused this command. `/hawk apply` requires write, maintain, or admin access to this repository."
        }),
        method: "POST"
      }
    );
    return { status: "permission-denied", targetRepository };
  }

  await client.request(
    `/repos/${maintainerOwner}/${maintainerName}/issues/1/comments`,
    {
      body: JSON.stringify({
        body: `/hawk apply ${targetRepository}`
      }),
      method: "POST"
    }
  );

  const message = [
    "## Hawk apply requested",
    "",
    `Hawk is processing the checked dependency updates for \`${targetRepository}\`.`,
    "",
    `[Follow the workflow run](https://github.com/${maintainerRepository}/actions/workflows/renovate.yml). Pull requests will appear in this repository after the run completes.`,
    "",
    `<!-- hawk-delivery:${deliveryId || "unknown"} -->`
  ].join("\n");

  await client.request(
    `/repos/${targetRepository}/issues/${encodeURIComponent(payload.issue.number)}/comments`,
    {
      body: JSON.stringify({ body: message }),
      method: "POST"
    }
  );

  return { status: "apply-dispatched", targetRepository };
}

function readBody(request) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let length = 0;

    request.on("data", (chunk) => {
      length += chunk.length;
      if (length > maximumBodyBytes) {
        reject(new Error("Webhook payload exceeds the 1 MiB limit."));
        request.destroy();
        return;
      }
      chunks.push(chunk);
    });
    request.on("end", () => resolve(Buffer.concat(chunks)));
    request.on("error", reject);
  });
}

function send(response, status, body) {
  response.writeHead(status, {
    "Cache-Control": "no-store",
    "Content-Type": "application/json; charset=utf-8",
    "X-Content-Type-Options": "nosniff"
  });
  response.end(JSON.stringify(body));
}

export function createWebhookServer({
  appId,
  fetchImplementation = fetch,
  maintainerRepository = defaultMaintainerRepository,
  organization = defaultOrganization,
  privateKey,
  webhookSecret
}) {
  const deliveries = new Map();

  return http.createServer(async (request, response) => {
    const url = new URL(request.url || "/", "http://127.0.0.1");
    if (request.method === "GET" && url.pathname === "/health") {
      send(response, 200, { service: "hawk-webhook", status: "ok" });
      return;
    }

    if (request.method !== "POST" || url.pathname !== "/webhooks/github") {
      send(response, 404, { error: "not_found" });
      return;
    }

    let body;
    try {
      body = await readBody(request);
    } catch (error) {
      send(response, 413, { error: error.message });
      return;
    }

    if (
      !verifyWebhookSignature(
        webhookSecret,
        body,
        request.headers["x-hub-signature-256"]
      )
    ) {
      send(response, 401, { error: "invalid_signature" });
      return;
    }

    const deliveryId = String(request.headers["x-github-delivery"] || "");
    if (deliveryId && deliveries.has(deliveryId)) {
      send(response, 202, { status: "duplicate_ignored" });
      return;
    }

    let payload;
    try {
      payload = JSON.parse(body.toString("utf8"));
    } catch {
      send(response, 400, { error: "invalid_json" });
      return;
    }

    const eventName = request.headers["x-github-event"];
    if (eventName === "ping") {
      send(response, 200, { status: "pong" });
      return;
    }
    if (eventName !== "issue_comment") {
      send(response, 202, { status: "event_ignored" });
      return;
    }

    if (deliveryId) {
      deliveries.set(deliveryId, Date.now());
      for (const [id, timestamp] of deliveries) {
        if (Date.now() - timestamp > 3_600_000) {
          deliveries.delete(id);
        }
      }
    }

    try {
      const result = await processWebhookApply({
        appId,
        deliveryId,
        fetchImplementation,
        maintainerRepository,
        organization,
        payload,
        privateKey
      });
      console.log(
        JSON.stringify({
          deliveryId,
          repository: payload.repository?.full_name,
          result: result.status
        })
      );
      send(response, 202, result);
    } catch (error) {
      if (deliveryId) {
        deliveries.delete(deliveryId);
      }
      console.error(
        JSON.stringify({
          deliveryId,
          error: error.message,
          repository: payload.repository?.full_name
        })
      );
      send(response, 500, { error: "webhook_processing_failed" });
    }
  });
}

export async function main() {
  const appId = process.env.HAWK_APP_ID;
  const privateKey = process.env.HAWK_PRIVATE_KEY_PATH
    ? await fs.readFile(process.env.HAWK_PRIVATE_KEY_PATH, "utf8")
    : (process.env.HAWK_PRIVATE_KEY || "").replaceAll("\\n", "\n");
  const webhookSecret = process.env.HAWK_WEBHOOK_SECRET;
  if (!appId || !privateKey || !webhookSecret) {
    throw new Error(
      "HAWK_APP_ID, HAWK_PRIVATE_KEY, and HAWK_WEBHOOK_SECRET are required."
    );
  }

  const host = process.env.HAWK_WEBHOOK_HOST || "127.0.0.1";
  const port = Number(process.env.HAWK_WEBHOOK_PORT || 8790);
  const server = createWebhookServer({
    appId,
    privateKey,
    webhookSecret
  });
  server.listen(port, host, () => {
    console.log(`Hawk webhook listening on http://${host}:${port}`);
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}
