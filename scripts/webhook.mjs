import crypto from "node:crypto";
import fs from "node:fs/promises";
import http from "node:http";
import path from "node:path";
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
const maximumWebhookBytes = 1_048_576;
const maximumSnapshotBytes = 5_242_880;
const historyLimit = 90;
const mimeTypes = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".ico": "image/x-icon",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml"
};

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

function safeTokenEqual(expected, received = "") {
  if (!expected || !received) {
    return false;
  }
  const expectedBuffer = Buffer.from(expected);
  const receivedBuffer = Buffer.from(received);
  return (
    expectedBuffer.length === receivedBuffer.length &&
    crypto.timingSafeEqual(expectedBuffer, receivedBuffer)
  );
}

export function parseWebhookCommand(body = "") {
  const match = String(body)
    .trim()
    .match(/^\/hawk\s+(apply|cancel|retry|status)\s*$/i);
  return match ? { name: match[1].toLowerCase() } : null;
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

async function statusMessage(client, repository) {
  const encoded = encodeRepository(repository);
  const [metadata, pulls] = await Promise.all([
    client.request(`/repos/${encoded}`),
    client.request(`/repos/${encoded}/pulls?state=open&per_page=100`)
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
    "",
    updatePulls.length
      ? updatePulls
          .slice(0, 10)
          .map((pull) => `- [#${pull.number} ${pull.title}](${pull.html_url})`)
          .join("\n")
      : "No dependency update pull request is currently open."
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
    const body = await statusMessage(targetClient, targetRepository);
    await addIssueComment(
      targetClient,
      targetRepository,
      payload.issue.number,
      body
    );
    return { status: "repository-status", targetRepository };
  }

  const maintainerClient = await createMaintainerClient({
    appClient,
    fetchImplementation,
    maintainerRepository
  });
  await addIssueComment(
    maintainerClient,
    maintainerRepository,
    1,
    `/hawk ${command.name} ${targetRepository}`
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
    "Cache-Control": contentType.startsWith("text/html")
      ? "no-cache"
      : "public, max-age=300",
    "Content-Security-Policy":
      "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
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

export function validateSnapshot(snapshot) {
  return Boolean(
    snapshot &&
      typeof snapshot.generatedAt === "string" &&
      Number.isFinite(Date.parse(snapshot.generatedAt)) &&
      typeof snapshot.organization === "string" &&
      /^[A-Za-z0-9_.-]{1,100}$/.test(snapshot.organization) &&
      snapshot.summary &&
      typeof snapshot.summary === "object" &&
      !Array.isArray(snapshot.summary) &&
      Array.isArray(snapshot.repositories) &&
      snapshot.repositories.length <= 5_000 &&
      snapshot.repositories.every(
        (repository) =>
          repository &&
          typeof repository.name === "string" &&
          repository.name.length > 0 &&
          repository.name.length <= 200
      )
  );
}

async function readHistory(historyPath) {
  try {
    const value = JSON.parse(await fs.readFile(historyPath, "utf8"));
    return Array.isArray(value.snapshots) ? value : { snapshots: [] };
  } catch (error) {
    if (error.code === "ENOENT" || error instanceof SyntaxError) {
      return { snapshots: [] };
    }
    throw error;
  }
}

export async function storeSnapshot(historyPath, snapshot) {
  const history = await readHistory(historyPath);
  const snapshots = [
    ...history.snapshots.filter(
      (entry) =>
        entry.generatedAt !== snapshot.generatedAt ||
        entry.organization !== snapshot.organization
    ),
    snapshot
  ]
    .sort((left, right) => left.generatedAt.localeCompare(right.generatedAt))
    .slice(-historyLimit);
  await fs.mkdir(path.dirname(historyPath), { recursive: true });
  const processIdentifier = globalThis.process?.pid || Date.now();
  const temporaryPath = `${historyPath}.${processIdentifier}.tmp`;
  await fs.writeFile(
    temporaryPath,
    `${JSON.stringify({ snapshots }, null, 2)}\n`,
    { mode: 0o600 }
  );
  await fs.rename(temporaryPath, historyPath);
  return snapshots;
}

export function dashboardPayload(history, organization) {
  const snapshots = (history.snapshots || []).filter(
    (snapshot) => snapshot.organization === organization
  );
  const current = snapshots.at(-1) || null;
  return {
    current,
    history: snapshots.map((snapshot) => ({
      generatedAt: snapshot.generatedAt,
      organization: snapshot.organization,
      outcome: snapshot.outcome,
      summary: snapshot.summary
    }))
  };
}

function staticFileForPath(pathname) {
  const routes = {
    "/": "index.html",
    "/dashboard": "dashboard.html",
    "/privacy": "privacy.html",
    "/support": "support.html"
  };
  return routes[pathname] || pathname.replace(/^\/+/, "");
}

function applicationPath(pathname) {
  if (pathname === "/hawk") {
    return "/";
  }
  if (pathname.startsWith("/hawk/")) {
    return pathname.slice("/hawk".length) || "/";
  }
  return pathname;
}

async function serveStatic(response, pathname, siteRoot) {
  const relativeFile = staticFileForPath(pathname);
  response.setHeader("X-Hawk-Static-File", relativeFile || "none");
  const resolvedRoot = path.resolve(siteRoot);
  const filePath = path.resolve(resolvedRoot, relativeFile);
  if (
    filePath !== resolvedRoot &&
    !filePath.startsWith(`${resolvedRoot}${path.sep}`)
  ) {
    sendJson(response, 404, { error: "not_found" });
    return;
  }
  try {
    const value = await fs.readFile(filePath);
    const contentType =
      mimeTypes[path.extname(filePath).toLowerCase()] ||
      "application/octet-stream";
    response.writeHead(200, securityHeaders(contentType));
    response.end(value);
  } catch (error) {
    response.setHeader("X-Hawk-Static-Error", error.code || "unknown");
    if (error.code === "ENOENT" || error.code === "EISDIR") {
      sendJson(response, 404, { error: "not_found" });
      return;
    }
    throw error;
  }
}

export function createWebhookServer({
  allowedOrganizations = [defaultOrganization],
  appId,
  dashboardToken,
  fetchImplementation = fetch,
  historyPath = path.resolve(
    process.cwd(),
    ".data",
    "dashboard-history.json"
  ),
  maintainerRepository = defaultMaintainerRepository,
  privateKey,
  siteRoot = path.resolve(import.meta.dirname, "..", "site"),
  webhookSecret
}) {
  const deliveries = new Map();
  const allowedOrganizationSet = normalizeOrganizations(allowedOrganizations);

  return http.createServer(async (request, response) => {
    const url = new URL(request.url || "/", "http://127.0.0.1");
    const requestPath = applicationPath(url.pathname);
    response.setHeader("X-Hawk-Request-Path", encodeURIComponent(requestPath));
    try {
      if (request.method === "GET" && requestPath === "/health") {
        let staticSite = "ready";
        try {
          await fs.access(path.resolve(siteRoot, "index.html"));
        } catch {
          staticSite = "missing";
        }
        sendJson(response, staticSite === "ready" ? 200 : 503, {
          service: "hawk-platform",
          staticSiteConfigured:
            path.resolve(siteRoot) ===
            path.resolve("/var/lib/cybrense-hawk/site"),
          staticSite,
          status: staticSite === "ready" ? "ok" : "degraded"
        });
        return;
      }
      if (request.method === "GET" && requestPath === "/api/dashboard") {
        const organization =
          url.searchParams.get("organization") || [...allowedOrganizationSet][0];
        if (!allowedOrganizationSet.has(organization)) {
          sendJson(response, 404, { error: "organization_not_found" });
          return;
        }
        sendJson(
          response,
          200,
          dashboardPayload(await readHistory(historyPath), organization)
        );
        return;
      }
      if (request.method === "POST" && requestPath === "/api/snapshots") {
        const authorization = String(request.headers.authorization || "");
        const receivedToken = authorization.startsWith("Bearer ")
          ? authorization.slice(7)
          : "";
        if (!safeTokenEqual(dashboardToken, receivedToken)) {
          sendJson(response, 401, { error: "invalid_token" });
          return;
        }
        const body = await readBody(request, maximumSnapshotBytes);
        let snapshot;
        try {
          snapshot = JSON.parse(body.toString("utf8"));
        } catch {
          sendJson(response, 400, { error: "invalid_json" });
          return;
        }
        if (!validateSnapshot(snapshot)) {
          sendJson(response, 422, { error: "invalid_snapshot" });
          return;
        }
        if (!allowedOrganizationSet.has(snapshot.organization)) {
          sendJson(response, 403, { error: "organization_not_allowed" });
          return;
        }
        const snapshots = await storeSnapshot(historyPath, snapshot);
        sendJson(response, 202, {
          snapshots: snapshots.length,
          status: "stored"
        });
        return;
      }
      if (request.method === "POST" && requestPath === "/webhooks/github") {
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
          sendJson(response, 401, { error: "invalid_signature" });
          return;
        }
        const deliveryId = String(request.headers["x-github-delivery"] || "");
        if (deliveryId && deliveries.has(deliveryId)) {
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
        if (eventName === "ping") {
          sendJson(response, 200, { status: "pong" });
          return;
        }
        if (eventName !== "issue_comment") {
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
          sendJson(response, 202, result);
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
          sendJson(response, 500, { error: "webhook_processing_failed" });
        }
        return;
      }
      if (request.method === "GET") {
        await serveStatic(response, requestPath, siteRoot);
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
  const dashboardToken = process.env.HAWK_DASHBOARD_TOKEN;
  if (!appId || !privateKey || !webhookSecret || !dashboardToken) {
    throw new Error(
      "HAWK_APP_ID, HAWK_PRIVATE_KEY, HAWK_WEBHOOK_SECRET, and HAWK_DASHBOARD_TOKEN are required."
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
    dashboardToken,
    historyPath:
      process.env.HAWK_DASHBOARD_HISTORY_PATH ||
      "/var/lib/cybrense-hawk/dashboard-history.json",
    privateKey,
    siteRoot:
      process.env.HAWK_SITE_ROOT ||
      path.resolve(import.meta.dirname, "..", "site"),
    webhookSecret
  });
  server.listen(port, host, () => {
    console.log(`Hawk platform listening on http://${host}:${port}`);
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
