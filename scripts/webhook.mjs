import crypto from "node:crypto";
import fs from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import { pathToFileURL } from "node:url";
import {
  buildDependencyExplanation,
  createFreezeRecord,
  createSnoozeRecord,
  encodeFreezeMarker,
  encodeSnoozeMarker,
  fetchNpmPackageReputation,
  parseDashboardCommand,
  resolveActiveSnoozes
} from "./dependency-intelligence.mjs";
import {
  createSignedAuditRecord,
  encodeAuditMarker
} from "./audit-trail.mjs";
import {
  assessPullRequest,
  buildCheckRun,
  changedPackageNames,
  escapeMarkdownText,
  prCommentMarker,
  renderPullRequestComment
} from "./pr-intelligence.mjs";
import {
  buildDoctorReport,
  buildPreviewReport
} from "./repository-inspection.mjs";
import {
  extractCveIds,
  fetchEpssScores,
  fetchKnownExploitedCves,
  mergeReachabilityEvidence,
  mergeVulnerabilityAlerts,
  osvFindingsToAlerts,
  queryOsvPackages
} from "./advanced-intelligence.mjs";
import {
  CircuitBreaker,
  EncryptedDeliveryJournal,
  TokenBucket,
  replayDeliveries,
  withRetry
} from "./reliability.mjs";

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
const pullRequestActions = new Set([
  "labeled",
  "opened",
  "ready_for_review",
  "reopened",
  "synchronize",
  "unlabeled"
]);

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
    this.breaker = new CircuitBreaker();
    this.token = token;
    this.fetch = fetchImplementation;
    this.rateLimiter = new TokenBucket({
      capacity: 80,
      refillPerSecond: 8
    });
  }

  async request(endpoint, options = {}) {
    return this.breaker.execute(() =>
      withRetry(
        async () => {
          if (!this.rateLimiter.take()) {
            const error = new Error("Hawk GitHub API rate guard is active.");
            error.status = 429;
            throw error;
          }
          const response = await this.fetch(
            `https://api.github.com${endpoint}`,
            {
              ...options,
              headers: {
                Accept: "application/vnd.github+json",
                Authorization: `Bearer ${this.token}`,
                "Content-Type": "application/json",
                "User-Agent": "cybrense-hawk-webhook",
                "X-GitHub-Api-Version": apiVersion,
                ...options.headers
              }
            }
          );
          const text = await response.text();
          if (response.status === 404 && options.allowNotFound) {
            return null;
          }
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
          return typeof response.json === "function"
            ? response.json()
            : null;
        },
        {
          baseDelayMs: 250,
          maximumAttempts: 4,
          retryable: (error) =>
            !error?.status ||
            [408, 409, 429, 500, 502, 503, 504].includes(error.status)
        }
      )
    );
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
  return result;
}

async function createTargetClient({
  appClient,
  fetchImplementation,
  installationId,
  targetRepository
}) {
  const requestedPermissions = {
    administration: "read",
    contents: "read",
    issues: "write",
    metadata: "read",
    pull_requests: "read",
    vulnerability_alerts: "read"
  };
  const token = await createScopedInstallationToken({
    appClient,
    installationId,
    permissions: requestedPermissions,
    repositories: [targetRepository.split("/")[1]]
  });
  const client = new GitHubClient(token.token, fetchImplementation);
  client.grantedPermissions = token.permissions || requestedPermissions;
  return client;
}

async function createPullRequestClient({
  appClient,
  fetchImplementation,
  installationId,
  targetRepository
}) {
  const requestedPermissions = {
    checks: "write",
    contents: "read",
    issues: "write",
    metadata: "read",
    pull_requests: "write",
    vulnerability_alerts: "read"
  };
  const token = await createScopedInstallationToken({
    appClient,
    installationId,
    permissions: requestedPermissions,
    repositories: [targetRepository.split("/")[1]]
  });
  const client = new GitHubClient(token.token, fetchImplementation);
  client.grantedPermissions = token.permissions || requestedPermissions;
  return client;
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
  return new GitHubClient(token.token, fetchImplementation);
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

async function safeRequest(client, endpoint, fallback) {
  try {
    return await client.request(endpoint);
  } catch (error) {
    if ([403, 404, 451].includes(error.status)) {
      return fallback;
    }
    throw error;
  }
}

async function repositorySbom(client, repository) {
  const value = await safeRequest(
    client,
    `/repos/${encodeRepository(repository)}/dependency-graph/sbom`,
    { sbom: {} }
  );
  return value?.sbom || {};
}

function profileLicensePolicy(profile = "balanced") {
  if (profile === "strict") {
    return {
      denied: [
        "AGPL-3.0",
        "AGPL-3.0-only",
        "AGPL-3.0-or-later",
        "BUSL-1.1",
        "SSPL-1.0"
      ],
      unknown: "block"
    };
  }
  if (profile === "fast") {
    return { denied: ["SSPL-1.0"], unknown: "allow" };
  }
  return { denied: ["BUSL-1.1", "SSPL-1.0"], unknown: "warn" };
}

function profileSecurityPolicy(policy = {}) {
  const defaults = {
    strict: {
      maximumRiskScore: 60,
      reachabilityRequired: true,
      scorecardMinimum: 8
    },
    balanced: {
      maximumRiskScore: 75,
      reachabilityRequired: false,
      scorecardMinimum: 6
    },
    fast: {
      maximumRiskScore: 90,
      reachabilityRequired: false,
      scorecardMinimum: 5
    }
  }[policy.profile] || {
    maximumRiskScore: 75,
    reachabilityRequired: false,
    scorecardMinimum: 6
  };
  return {
    deniedPackages: Array.isArray(policy.deniedPackages)
      ? policy.deniedPackages
      : [],
    incidentMode: policy.incidentMode === true,
    maximumRiskScore: Number.isFinite(Number(policy.maximumRiskScore))
      ? Number(policy.maximumRiskScore)
      : defaults.maximumRiskScore,
    reachabilityRequired:
      policy.reachabilityRequired ?? defaults.reachabilityRequired,
    scorecardMinimum: Number.isFinite(Number(policy.scorecardMinimum))
      ? Number(policy.scorecardMinimum)
      : defaults.scorecardMinimum
  };
}

async function repositoryPolicy(client, repository, ref) {
  const value = await safeRequest(
    client,
    `/repos/${encodeRepository(repository)}/contents/.github/hawk-policy.json?ref=${encodeURIComponent(ref)}`,
    null
  );
  if (!value?.content) {
    return { profile: "balanced" };
  }
  try {
    return JSON.parse(
      Buffer.from(value.content, "base64").toString("utf8")
    );
  } catch {
    return { profile: "strict" };
  }
}

async function repositoryJson(
  client,
  repository,
  filePath,
  ref,
  fallback = {}
) {
  const value = await safeRequest(
    client,
    `/repos/${encodeRepository(repository)}/contents/${filePath
      .split("/")
      .map(encodeURIComponent)
      .join("/")}?ref=${encodeURIComponent(ref)}`,
    null
  );
  if (!value?.content) {
    return fallback;
  }
  try {
    return JSON.parse(Buffer.from(value.content, "base64").toString("utf8"));
  } catch {
    return fallback;
  }
}

async function openSsfScorecard(repository, fetchImplementation = fetch) {
  try {
    const response = await fetchImplementation(
      `https://api.scorecard.dev/projects/github.com/${encodeRepository(
        repository
      )}`,
      {
        headers: {
          Accept: "application/json",
          "User-Agent": "cybrense-hawk-scorecard"
        },
        signal: AbortSignal.timeout(4_000)
      }
    );
    if (!response.ok) {
      return {};
    }
    const text = await response.text();
    return text ? JSON.parse(text) : {};
  } catch {
    return {};
  }
}

async function upsertPullRequestComment(
  client,
  repository,
  pullNumber,
  body
) {
  const comments = await client.paginate(
    `/repos/${encodeRepository(repository)}/issues/${encodeURIComponent(pullNumber)}/comments`
  );
  const existing = comments.find(
    (comment) =>
      comment.user?.login === "cybrense-hawk[bot]" &&
      String(comment.body || "").includes(prCommentMarker)
  );
  if (existing) {
    return client.request(
      `/repos/${encodeRepository(repository)}/issues/comments/${encodeURIComponent(existing.id)}`,
      {
        body: JSON.stringify({ body }),
        method: "PATCH"
      }
    );
  }
  return addIssueComment(client, repository, pullNumber, body);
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
          .map(
            (pull) =>
              `- [#${pull.number} ${escapeMarkdownText(pull.title)}](${pull.html_url})`
          )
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

function auditMarker({
  action,
  actor,
  decision,
  deliveryId,
  evidence,
  privateKey,
  target
}) {
  return encodeAuditMarker(
    createSignedAuditRecord({
      action,
      actor,
      decision,
      deliveryId,
      evidence,
      privateKey,
      target
    })
  );
}

export function isSupportedPullRequestEvent(
  payload,
  organizations = [defaultOrganization]
) {
  const allowedOrganizations = normalizeOrganizations(organizations);
  const owner = payload.repository?.owner?.login;
  return (
    pullRequestActions.has(payload.action) &&
    allowedOrganizations.has(owner) &&
    payload.repository?.full_name?.startsWith(`${owner}/`) &&
    Number.isInteger(payload.installation?.id) &&
    Number.isInteger(payload.pull_request?.number) &&
    Boolean(payload.pull_request?.head?.sha)
  );
}

export async function processPullRequestEvent({
  allowedOrganizations = [defaultOrganization],
  appId,
  deliveryId,
  fetchImplementation = fetch,
  payload,
  privateKey
}) {
  if (!isSupportedPullRequestEvent(payload, allowedOrganizations)) {
    return { status: "ignored" };
  }
  const repository = payload.repository.full_name;
  const pull = payload.pull_request;
  const appClient = new GitHubClient(
    createAppJwt(appId, privateKey),
    fetchImplementation
  );
  const client = await createPullRequestClient({
    appClient,
    fetchImplementation,
    installationId: payload.installation.id,
    targetRepository: repository
  });
  const encoded = encodeRepository(repository);
  const baseRef = payload.repository.default_branch || "main";
  const headRef = pull.head.sha;
  const [
    files,
    sbom,
    alerts,
    policy,
    baseReachabilityEvidence,
    headReachabilityEvidence,
    scorecard,
    semanticBefore,
    semanticAfter,
    securityEvidence
  ] = await Promise.all([
    client.paginate(`/repos/${encoded}/pulls/${pull.number}/files`),
    repositorySbom(client, repository),
    safeRequest(client, `/repos/${encoded}/dependabot/alerts?state=open`, []),
    repositoryPolicy(client, repository, baseRef),
    repositoryJson(
      client,
      repository,
      ".github/hawk-reachability.json",
      baseRef
    ),
    repositoryJson(
      client,
      repository,
      ".github/hawk-reachability.json",
      headRef
    ),
    repositoryJson(client, repository, ".github/hawk-scorecard.json", baseRef),
    repositoryJson(
      client,
      repository,
      ".github/hawk-api-surface.json",
      baseRef
    ),
    repositoryJson(
      client,
      repository,
      ".github/hawk-api-surface.json",
      headRef
    ),
    repositoryJson(
      client,
      repository,
      ".github/hawk-security-evidence.json",
      headRef
    )
  ]);
  const changedPackages = new Set(changedPackageNames(pull));
  const changedSbomPackages = (sbom.packages || []).filter((entry) =>
    changedPackages.has(String(entry.name || "").toLowerCase())
  );
  const [osvFindings, cisaKnownExploited] = await Promise.all([
    queryOsvPackages(changedSbomPackages, fetchImplementation),
    fetchKnownExploitedCves(fetchImplementation)
  ]);
  const vulnerabilityAlerts = mergeVulnerabilityAlerts(
    osvFindingsToAlerts(osvFindings),
    alerts
  );
  const epss = await fetchEpssScores(
    vulnerabilityAlerts.flatMap((alert) => extractCveIds(alert)),
    fetchImplementation
  );
  const scorecardEvidence = Object.keys(scorecard).length
    ? scorecard
    : await openSsfScorecard(repository, fetchImplementation);
  const reachabilityEvidence = mergeReachabilityEvidence(
    baseReachabilityEvidence,
    headReachabilityEvidence
  );
  const analysis = assessPullRequest({
    alerts: vulnerabilityAlerts,
    epss,
    files,
    knownExploited: [
      ...cisaKnownExploited,
      ...(securityEvidence.knownExploited || [])
    ],
    licensePolicy: profileLicensePolicy(policy.profile),
    pull,
    reachabilityEvidence,
    sbom,
    scorecard: scorecardEvidence,
    securityPolicy: profileSecurityPolicy(policy),
    semanticDiff: {
      after: semanticAfter,
      before: semanticBefore
    }
  });
  const signedMarker = auditMarker({
    action: "pr-check",
    actor: "cybrense-hawk[bot]",
    decision: analysis.verdict,
    deliveryId,
    evidence: {
      files: files.map((file) => file.filename),
      pullHead: pull.head.sha,
      riskScore: analysis.riskScore
    },
    privateKey,
    target: `${repository}#${pull.number}`
  });
  const check = buildCheckRun(analysis);
  await client.request(`/repos/${encoded}/check-runs`, {
    body: JSON.stringify({
      ...check,
      details_url: `${pull.html_url || `https://github.com/${repository}/pull/${pull.number}`}#issuecomment-new`,
      external_id: `hawk:${deliveryId || pull.head.sha}`,
      head_sha: pull.head.sha
    }),
    method: "POST"
  });
  let commentStatus = "posted";
  try {
    await upsertPullRequestComment(
      client,
      repository,
      pull.number,
      renderPullRequestComment({
        analysis,
        auditMarker: signedMarker,
        pull
      })
    );
  } catch (error) {
    if (![403, 404, 422].includes(error.status)) {
      throw error;
    }
    commentStatus = "unavailable";
  }
  return {
    commentStatus,
    pullNumber: pull.number,
    riskScore: analysis.riskScore,
    status: "pull-request-assessed",
    targetRepository: repository,
    verdict: analysis.verdict
  };
}

async function doctorMessage(client, repository, installationPermissions) {
  const encoded = encodeRepository(repository);
  const metadata = await client.request(`/repos/${encoded}`);
  const [tree, protection] = await Promise.all([
    safeRequest(
      client,
      `/repos/${encoded}/git/trees/${encodeURIComponent(metadata.default_branch)}?recursive=1`,
      { tree: [] }
    ),
    safeRequest(
      client,
      `/repos/${encoded}/branches/${encodeURIComponent(metadata.default_branch)}/protection`,
      null
    )
  ]);
  const files = (tree.tree || [])
    .filter((entry) => entry.type === "blob")
    .map((entry) => entry.path);
  const workflows = [];
  if (files.includes(".github/workflows/hawk-canary.yml")) {
    workflows.push({ name: "Hawk dependency canary" });
  }
  if (
    files.some((file) =>
      /^\.github\/workflows\/(?:codeql|code-scanning)\.ya?ml$/i.test(file)
    )
  ) {
    workflows.push({ name: "CodeQL" });
  }
  return buildDoctorReport({
    branchProtection: protection,
    files,
    permissions: installationPermissions || client.grantedPermissions || {},
    repository,
    security: {
      dependabot:
        metadata.security_and_analysis?.dependabot_security_updates?.status !==
        "disabled",
      secretScanning:
        metadata.security_and_analysis?.secret_scanning?.status !== "disabled"
    },
    webhookActive: true,
    workflows
  });
}

async function previewMessage(client, repository, packageName) {
  const [pulls, reputation, sbom] = await Promise.all([
    client.paginate(
      `/repos/${encodeRepository(repository)}/pulls?state=open`
    ),
    fetchNpmPackageReputation(packageName, client.fetch),
    repositorySbom(client, repository)
  ]);
  return buildPreviewReport({
    packageName,
    pulls,
    reputation,
    sbom
  });
}

function freezeMessage(command, actor) {
  const active = command.name === "freeze";
  const record = createFreezeRecord({
    active,
    actor,
    reason: active
      ? "Repository maintenance frozen by an authorized Hawk operator"
      : "Repository maintenance resumed by an authorized Hawk operator"
  });
  return [
    active ? "## Hawk repository frozen" : "## Hawk repository resumed",
    "",
    active
      ? "Hawk will block new dependency update branches for this repository on the next policy build."
      : "Hawk will allow dependency maintenance again on the next policy build.",
    "",
    `Requested by @${actor}.`,
    "",
    encodeFreezeMarker(record)
  ].join("\n");
}

async function latestMergedDependencyPull(client, repository) {
  const pulls = await client.paginate(
    `/repos/${encodeRepository(repository)}/pulls?state=closed&sort=updated&direction=desc`
  );
  return pulls.find(
    (pull) =>
      pull.merged_at &&
      (pull.user?.login === "cybrense-hawk[bot]" ||
        pull.user?.login === "renovate[bot]" ||
        pull.head?.ref?.startsWith("renovate/"))
  );
}

export async function processWebhookCommand({
  allowedOrganizations = [defaultOrganization],
  appId,
  deliveryId,
  fetchImplementation = fetch,
  globalKillSwitch = false,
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

  if (
    globalKillSwitch &&
    ["apply", "remediate", "retry", "rollback", "rollback-last"].includes(
      command.name
    )
  ) {
    await addIssueComment(
      targetClient,
      targetRepository,
      payload.issue.number,
      [
        "## Hawk global kill switch is active",
        "",
        `\`/hawk ${command.name}\` was not dispatched. Read-only diagnostics and emergency freeze controls remain available.`,
        "",
        auditMarker({
          action: command.name,
          actor: payload.comment.user.login,
          decision: "Blocked by global kill switch",
          deliveryId,
          evidence: { globalKillSwitch: true },
          privateKey,
          target: targetRepository
        })
      ].join("\n")
    );
    return { status: "global-kill-switch", targetRepository };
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

  if (command.name === "doctor") {
    const installation = await appClient.request(
      `/app/installations/${encodeURIComponent(payload.installation.id)}`
    );
    const body = await doctorMessage(
      targetClient,
      targetRepository,
      installation.permissions
    );
    await addIssueComment(
      targetClient,
      targetRepository,
      payload.issue.number,
      `${body}\n\n${auditMarker({
        action: "doctor",
        actor: payload.comment.user.login,
        decision: "Repository inspected",
        deliveryId,
        evidence: { repository: targetRepository },
        privateKey,
        target: targetRepository
      })}`
    );
    return { status: "repository-inspected", targetRepository };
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

  if (command.name === "preview") {
    const body = await previewMessage(
      targetClient,
      targetRepository,
      command.packageName
    );
    await addIssueComment(
      targetClient,
      targetRepository,
      payload.issue.number,
      `${body}\n\n${auditMarker({
        action: "preview",
        actor: payload.comment.user.login,
        decision: "Dry-run only",
        deliveryId,
        evidence: { packageName: command.packageName },
        privateKey,
        target: targetRepository
      })}`
    );
    return {
      packageName: command.packageName,
      status: "package-previewed",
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

  if (command.name === "freeze" || command.name === "unfreeze") {
    await addIssueComment(
      targetClient,
      targetRepository,
      payload.issue.number,
      `${freezeMessage(command, payload.comment.user.login)}\n\n${auditMarker({
        action: command.name,
        actor: payload.comment.user.login,
        decision:
          command.name === "freeze"
            ? "Repository frozen"
            : "Repository resumed",
        deliveryId,
        evidence: { repository: targetRepository },
        privateKey,
        target: targetRepository
      })}`
    );
    return {
      status:
        command.name === "freeze" ? "repository-frozen" : "repository-resumed",
      targetRepository
    };
  }

  const maintainerClient = await createMaintainerClient({
    appClient,
    fetchImplementation,
    maintainerRepository
  });
  let relayName = command.name;
  let relayPullNumber = command.pullNumber;
  if (command.name === "rollback-last") {
    const pull = await latestMergedDependencyPull(
      targetClient,
      targetRepository
    );
    if (!pull) {
      await addIssueComment(
        targetClient,
        targetRepository,
        payload.issue.number,
        "Hawk did not find a merged trusted dependency pull request to roll back."
      );
      return { status: "rollback-target-not-found", targetRepository };
    }
    relayName = "rollback";
    relayPullNumber = pull.number;
  }
  const relayedCommand =
    relayName === "remediate" || relayName === "rollback"
      ? `/hawk ${relayName} ${targetRepository}#${relayPullNumber}`
      : `/hawk ${relayName} ${targetRepository}`;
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
    `<!-- hawk-delivery:${deliveryId || "unknown"} -->`,
    "",
    auditMarker({
      action: command.name,
      actor: payload.comment.user.login,
      decision: "Dispatched",
      deliveryId,
      evidence: {
        pullNumber: relayPullNumber || null,
        relayName,
        repository: targetRepository
      },
      privateKey,
      target: targetRepository
    })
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
    const declaredLength = Number(request.headers["content-length"]);
    if (Number.isFinite(declaredLength) && declaredLength > maximumBytes) {
      request.resume();
      reject(new Error(`Request body exceeds ${maximumBytes} bytes.`));
      return;
    }
    const chunks = [];
    let length = 0;
    let exceeded = false;
    request.on("data", (chunk) => {
      if (exceeded) {
        return;
      }
      length += chunk.length;
      if (length > maximumBytes) {
        exceeded = true;
        chunks.length = 0;
        reject(new Error(`Request body exceeds ${maximumBytes} bytes.`));
        return;
      }
      chunks.push(chunk);
    });
    request.on("end", () => {
      if (!exceeded) {
        resolve(Buffer.concat(chunks));
      }
    });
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
  deliveryJournal = null,
  fetchImplementation = fetch,
  globalKillSwitch = false,
  maintainerRepository = defaultMaintainerRepository,
  privateKey,
  webhookSecret
}) {
  const deliveries = new Map();
  const allowedOrganizationSet = normalizeOrganizations(allowedOrganizations);
  const startedAt = Date.now();
  const metrics = {
    accepted: 0,
    deadLettered: 0,
    deliveries: 0,
    duplicates: 0,
    ignored: 0,
    processingFailures: 0,
    pruned: 0,
    replayed: 0,
    signatureFailures: 0
  };
  let lastDeliveryAt = null;

  const processDelivery = async ({ deliveryId, eventName, payload }) => {
    const result =
      eventName === "pull_request"
        ? await processPullRequestEvent({
            allowedOrganizations,
            appId,
            deliveryId,
            fetchImplementation,
            payload,
            privateKey
          })
        : await processWebhookCommand({
            allowedOrganizations,
            appId,
            deliveryId,
            fetchImplementation,
            globalKillSwitch,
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
    return result;
  };

  const replayTimer = deliveryJournal
    ? setInterval(async () => {
        for (const tenant of allowedOrganizationSet) {
          try {
            const results = await replayDeliveries({
              handler: processDelivery,
              journal: deliveryJournal,
              tenant
            });
            metrics.replayed += results.filter(
              (result) => result.status === "completed"
            ).length;
            metrics.deadLettered += results.filter(
              (result) => result.status === "dead-letter"
            ).length;
          } catch (error) {
            console.error(
              JSON.stringify({
                error: error.message,
                operation: "delivery-replay",
                tenant
              })
            );
          }
        }
      }, 15_000)
    : null;
  replayTimer?.unref();
  const pruneTimer = deliveryJournal
    ? setInterval(async () => {
        for (const tenant of allowedOrganizationSet) {
          try {
            metrics.pruned += (await deliveryJournal.prune(tenant)).length;
          } catch (error) {
            console.error(
              JSON.stringify({
                error: error.message,
                operation: "delivery-prune",
                tenant
              })
            );
          }
        }
      }, 60 * 60_000)
    : null;
  pruneTimer?.unref();

  const server = http.createServer(async (request, response) => {
    const url = new URL(request.url || "/", "http://127.0.0.1");
    const requestPath = url.pathname;
    try {
      if (request.method === "GET" && requestPath === "/health") {
        const journal = deliveryJournal
          ? await Promise.all(
              [...allowedOrganizationSet].map((tenant) =>
                deliveryJournal.stats(tenant)
              )
            )
          : [];
        sendJson(response, 200, {
          journal,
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
        const deliveryId =
          String(request.headers["x-github-delivery"] || "") ||
          `content-${crypto.createHash("sha256").update(body).digest("hex")}`;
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
        if (!["issue_comment", "pull_request"].includes(eventName)) {
          metrics.ignored += 1;
          sendJson(response, 202, { status: "event_ignored" });
          return;
        }
        const tenant = String(
          payload.repository?.owner?.login || "shared"
        );
        if (!allowedOrganizationSet.has(tenant)) {
          metrics.ignored += 1;
          sendJson(response, 202, { status: "organization_ignored" });
          return;
        }
        if (deliveryJournal) {
          const accepted = await deliveryJournal.accept({
            deliveryId,
            eventName,
            payload,
            tenant
          });
          if (!accepted.accepted) {
            metrics.duplicates += 1;
            sendJson(response, 202, { status: "duplicate_ignored" });
            return;
          }
        } else if (deliveries.has(deliveryId)) {
          metrics.duplicates += 1;
          sendJson(response, 202, { status: "duplicate_ignored" });
          return;
        } else {
          deliveries.set(deliveryId, Date.now());
          for (const [id, timestamp] of deliveries) {
            if (Date.now() - timestamp > 3_600_000) {
              deliveries.delete(id);
            }
          }
        }
        try {
          const result = await processDelivery({
            deliveryId,
            eventName,
            payload
          });
          if (deliveryJournal) {
            await deliveryJournal.complete(tenant, deliveryId, {
              status: result.status
            });
          }
          if (result.status === "ignored") {
            metrics.ignored += 1;
          } else {
            metrics.accepted += 1;
          }
          sendJson(response, 202, result);
        } catch (error) {
          metrics.processingFailures += 1;
          let queued = false;
          if (deliveryJournal) {
            const failure = await deliveryJournal.fail(
              tenant,
              deliveryId,
              error
            );
            queued = !failure.deadLettered;
            if (failure.deadLettered) {
              metrics.deadLettered += 1;
            }
          } else {
            deliveries.delete(deliveryId);
          }
          console.error(
            JSON.stringify({
              deliveryId,
              error: error.message,
              repository: payload.repository?.full_name
            })
          );
          sendJson(response, queued ? 202 : 500, {
            error: queued
              ? undefined
              : "webhook_processing_failed",
            status: queued ? "queued_for_retry" : undefined
          });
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
  server.on("close", () => {
    if (replayTimer) {
      clearInterval(replayTimer);
    }
    if (pruneTimer) {
      clearInterval(pruneTimer);
    }
  });
  return server;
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
  let deliveryJournal = null;
  if (process.env.HAWK_STATE_DIRECTORY) {
    let journalKey = process.env.HAWK_JOURNAL_KEY;
    if (process.env.HAWK_JOURNAL_KEY_PATH) {
      try {
        journalKey = (
          await fs.readFile(process.env.HAWK_JOURNAL_KEY_PATH, "utf8")
        ).trim();
      } catch (error) {
        if (error.code !== "ENOENT" || !journalKey) {
          throw error;
        }
      }
    }
    deliveryJournal = new EncryptedDeliveryJournal({
      completedRetentionMs:
        Number(process.env.HAWK_COMPLETED_RETENTION_DAYS || 30) *
        24 *
        60 *
        60_000,
      deadLetterRetentionMs:
        Number(process.env.HAWK_DEAD_LETTER_RETENTION_DAYS || 90) *
        24 *
        60 *
        60_000,
      directory: process.env.HAWK_STATE_DIRECTORY,
      key: journalKey
    });
    await deliveryJournal.initialize();
    for (const tenant of allowedOrganizations) {
      await deliveryJournal.prune(tenant);
    }
  }
  const server = createWebhookServer({
    allowedOrganizations,
    appId,
    deliveryJournal,
    globalKillSwitch:
      String(process.env.HAWK_GLOBAL_KILL_SWITCH || "").toLowerCase() ===
      "true",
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
