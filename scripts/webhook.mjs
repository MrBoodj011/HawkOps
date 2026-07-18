import crypto from "node:crypto";
import fs from "node:fs/promises";
import http from "node:http";
import { pathToFileURL } from "node:url";
import {
  buildDependencyExplanation,
  createSnoozeRecord,
  encodeSnoozeMarker,
  fetchNpmPackageReputation,
  parseDashboardCommand,
  resolveActiveSnoozes
} from "./dependency-intelligence.mjs";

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
const maximumWebhookBytes = 1_048_576;

function encodeJson(value) {
  return Buffer.from(JSON.stringify(value)).toString("base64url");
}

function encodeRepository(repository) {
  return repository.split("/").map(encodeURIComponent).join("/");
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
  return parseDashboardCommand(body);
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

function normalizeOrganizations(organizations) {
  const values =
    organizations instanceof Set
      ? [...organizations]
      : Array.isArray(organizations)
        ? organizations
        : [organizations || defaultOrganization];
  return new Set(values.map(String).map((value) => value.trim()).filter(Boolean));
}

export function isTrustedCommandEvent(
  payload,
  organizations = [defaultOrganization]
) {
  const allowedOrganizations = normalizeOrganizations(organizations);
  const labels = dashboardLabels(payload.issue);
  const owner = payload.repository?.owner?.login;
  return (
    payload.action === "created" &&
    Boolean(parseWebhookCommand(payload.comment?.body)) &&
    allowedOrganizations.has(owner) &&
    payload.repository?.full_name?.startsWith(`${owner}/`) &&
    !payload.issue?.pull_request &&
    payload.issue?.state === "open" &&
    hasTrustedDashboardProfile(payload.issue, labels) &&
    trustedAssociations.has(payload.comment?.author_association) &&
    Boolean(payload.comment?.user?.login) &&
    Number.isInteger(payload.installation?.id)
  );
}

export function isTrustedApplyEvent(
  payload,
  organization = defaultOrganization
) {
  return (
    parseWebhookCommand(payload.comment?.body)?.name === "apply" &&
    isTrustedCommandEvent(payload, [organization])
  );
}

class GitHubClient {
  constructor(token, fetchImplementation = fetch) {
    this.token = token;
    this.fetch = fetchImplementation;
  }

  async request(endpoint, options = {}) {
    const response = await this.fetch(`https://api.github.com${endpoint}`, {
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
    const text = await response.text();
    if (!response.ok) {
      const error = new Error(
        `${options.method || "GET"} ${endpoint}: ${response.status} ${text.slice(0, 300)}`
      );
      error.status = response.status;
      throw error;
    }
    if (text) {
      return JSON.parse(text);
    }
    return typeof response.json === "function" ? response.json() : null;
  }

  async paginate(endpoint) {
    const values = [];
    for (let page = 1; ; page += 1) {
      const separator = endpoint.includes("?") ? "&" : "?";
      const current = await this.request(
        `${endpoint}${separator}per_page=100&page=${page}`
      );
      values.push(...current);
      if (current.length < 100) {
        return values;
      }
    }
  }
}

async function createScopedInstallationToken({
  appClient,
  installationId,
  permissions,
  repositories
}) {
  const result = await appClient.request(
    `/app/installations/${encodeURIComponent(installationId)}/access_tokens`,
    {
      body: JSON.stringify({ permissions, repositories }),
      method: "POST"
    }
  );
  return result.token;
}

async function createTargetClient({
  appClient,
  fetchImplementation,
  installationId,
  targetRepository
}) {
  const token = await createScopedInstallationToken({
    appClient,
    installationId,
    permissions: {
      administration: "read",
      issues: "write",
      metadata: "read",
      pull_requests: "read"
    },
    repositories: [targetRepository.split("/")[1]]
  });
  return new GitHubClient(token, fetchImplementation);
}

async function createMaintainerClient({
  appClient,
  fetchImplementation,
  maintainerRepository
}) {
  const installation = await appClient.request(
    `/repos/${encodeRepository(maintainerRepository)}/installation`
  );
  const token = await createScopedInstallationToken({
    appClient,
    installationId: installation.id,
    permissions: { issues: "write", metadata: "read" },
    repositories: [maintainerRepository.split("/")[1]]
  });
  return new GitHubClient(token, fetchImplementation);
}

function canManage(permission) {
  return (
    ["admin", "maintain", "write"].includes(permission?.permission) ||
    permission?.user?.permissions?.admin === true ||
    permission?.user?.permissions?.maintain === true ||
    permission?.user?.permissions?.push === true
  );
}

async function addIssueComment(client, repository, issueNumber, body) {
  return client.request(
    `/repos/${encodeRepository(repository)}/issues/${encodeURIComponent(issueNumber)}/comments`,
    {
      body: JSON.stringify({ body }),
      method: "POST"
    }
  );
}

async function statusMessage(client, repository, issueNumber) {
  const encoded = encodeRepository(repository);
  const [metadata, pulls, comments] = await Promise.all([
    client.request(`/repos/${encoded}`),
    client.paginate(`/repos/${encoded}/pulls?state=open`),
    client.paginate(
      `/repos/${encoded}/issues/${encodeURIComponent(issueNumber)}/comments`
    )
  ]);
  const updatePulls = pulls.filter(
    (pull) =>
      pull.user?.login === "cybrense-hawk[bot]" ||
      pull.head?.ref?.startsWith("renovate/")
  );
  return [
    "## Hawk repository status",
    "",
    `- Repository: [${repository}](${metadata.html_url})`,
    `- Default branch: \`${metadata.default_branch}\``,
    `- Open dependency update PRs: **${updatePulls.length}**`,
    `- Active package snoozes: **${resolveActiveSnoozes(
      comments.filter(
        (comment) => comment.user?.login === "cybrense-hawk[bot]"
      )
    ).length}**`,
    "",
    updatePulls.length
      ? updatePulls
          .slice(0, 10)
          .map((pull) => `- [#${pull.number} ${pull.title}](${pull.html_url})`)
          .join("\n")
      : "No dependency update pull request is currently open."
  ].join("\n");
}

async function explainPackage(client, repository, issue, packageName) {
  const [pulls, reputation] = await Promise.all([
    client.paginate(`/repos/${encodeRepository(repository)}/pulls?state=open`),
    fetchNpmPackageReputation(packageName, client.fetch)
  ]);
  return buildDependencyExplanation({
    dashboardBody: issue.body || "",
    packageName,
    pulls,
    reputation
  });
}

function snoozeMessage(command, actor, now = new Date()) {
  const active = command.name === "snooze";
  const record = createSnoozeRecord({
    active,
    actor,
    createdAt: now.toISOString(),
    days: command.days,
    packageName: command.packageName
  });
  return [
    active
      ? `## Hawk snoozed \`${command.packageName}\``
      : `## Hawk resumed \`${command.packageName}\``,
    "",
    active
      ? `Updates for this package are paused until **${record.until.slice(0, 10)} UTC**.`
      : "The package is no longer snoozed and will be eligible on the next Hawk run.",
    "",
    `Requested by @${actor}.`,
    "",
    encodeSnoozeMarker(record)
  ].join("\n");
}

export async function processWebhookCommand({
  allowedOrganizations = [defaultOrganization],
  appId,
  deliveryId,
  fetchImplementation = fetch,
  maintainerRepository = defaultMaintainerRepository,
  payload,
  privateKey
}) {
  if (!isTrustedCommandEvent(payload, allowedOrganizations)) {
    return { status: "ignored" };
  }

  const command = parseWebhookCommand(payload.comment.body);
  const targetRepository = payload.repository.full_name;
  const appClient = new GitHubClient(
    createAppJwt(appId, privateKey),
    fetchImplementation
  );
  const targetClient = await createTargetClient({
    appClient,
    fetchImplementation,
    installationId: payload.installation.id,
    targetRepository
  });
  const permission = await targetClient.request(
    `/repos/${encodeRepository(targetRepository)}/collaborators/${encodeURIComponent(payload.comment.user.login)}/permission`
  );

  if (!canManage(permission)) {
    await addIssueComment(
      targetClient,
      targetRepository,
      payload.issue.number,
      `Hawk refused this command. \`/hawk ${command.name}\` requires write, maintain, or admin access to this repository.`
    );
    return { status: "permission-denied", targetRepository };
  }

  if (command.name === "status") {
    const body = await statusMessage(
      targetClient,
      targetRepository,
      payload.issue.number
    );
    await addIssueComment(
      targetClient,
      targetRepository,
      payload.issue.number,
      body
    );
    return { status: "repository-status", targetRepository };
  }

  if (command.name === "explain") {
    const body = await explainPackage(
      targetClient,
      targetRepository,
      payload.issue,
      command.packageName
    );
    await addIssueComment(
      targetClient,
      targetRepository,
      payload.issue.number,
      body
    );
    return {
      packageName: command.packageName,
      status: "package-explained",
      targetRepository
    };
  }

  if (command.name === "snooze" || command.name === "unsnooze") {
    await addIssueComment(
      targetClient,
      targetRepository,
      payload.issue.number,
      snoozeMessage(command, payload.comment.user.login)
    );
    return {
      packageName: command.packageName,
      status: command.name === "snooze" ? "package-snoozed" : "package-resumed",
      targetRepository
    };
  }

  const maintainerClient = await createMaintainerClient({
    appClient,
    fetchImplementation,
    maintainerRepository
  });
  const relayedCommand =
    command.name === "remediate" || command.name === "rollback"
      ? `/hawk ${command.name} ${targetRepository}#${command.pullNumber}`
      : `/hawk ${command.name} ${targetRepository}`;
  await addIssueComment(
    maintainerClient,
    maintainerRepository,
    1,
    relayedCommand
  );

  const commandLabel =
    command.name === "cancel"
      ? "cancel"
      : command.name === "retry"
        ? "retry"
        : "apply";
  const message = [
    `## Hawk ${commandLabel} requested`,
    "",
    `Hawk accepted \`/hawk ${command.name}\` for \`${targetRepository}\`.`,
    "",
    `[Follow Hawk workflows](https://github.com/${maintainerRepository}/actions).`,
    "",
    `<!-- hawk-delivery:${deliveryId || "unknown"} -->`
  ].join("\n");
  await addIssueComment(
    targetClient,
    targetRepository,
    payload.issue.number,
    message
  );

  return {
    status: `${command.name}-dispatched`,
    targetRepository
  };
}

export function processWebhookApply(options) {
  return processWebhookCommand(options);
}

function readBody(request, maximumBytes) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let length = 0;
    request.on("data", (chunk) => {
      length += chunk.length;
      if (length > maximumBytes) {
        reject(new Error(`Request body exceeds ${maximumBytes} bytes.`));
        request.destroy();
        return;
      }
      chunks.push(chunk);
    });
    request.on("end", () => resolve(Buffer.concat(chunks)));
    request.on("error", reject);
  });
}

function securityHeaders(contentType) {
  return {
    "Cache-Control": "no-store",
    "Content-Security-Policy":
      "default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
    "Content-Type": contentType,
    "Permissions-Policy": "camera=(), geolocation=(), microphone=()",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY"
  };
}

function sendJson(response, status, body) {
  response.writeHead(status, {
    ...securityHeaders("application/json; charset=utf-8"),
    "Cache-Control": "no-store"
  });
  response.end(JSON.stringify(body));
}

export function createWebhookServer({
  allowedOrganizations = [defaultOrganization],
  appId,
  fetchImplementation = fetch,
  maintainerRepository = defaultMaintainerRepository,
  privateKey,
  webhookSecret
}) {
  const deliveries = new Map();
  const allowedOrganizationSet = normalizeOrganizations(allowedOrganizations);
  const startedAt = Date.now();
  const metrics = {
    accepted: 0,
    deliveries: 0,
    duplicates: 0,
    ignored: 0,
    processingFailures: 0,
    signatureFailures: 0
  };
  let lastDeliveryAt = null;

  return http.createServer(async (request, response) => {
    const url = new URL(request.url || "/", "http://127.0.0.1");
    const requestPath = url.pathname;
    try {
      if (request.method === "GET" && requestPath === "/health") {
        sendJson(response, 200, {
          mode: "github-only",
          metrics,
          lastDeliveryAt,
          service: "hawk-webhook",
          status: "ok",
          uptimeSeconds: Math.floor((Date.now() - startedAt) / 1_000)
        });
        return;
      }
      if (request.method === "POST" && requestPath === "/webhooks/github") {
        metrics.deliveries += 1;
        let body;
        try {
          body = await readBody(request, maximumWebhookBytes);
        } catch (error) {
          sendJson(response, 413, { error: error.message });
          return;
        }
        if (
          !verifyWebhookSignature(
            webhookSecret,
            body,
            request.headers["x-hub-signature-256"]
          )
        ) {
          metrics.signatureFailures += 1;
          sendJson(response, 401, { error: "invalid_signature" });
          return;
        }
        const deliveryId = String(request.headers["x-github-delivery"] || "");
        if (deliveryId && deliveries.has(deliveryId)) {
          metrics.duplicates += 1;
          sendJson(response, 202, { status: "duplicate_ignored" });
          return;
        }
        let payload;
        try {
          payload = JSON.parse(body.toString("utf8"));
        } catch {
          sendJson(response, 400, { error: "invalid_json" });
          return;
        }
        const eventName = request.headers["x-github-event"];
        lastDeliveryAt = new Date().toISOString();
        if (eventName === "ping") {
          metrics.accepted += 1;
          sendJson(response, 200, { status: "pong" });
          return;
        }
        if (eventName !== "issue_comment") {
          metrics.ignored += 1;
          sendJson(response, 202, { status: "event_ignored" });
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
          const result = await processWebhookCommand({
            allowedOrganizations,
            appId,
            deliveryId,
            fetchImplementation,
            maintainerRepository,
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
          if (result.status === "ignored") {
            metrics.ignored += 1;
          } else {
            metrics.accepted += 1;
          }
          sendJson(response, 202, result);
        } catch (error) {
          metrics.processingFailures += 1;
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
          sendJson(response, 500, { error: "webhook_processing_failed" });
        }
        return;
      }
      sendJson(response, 404, { error: "not_found" });
    } catch (error) {
      console.error(error);
      if (!response.headersSent) {
        sendJson(response, 500, { error: "internal_error" });
      } else {
        response.end();
      }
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
  const allowedOrganizations = (
    process.env.HAWK_ALLOWED_ORGANIZATIONS || defaultOrganization
  )
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);
  const host = process.env.HAWK_WEBHOOK_HOST || "127.0.0.1";
  const port = Number(process.env.HAWK_WEBHOOK_PORT || 8790);
  const server = createWebhookServer({
    allowedOrganizations,
    appId,
    privateKey,
    webhookSecret
  });
  server.listen(port, host, () => {
    console.log(`Hawk webhook listening on http://${host}:${port}`);
  });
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
