import crypto from "node:crypto";
import fs from "node:fs/promises";
import { pathToFileURL } from "node:url";
import {
  buildDependencyExplanation,
  createFreezeRecord,
  createSnoozeRecord,
  encodeFreezeMarker,
  encodeSnoozeMarker,
  fetchNpmPackageReputation,
  npmPackagesFromSbom,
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
import { loadProjectMemory } from "./project-memory.mjs";
import {
  buildReviewerCheck,
  renderReviewerComment,
  reviewerCommentMarker,
  reviewPullRequest
} from "./pr-reviewer.mjs";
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
  TokenBucket,
  withRetry
} from "./reliability.mjs";
import { isDependencyPull } from "./pull-operations.mjs";
import { analyzeLanguageReachability } from "./language-reachability.mjs";

const apiVersion = "2022-11-28";
const defaultOrganization = "Cybrense-IT-Services";
const defaultMaintainerRepository = "MrBoodj011/HawkOps";
const contractNamePattern = /^[A-Za-z0-9_.:@/-]{1,214}$/;
const hawkBotLogin = "hawkops-maintainer[bot]";
const trustedAssociations = new Set(["OWNER", "MEMBER", "COLLABORATOR"]);
const trustedDashboardProfiles = [
  {
    labels: new Set(["dependencies", "hawk"]),
    title: "HawkOps Dependency Dashboard"
  },
  {
    labels: new Set(["dependencies", "cybrense-maintainer"]),
    title: "Cybrense Maintainer Dashboard"
  }
];
const pullRequestActions = new Set([
  "labeled",
  "opened",
  "ready_for_review",
  "reopened",
  "synchronize",
  "unlabeled",
  "closed"
]);

export function changedContractNames(pull = {}) {
  const names = new Set(changedPackageNames(pull));
  const body = String(pull.body || "");
  for (const match of body.matchAll(
    /^HawkOps-Changed-Contracts:\s*(.+)$/gim
  )) {
    for (const value of match[1].split(",")) {
      const normalized = value.trim().toLowerCase();
      if (contractNamePattern.test(normalized)) {
        names.add(normalized);
      }
    }
  }
  for (const label of pull.labels || []) {
    const name = String(
      typeof label === "string" ? label : label?.name || ""
    );
    if (!name.toLowerCase().startsWith("hawk-contract:")) {
      continue;
    }
    const normalized = name.slice("hawk-contract:".length).trim().toLowerCase();
    if (contractNamePattern.test(normalized)) {
      names.add(normalized);
    }
  }
  return [...names].slice(0, 25);
}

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

export async function resolveInstallationId({
  appId,
  fetchImplementation = fetch,
  payload,
  privateKey
}) {
  const payloadInstallationId = Number(payload?.installation?.id);
  if (Number.isInteger(payloadInstallationId)) {
    return payloadInstallationId;
  }
  const repository = payload?.repository?.full_name;
  if (!repository) {
    throw new Error(
      "The GitHub event does not include a repository or installation."
    );
  }
  const appClient = new GitHubClient(
    createAppJwt(appId, privateKey),
    fetchImplementation
  );
  const installation = await appClient.request(
    `/repos/${encodeRepository(repository)}/installation`
  );
  if (!Number.isInteger(installation?.id)) {
    throw new Error(
      `HawkOps is not installed on ${repository} or GitHub did not return an installation identifier.`
    );
  }
  return installation.id;
}

export function parseGitHubCommand(body = "") {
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
  const actor = payload.comment?.user?.login;
  return (
    payload.action === "created" &&
    Boolean(parseGitHubCommand(payload.comment?.body)) &&
    allowedOrganizations.has(owner) &&
    payload.repository?.full_name?.startsWith(`${owner}/`) &&
    !payload.issue?.pull_request &&
    payload.issue?.state === "open" &&
    hasTrustedDashboardProfile(payload.issue, labels) &&
    (trustedAssociations.has(payload.comment?.author_association) ||
      actor === hawkBotLogin) &&
    Boolean(actor) &&
    Number.isInteger(payload.installation?.id)
  );
}

export function isTrustedApplyEvent(
  payload,
  organization = defaultOrganization
) {
  return (
    parseGitHubCommand(payload.comment?.body)?.name === "apply" &&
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
            const error = new Error("HawkOps GitHub API rate guard is active.");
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
                "User-Agent": "cybrense-hawk-github-events",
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
    permissions: {
      actions: "write",
      issues: "write",
      metadata: "read"
    },
    repositories: [maintainerRepository.split("/")[1]]
  });
  return new GitHubClient(token.token, fetchImplementation);
}

async function dispatchPostMergeGuardian(
  client,
  maintainerRepository,
  payload
) {
  const repository = payload.repository.full_name;
  await client.request(
    `/repos/${encodeRepository(
      maintainerRepository
    )}/actions/workflows/post-merge-guardian.yml/dispatches`,
    {
      body: JSON.stringify({
        inputs: {
          pull_number: String(payload.pull_request.number),
          repository,
          repository_name: repository.split("/")[1],
          repository_owner: payload.repository.owner.login
        },
        ref: "main"
      }),
      method: "POST"
    }
  );
}

async function dispatchCrossRepositoryCoordinator(
  client,
  maintainerRepository,
  payload,
  contracts = changedContractNames(payload.pull_request)
) {
  if (!contracts.length) {
    return false;
  }
  const repository = payload.repository.full_name;
  await client.request(
    `/repos/${encodeRepository(
      maintainerRepository
    )}/actions/workflows/cross-repo.yml/dispatches`,
    {
      body: JSON.stringify({
        inputs: {
          changed_packages: contracts.join(","),
          organization: payload.repository.owner.login,
          source_pull_number: String(payload.pull_request.number),
          source_repository: repository
        },
        ref: "main"
      }),
      method: "POST"
    }
  );
  return true;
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
  body,
  marker = prCommentMarker
) {
  const comments = await client.paginate(
    `/repos/${encodeRepository(repository)}/issues/${encodeURIComponent(pullNumber)}/comments`
  );
  const existing = comments.find(
    (comment) =>
      comment.user?.login === "hawkops-maintainer[bot]" &&
      String(comment.body || "").includes(marker)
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
      pull.user?.login === "hawkops-maintainer[bot]" ||
      pull.head?.ref?.startsWith("renovate/")
  );
  return [
    "## HawkOps repository status",
    "",
    `- Repository: [${repository}](${metadata.html_url})`,
    `- Default branch: \`${metadata.default_branch}\``,
    `- Open dependency update PRs: **${updatePulls.length}**`,
    `- Active package snoozes: **${resolveActiveSnoozes(
      comments.filter(
        (comment) => comment.user?.login === "hawkops-maintainer[bot]"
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
      ? `## HawkOps snoozed \`${command.packageName}\``
      : `## HawkOps resumed \`${command.packageName}\``,
    "",
    active
      ? `Updates for this package are paused until **${record.until.slice(0, 10)} UTC**.`
      : "The package is no longer snoozed and will be eligible on the next HawkOps run.",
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
    Boolean(payload.pull_request?.head?.sha) &&
    payload.pull_request?.draft !== true
  );
}

export async function processPullRequestEvent({
  allowedOrganizations = [defaultOrganization],
  appId,
  deliveryId,
  fetchImplementation = fetch,
  maintainerRepository = defaultMaintainerRepository,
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
  if (payload.action === "closed") {
    if (!pull.merged_at) {
      return { status: "ignored" };
    }
    const dependencyPull = isDependencyPull(pull);
    const contracts = changedContractNames(pull);
    if (!dependencyPull && !contracts.length) {
      return { status: "ignored" };
    }
    const maintainerClient = await createMaintainerClient({
      appClient,
      fetchImplementation,
      maintainerRepository
    });
    if (dependencyPull) {
      await dispatchPostMergeGuardian(
        maintainerClient,
        maintainerRepository,
        payload
      );
    }
    const rolloutDispatched = await dispatchCrossRepositoryCoordinator(
      maintainerClient,
      maintainerRepository,
      payload,
      contracts
    );
    return {
      guardianDispatched: dependencyPull,
      pullNumber: pull.number,
      status: "post-merge-automation-dispatched",
      targetRepository: repository,
      rolloutDispatched
    };
  }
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
    securityEvidence,
    projectMemory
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
    ),
    loadProjectMemory({
      client,
      defaultBranch: baseRef,
      repository
    })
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
  const inferredReachabilityEvidence = analyzeLanguageReachability({
    files: files
      .filter((file) => file.status !== "removed" && file.patch)
      .map((file) => ({
        content: file.patch,
        path: file.filename
      })),
    packages: [...changedPackages],
    vulnerableSymbols: securityEvidence.vulnerableSymbols || {}
  });
  const reachabilityEvidence = mergeReachabilityEvidence(
    mergeReachabilityEvidence(
      baseReachabilityEvidence,
      headReachabilityEvidence
    ),
    inferredReachabilityEvidence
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
    projectMemory,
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
    actor: "hawkops-maintainer[bot]",
    decision: analysis.verdict,
    deliveryId,
    evidence: {
      files: files.map((file) => file.filename),
      pullHead: pull.head.sha,
      projectMemoryConfidence: projectMemory.confidence,
      projectMemoryHistory: projectMemory.mergedPullsAnalyzed,
      riskScore: analysis.riskScore
    },
    privateKey,
    target: `${repository}#${pull.number}`
  });
  const review = reviewPullRequest({ files, pull });
  const reviewerSignedMarker = auditMarker({
    action: "pr-review",
    actor: "hawkops-maintainer[bot]",
    decision: review.verdict,
    deliveryId,
    evidence: {
      files: files.map((file) => file.filename),
      findings: review.findings.map((finding) => ({
        line: finding.line,
        path: finding.path,
        ruleId: finding.ruleId,
        severity: finding.severity
      })),
      pullHead: pull.head.sha,
      riskScore: review.riskScore
    },
    privateKey,
    target: `${repository}#${pull.number}`
  });
  const check = buildCheckRun(analysis);
  const reviewerCheck = buildReviewerCheck(review, files);
  const detailsUrl = `${
    pull.html_url ||
    `https://github.com/${repository}/pull/${pull.number}`
  }#issuecomment-new`;
  await Promise.all([
    client.request(`/repos/${encoded}/check-runs`, {
      body: JSON.stringify({
        ...check,
        details_url: detailsUrl,
        external_id: `hawk:${deliveryId || pull.head.sha}`,
        head_sha: pull.head.sha
      }),
      method: "POST"
    }),
    client.request(`/repos/${encoded}/check-runs`, {
      body: JSON.stringify({
        ...reviewerCheck,
        details_url: detailsUrl,
        external_id: `hawk-review:${deliveryId || pull.head.sha}`,
        head_sha: pull.head.sha
      }),
      method: "POST"
    })
  ]);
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
  let reviewerCommentStatus = "posted";
  try {
    await upsertPullRequestComment(
      client,
      repository,
      pull.number,
      renderReviewerComment({
        auditMarker: reviewerSignedMarker,
        pull,
        review
      }),
      reviewerCommentMarker
    );
  } catch (error) {
    if (![403, 404, 422].includes(error.status)) {
      throw error;
    }
    reviewerCommentStatus = "unavailable";
  }
  return {
    commentStatus,
    pullNumber: pull.number,
    reviewRiskScore: review.riskScore,
    reviewerCommentStatus,
    reviewVerdict: review.verdict,
    riskScore: analysis.riskScore,
    status: "pull-request-assessed",
    targetRepository: repository,
    verdict: analysis.verdict
  };
}

async function doctorMessage(client, repository, installationPermissions) {
  const encoded = encodeRepository(repository);
  const metadata = await client.request(`/repos/${encoded}`);
  const [tree, protection, sbom, languages] = await Promise.all([
    safeRequest(
      client,
      `/repos/${encoded}/git/trees/${encodeURIComponent(metadata.default_branch)}?recursive=1`,
      { tree: [] }
    ),
    safeRequest(
      client,
      `/repos/${encoded}/branches/${encodeURIComponent(metadata.default_branch)}/protection`,
      null
    ),
    repositorySbom(client, repository),
    safeRequest(client, `/repos/${encoded}/languages`, {})
  ]);
  const files = (tree.tree || [])
    .filter((entry) => entry.type === "blob")
    .map((entry) => entry.path);
  const dependencyAssessments = (
    await Promise.allSettled(
      npmPackagesFromSbom(sbom, 5).map(async (packageName) => ({
        ...(await fetchNpmPackageReputation(packageName, client.fetch)),
        packageName
      }))
    )
  )
    .filter((result) => result.status === "fulfilled")
    .map((result) => result.value);
  const workflows = [];
  if (files.includes(".github/workflows/hawk-canary.yml")) {
    workflows.push({ name: "HawkOps dependency canary" });
  }
  if (
    files.some((file) =>
      /^\.github\/workflows\/(?:codeql|code-scanning)\.ya?ml$/i.test(file)
    )
  ) {
    workflows.push({ name: "CodeQL" });
  }
  if (
    files.some((file) =>
      /^\.github\/workflows\/(?:oss-security|semgrep|trivy)\.ya?ml$/i.test(file)
    )
  ) {
    workflows.push({ name: "Open-source security" });
  }
  const dependabotStatus =
    metadata.security_and_analysis?.dependabot_security_updates?.status;
  const secretScanningStatus =
    metadata.security_and_analysis?.secret_scanning?.status;
  return buildDoctorReport({
    branchProtection: protection,
    dependencyAssessments,
    files,
    languages,
    metadata,
    permissions: installationPermissions || client.grantedPermissions || {},
    repository,
    security: {
      dependabot:
        dependabotStatus === "enabled"
          ? true
          : dependabotStatus === "disabled"
            ? false
            : undefined,
      secretScanning:
        secretScanningStatus === "enabled"
          ? true
          : secretScanningStatus === "disabled"
            ? false
            : undefined
    },
    automationActive: true,
    treeTruncated: tree.truncated === true,
    treeEntries: tree.tree || [],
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
      ? "Repository maintenance frozen by an authorized HawkOps operator"
      : "Repository maintenance resumed by an authorized HawkOps operator"
  });
  return [
    active ? "## HawkOps repository frozen" : "## HawkOps repository resumed",
    "",
    active
      ? "HawkOps will block new dependency update branches for this repository on the next policy build."
      : "HawkOps will allow dependency maintenance again on the next policy build.",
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
      (pull.user?.login === "hawkops-maintainer[bot]" ||
        pull.user?.login === "renovate[bot]" ||
        pull.head?.ref?.startsWith("renovate/"))
  );
}

export async function processGitHubCommand({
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

  const command = parseGitHubCommand(payload.comment.body);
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
  const permission =
    payload.comment.user.login === hawkBotLogin
      ? { permission: "admin" }
      : await targetClient.request(
          `/repos/${encodeRepository(targetRepository)}/collaborators/${encodeURIComponent(payload.comment.user.login)}/permission`
        );

  if (!canManage(permission)) {
    await addIssueComment(
      targetClient,
      targetRepository,
      payload.issue.number,
      `HawkOps refused this command. \`/hawk ${command.name}\` requires write, maintain, or admin access to this repository.`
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
        "## HawkOps global kill switch is active",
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
        "HawkOps did not find a merged trusted dependency pull request to roll back."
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
    `## HawkOps ${commandLabel} requested`,
    "",
    `HawkOps accepted \`/hawk ${command.name}\` for \`${targetRepository}\`.`,
    "",
    `[Follow HawkOps workflows](https://github.com/${maintainerRepository}/actions).`,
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

export function processGitHubApply(options) {
  return processGitHubCommand(options);
}

export async function processGitHubActionsEvent({
  allowedOrganizations,
  appId,
  eventName,
  fetchImplementation = fetch,
  globalKillSwitch,
  installationId,
  maintainerRepository = defaultMaintainerRepository,
  payload,
  privateKey
}) {
  const suppliedInstallationId =
    installationId === undefined || installationId === null
      ? ""
      : String(installationId).trim();
  if (
    suppliedInstallationId &&
    !Number.isInteger(Number(suppliedInstallationId))
  ) {
    throw new Error("HAWK_INSTALLATION_ID must be a valid GitHub App installation.");
  }
  const normalizedInstallationId = suppliedInstallationId
    ? Number(suppliedInstallationId)
    : await resolveInstallationId({
        appId,
        fetchImplementation,
        payload,
        privateKey
      });
  const eventPayload = {
    ...payload,
    installation: payload.installation || { id: normalizedInstallationId }
  };
  const normalizedOrganizations = normalizeOrganizations(
    allowedOrganizations ||
      process.env.HAWK_ALLOWED_ORGANIZATIONS ||
      defaultOrganization
  );
  const deliveryId = [
    "actions",
    process.env.GITHUB_RUN_ID || "local",
    payload.comment?.id || payload.pull_request?.number || "event"
  ].join(":");
  if (eventName === "issue_comment") {
    return processGitHubCommand({
      allowedOrganizations: normalizedOrganizations,
      appId,
      deliveryId,
      fetchImplementation,
      globalKillSwitch:
        globalKillSwitch ??
        String(process.env.HAWK_KILL_SWITCH || "").toLowerCase() === "true",
      maintainerRepository,
      payload: eventPayload,
      privateKey
    });
  }
  if (["pull_request", "pull_request_target"].includes(eventName)) {
    return processPullRequestEvent({
      allowedOrganizations: normalizedOrganizations,
      appId,
      deliveryId,
      fetchImplementation,
      maintainerRepository,
      payload: eventPayload,
      privateKey
    });
  }
  return { status: "ignored" };
}

export async function main() {
  const appId = process.env.HAWK_APP_ID;
  const privateKey = process.env.HAWK_PRIVATE_KEY_PATH
    ? await fs.readFile(process.env.HAWK_PRIVATE_KEY_PATH, "utf8")
    : (process.env.HAWK_PRIVATE_KEY || "").replaceAll("\\n", "\n");
  if (!appId || !privateKey) {
    throw new Error(
      "HAWK_APP_ID and HAWK_PRIVATE_KEY are required."
    );
  }
  if (!process.env.GITHUB_EVENT_PATH || !process.env.GITHUB_EVENT_NAME) {
    throw new Error(
      "GITHUB_EVENT_PATH and GITHUB_EVENT_NAME are required."
    );
  }
  const payload = JSON.parse(
    await fs.readFile(process.env.GITHUB_EVENT_PATH, "utf8")
  );
  const result = await processGitHubActionsEvent({
    appId,
    eventName: process.env.GITHUB_EVENT_NAME,
    installationId: process.env.HAWK_INSTALLATION_ID,
    maintainerRepository:
      process.env.HAWK_MAINTAINER_REPOSITORY || defaultMaintainerRepository,
    payload,
    privateKey
  });
  console.log(`HawkOps GitHub event result: ${result.status}`);
  return result;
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
