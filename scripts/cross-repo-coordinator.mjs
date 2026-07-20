import crypto from "node:crypto";
import { pathToFileURL } from "node:url";

import { collectOrganizationImpact } from "./impact-report.mjs";

const apiVersion = "2022-11-28";
const campaignLabel = {
  color: "1f6feb",
  description: "Cross-repository rollout coordinated by HawkOps",
  name: "hawk-rollout"
};
const dependencyBots = new Set([
  "hawkops-maintainer[bot]",
  "dependabot[bot]",
  "renovate[bot]",
  "renovate-bot"
]);
const markerPrefix = "<!-- hawk-rollout:";
const markerSuffix = " -->";
const repositoryPattern = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const failedCheckConclusions = new Set([
  "action_required",
  "cancelled",
  "failure",
  "startup_failure",
  "stale",
  "timed_out"
]);

function uniqueStrings(values = []) {
  return [
    ...new Set(
      values
        .map(String)
        .map((value) => value.trim())
        .filter(Boolean)
    )
  ];
}

function lowerSet(values = []) {
  return new Set(uniqueStrings(values).map((value) => value.toLowerCase()));
}

function intersects(left, right) {
  return [...left].some((value) => right.has(value));
}

function normalizeRepository(repository) {
  if (!repositoryPattern.test(String(repository.name || ""))) {
    throw new Error("Cross-repository inventory contains an invalid repository.");
  }
  return {
    consumes: uniqueStrings([
      ...(repository.consumes || []),
      ...(repository.dependencies || [])
    ]),
    dependsOnRepositories: uniqueStrings(
      repository.dependsOnRepositories || []
    ).filter((value) => repositoryPattern.test(value)),
    name: repository.name,
    provides: uniqueStrings([
      ...(repository.provides || []),
      ...(repository.dependents || [])
    ])
  };
}

function rolloutId({
  changedPackages,
  organization,
  sourcePullNumber,
  sourceRepository
}) {
  return crypto
    .createHash("sha256")
    .update(
      JSON.stringify({
        changedPackages: [...changedPackages].sort(),
        organization,
        sourcePullNumber: sourcePullNumber || null,
        sourceRepository: sourceRepository || null
      })
    )
    .digest("hex")
    .slice(0, 16);
}

export function buildCrossRepositoryRollout({
  changedPackages = [],
  organization,
  repositories = [],
  sourcePullNumber = null,
  sourceRepository = null
}) {
  const packages = uniqueStrings(changedPackages);
  if (!packages.length) {
    throw new Error("At least one changed package or API contract is required.");
  }
  if (
    sourceRepository &&
    (!repositoryPattern.test(sourceRepository) ||
      !sourceRepository.startsWith(`${organization}/`))
  ) {
    throw new Error("The source repository must belong to the target organization.");
  }
  const nodes = repositories.map(normalizeRepository);
  const byName = new Map(nodes.map((node) => [node.name, node]));
  if (sourceRepository && !byName.has(sourceRepository)) {
    throw new Error(
      "The source repository is missing from the organization impact inventory."
    );
  }
  const changed = lowerSet(packages);
  const selected = new Set();

  for (const node of nodes) {
    if (
      node.name === sourceRepository ||
      intersects(lowerSet(node.provides), changed) ||
      intersects(lowerSet(node.consumes), changed)
    ) {
      selected.add(node.name);
    }
  }

  let expanded = true;
  while (expanded) {
    expanded = false;
    for (const consumer of nodes) {
      if (selected.has(consumer.name)) {
        continue;
      }
      const consumes = lowerSet(consumer.consumes);
      const dependsOnSelected = consumer.dependsOnRepositories.some((name) =>
        selected.has(name)
      );
      const consumesSelectedContract = [...selected].some((name) => {
        const provider = byName.get(name);
        return provider && intersects(lowerSet(provider.provides), consumes);
      });
      if (dependsOnSelected || consumesSelectedContract) {
        selected.add(consumer.name);
        expanded = true;
      }
    }
  }

  const edges = new Map(
    [...selected].map((name) => [name, new Set()])
  );
  const incoming = new Map(
    [...selected].map((name) => [name, new Set()])
  );
  const addEdge = (provider, consumer) => {
    if (
      provider !== consumer &&
      selected.has(provider) &&
      selected.has(consumer)
    ) {
      edges.get(provider).add(consumer);
      incoming.get(consumer).add(provider);
    }
  };

  for (const consumerName of selected) {
    const consumer = byName.get(consumerName);
    for (const providerName of consumer.dependsOnRepositories) {
      addEdge(providerName, consumerName);
    }
    for (const providerName of selected) {
      const provider = byName.get(providerName);
      if (
        provider &&
        intersects(
          lowerSet(provider.provides),
          lowerSet(consumer.consumes)
        )
      ) {
        addEdge(providerName, consumerName);
      }
    }
    if (
      sourceRepository &&
      consumerName !== sourceRepository &&
      intersects(lowerSet(consumer.consumes), changed)
    ) {
      addEdge(sourceRepository, consumerName);
    }
  }

  const remainingIncoming = new Map(
    [...incoming].map(([name, values]) => [name, new Set(values)])
  );
  const stages = [];
  const emitted = new Set();
  while (emitted.size < selected.size) {
    const ready = [...selected]
      .filter(
        (name) =>
          !emitted.has(name) && remainingIncoming.get(name).size === 0
      )
      .sort();
    if (!ready.length) {
      break;
    }
    const index = stages.length;
    stages.push({
      index,
      repositories: ready.map((name) => ({
        predecessorRepositories: [...incoming.get(name)].sort(),
        repository: name,
        status:
          name === sourceRepository && Number.isInteger(sourcePullNumber)
            ? "source"
            : "pending",
        ...(name === sourceRepository && Number.isInteger(sourcePullNumber)
          ? { pullNumber: sourcePullNumber }
          : {})
      }))
    });
    for (const name of ready) {
      emitted.add(name);
      for (const consumer of edges.get(name)) {
        remainingIncoming.get(consumer).delete(name);
      }
    }
  }

  const cycles = [...selected].filter((name) => !emitted.has(name)).sort();
  return {
    blocked: cycles.length > 0,
    changedPackages: packages,
    cycles,
    id: rolloutId({
      changedPackages: packages,
      organization,
      sourcePullNumber,
      sourceRepository
    }),
    organization,
    sourcePullNumber,
    sourceRepository,
    stages: cycles.length ? [] : stages
  };
}

export function encodeRolloutMarker(campaign) {
  return `${markerPrefix}${Buffer.from(JSON.stringify(campaign)).toString(
    "base64url"
  )}${markerSuffix}`;
}

export function decodeRolloutMarker(body = "") {
  const start = String(body).indexOf(markerPrefix);
  if (start < 0) {
    return null;
  }
  const encodedStart = start + markerPrefix.length;
  const end = String(body).indexOf(markerSuffix, encodedStart);
  if (end < 0) {
    return null;
  }
  try {
    const value = JSON.parse(
      Buffer.from(
        String(body).slice(encodedStart, end),
        "base64url"
      ).toString("utf8")
    );
    return value?.version === 1 ? value : null;
  } catch {
    return null;
  }
}

function markdownLink(label, url) {
  return url ? `[${label}](${url})` : label;
}

export function renderRolloutCampaign(campaign) {
  const completed = campaign.stages
    .flatMap((stage) => stage.repositories)
    .filter((entry) => entry.status === "merged").length;
  const total = campaign.stages.flatMap((stage) => stage.repositories).length;
  return [
    `# HawkOps cross-repository rollout \`${campaign.id}\``,
    "",
    `- Organization: \`${campaign.organization}\``,
    `- Changed contracts: ${campaign.changedPackages
      .map((value) => `\`${value}\``)
      .join(", ")}`,
    `- State: **${campaign.status}**`,
    `- Progress: **${completed}/${total} repositories merged**`,
    campaign.sourceRepository
      ? `- Source: \`${campaign.sourceRepository}\`${campaign.sourcePullNumber ? ` #${campaign.sourcePullNumber}` : ""}`
      : null,
    "",
    ...campaign.stages.flatMap((stage) => [
      `## Stage ${stage.index + 1}`,
      "",
      "| Repository | Pull request | State | Depends on |",
      "| --- | --- | --- | --- |",
      ...stage.repositories.map((entry) => {
        const pull = entry.pullNumber
          ? markdownLink(
              `#${entry.pullNumber}`,
              entry.pullUrl ||
                `https://github.com/${entry.repository}/pull/${entry.pullNumber}`
            )
          : "-";
        return `| \`${entry.repository}\` | ${pull} | ${entry.status} | ${
          entry.predecessorRepositories.length
            ? entry.predecessorRepositories.map((value) => `\`${value}\``).join(", ")
            : "-"
        } |`;
      }),
      ""
    ]),
    campaign.blockedReason
      ? `> Rollout blocked: ${campaign.blockedReason}`
      : null,
    "",
    "_Hawk dispatches only the first incomplete stage. Downstream repositories remain blocked until every predecessor PR is merged and green._",
    "",
    encodeRolloutMarker(campaign)
  ]
    .filter((line) => line !== null)
    .join("\n");
}

class GitHubClient {
  constructor(token, fetchImplementation = fetch) {
    this.fetch = fetchImplementation;
    this.token = token;
  }

  async request(endpoint, options = {}) {
    const response = await this.fetch(`https://api.github.com${endpoint}`, {
      ...options,
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${this.token}`,
        "Content-Type": "application/json",
        "User-Agent": "cybrense-hawk-cross-repo",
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
    return text ? JSON.parse(text) : null;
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

function encodeRepository(repository) {
  return repository.split("/").map(encodeURIComponent).join("/");
}

function pullMatchesCampaign(pull, campaign, entry) {
  const trusted =
    dependencyBots.has(String(pull.user?.login || "").toLowerCase()) ||
    String(pull.head?.ref || "").startsWith("renovate/");
  const text = `${pull.title || ""}\n${pull.body || ""}\n${pull.head?.ref || ""}`.toLowerCase();
  const threshold = entry.dispatchedAt || campaign.createdAt;
  const createdAfterCampaign =
    !threshold ||
    !pull.created_at ||
    Date.parse(pull.created_at) >= Date.parse(threshold);
  return (
    trusted &&
    createdAfterCampaign &&
    campaign.changedPackages.some((packageName) =>
      text.includes(packageName.toLowerCase())
    )
  );
}

async function ensureLabel(client, repository) {
  const encoded = encodeRepository(repository);
  try {
    await client.request(
      `/repos/${encoded}/labels/${encodeURIComponent(campaignLabel.name)}`
    );
  } catch (error) {
    if (error.status !== 404) {
      throw error;
    }
    await client.request(`/repos/${encoded}/labels`, {
      body: JSON.stringify(campaignLabel),
      method: "POST"
    });
  }
}

async function pullForEntry(client, entry, campaign) {
  const encoded = encodeRepository(entry.repository);
  if (entry.pullNumber) {
    return client.request(`/repos/${encoded}/pulls/${entry.pullNumber}`);
  }
  const pulls = await client.paginate(
    `/repos/${encoded}/pulls?state=all&sort=updated&direction=desc`
  );
  return (
    pulls.find((pull) => pullMatchesCampaign(pull, campaign, entry)) || null
  );
}

async function pullStatus(client, repository, pull) {
  if (!pull) {
    return { status: "missing" };
  }
  if (pull.merged_at) {
    if (!pull.merge_commit_sha) {
      return {
        blockedReason: "The merged pull request has no merge commit SHA.",
        status: "waiting"
      };
    }
    const encoded = encodeRepository(repository);
    const sha = encodeURIComponent(pull.merge_commit_sha);
    const [checks, combinedStatus] = await Promise.all([
      client.request(
        `/repos/${encoded}/commits/${sha}/check-runs?per_page=100`
      ),
      client.request(`/repos/${encoded}/commits/${sha}/status`)
    ]);
    const checkRuns = checks.check_runs || [];
    const statuses = combinedStatus.statuses || [];
    const failures = [
      ...checkRuns
        .filter((check) => failedCheckConclusions.has(check.conclusion))
        .map((check) => check.name || "unnamed check"),
      ...statuses
        .filter((status) => ["error", "failure"].includes(status.state))
        .map((status) => status.context || "commit status")
    ];
    if (failures.length) {
      return {
        blockedReason: `Post-merge checks failed: ${failures.join(", ")}.`,
        status: "blocked"
      };
    }
    const pending =
      checkRuns.some((check) => check.status !== "completed") ||
      statuses.some((status) => status.state === "pending");
    if (pending || checkRuns.length + statuses.length === 0) {
      return {
        blockedReason: pending
          ? "Post-merge checks are still running."
          : "No post-merge check or commit-status evidence is available.",
        status: "waiting"
      };
    }
    return { status: "merged" };
  }
  return pull.state === "open"
    ? { status: "open" }
    : {
        blockedReason: "The rollout pull request was closed without merge.",
        status: "blocked"
      };
}

async function linkPull(client, entry, campaign, campaignIssue) {
  if (!entry.pullNumber || entry.linked) {
    return;
  }
  const encoded = encodeRepository(entry.repository);
  await ensureLabel(client, entry.repository);
  await client.request(
    `/repos/${encoded}/issues/${entry.pullNumber}/labels`,
    {
      body: JSON.stringify({ labels: [campaignLabel.name] }),
      method: "POST"
    }
  );
  const predecessors = campaign.stages
    .flatMap((stage) => stage.repositories)
    .filter((candidate) =>
      entry.predecessorRepositories.includes(candidate.repository)
    )
    .filter((candidate) => candidate.pullNumber);
  await client.request(
    `/repos/${encoded}/issues/${entry.pullNumber}/comments`,
    {
      body: JSON.stringify({
        body: [
          `## HawkOps rollout \`${campaign.id}\``,
          "",
          `Campaign: ${campaignIssue.html_url}`,
          predecessors.length
            ? `Predecessor PRs: ${predecessors
                .map(
                  (candidate) =>
                    `[${candidate.repository}#${candidate.pullNumber}](${candidate.pullUrl})`
                )
                .join(", ")}`
            : "This is the first rollout stage.",
          "",
          "HawkOps will not advance dependent repositories until this PR is merged with required checks and review."
        ].join("\n")
      }),
      method: "POST"
    }
  );
  entry.linked = true;
}

async function dispatchRepositoryUpdate(
  client,
  campaign,
  entry,
  maintainerRepository,
  ref
) {
  await client.request(
    `/repos/${encodeRepository(
      maintainerRepository
    )}/actions/workflows/renovate.yml/dispatches`,
    {
      body: JSON.stringify({
        inputs: {
          log_level: "info",
          mode: "apply",
          organization: campaign.organization,
          remediation_package: campaign.changedPackages[0],
          repositories: entry.repository
        },
        ref
      }),
      method: "POST"
    }
  );
  entry.dispatchedAt = new Date().toISOString();
  entry.status = "dispatched";
}

export async function reconcileRolloutCampaign({
  campaign,
  campaignIssue,
  client,
  controlClient = client,
  maintainerRepository,
  ref = "main"
}) {
  const allEntries = campaign.stages.flatMap((stage) => stage.repositories);
  for (const entry of allEntries) {
    const pull = await pullForEntry(client, entry, campaign);
    if (pull) {
      entry.pullNumber = pull.number;
      entry.pullUrl = pull.html_url;
      const readiness = await pullStatus(client, entry.repository, pull);
      entry.status = readiness.status;
      entry.blockedReason = readiness.blockedReason || null;
      await linkPull(client, entry, campaign, campaignIssue);
    } else if (entry.status !== "dispatched") {
      entry.status = "pending";
    }
  }

  const blocked = allEntries.find((entry) => entry.status === "blocked");
  if (blocked) {
    campaign.status = "blocked";
    campaign.blockedReason = `${blocked.repository}#${blocked.pullNumber}: ${
      blocked.blockedReason || "rollout evidence failed"
    }`;
  } else if (allEntries.every((entry) => entry.status === "merged")) {
    campaign.status = "completed";
    campaign.blockedReason = null;
  } else {
    campaign.status = "active";
    campaign.blockedReason = null;
    const activeStage = campaign.stages.find((stage, index) => {
      const previousComplete = campaign.stages
        .slice(0, index)
        .every((candidate) =>
          candidate.repositories.every((entry) => entry.status === "merged")
        );
      return (
        previousComplete &&
        stage.repositories.some((entry) => entry.status !== "merged")
      );
    });
    if (activeStage) {
      for (const entry of activeStage.repositories.filter(
        (candidate) => candidate.status === "pending"
      )) {
        await dispatchRepositoryUpdate(
          controlClient,
          campaign,
          entry,
          maintainerRepository,
          ref
        );
      }
    }
  }
  campaign.updatedAt = new Date().toISOString();
  await controlClient.request(
    `/repos/${encodeRepository(maintainerRepository)}/issues/${campaignIssue.number}`,
    {
      body: JSON.stringify({
        body: renderRolloutCampaign(campaign),
        state: campaign.status === "completed" ? "closed" : "open"
      }),
      method: "PATCH"
    }
  );
  return campaign;
}

async function ensureCampaignLabel(client, maintainerRepository) {
  await ensureLabel(client, maintainerRepository);
}

async function createCampaignIssue(client, maintainerRepository, campaign) {
  await ensureCampaignLabel(client, maintainerRepository);
  return client.request(
    `/repos/${encodeRepository(maintainerRepository)}/issues`,
    {
      body: JSON.stringify({
        body: renderRolloutCampaign(campaign),
        labels: [campaignLabel.name],
        title: `HawkOps rollout: ${campaign.changedPackages.join(", ")}`
      }),
      method: "POST"
    }
  );
}

export async function runCoordinator({
  changedPackages = [],
  controlToken,
  fetchImplementation = fetch,
  maintainerRepository = "MrBoodj011/HawkOps",
  organization,
  ref = "main",
  sourcePullNumber = null,
  sourceRepository = null,
  token
}) {
  const client = new GitHubClient(token, fetchImplementation);
  const controlClient = new GitHubClient(
    controlToken || token,
    fetchImplementation
  );
  const encodedMaintainer = encodeRepository(maintainerRepository);
  const existingIssues = await controlClient.paginate(
    `/repos/${encodedMaintainer}/issues?state=open&labels=${campaignLabel.name}`
  );
  const campaignIssues = existingIssues.filter((issue) => !issue.pull_request);

  if (changedPackages.length) {
    const impact = await collectOrganizationImpact({
      changedPackages,
      fetchImplementation,
      organization,
      token
    });
    const plan = buildCrossRepositoryRollout({
      changedPackages,
      organization,
      repositories: impact.inventory,
      sourcePullNumber,
      sourceRepository
    });
    if (plan.blocked) {
      throw new Error(
        `Cross-repository rollout contains a dependency cycle: ${plan.cycles.join(", ")}.`
      );
    }
    const duplicate = campaignIssues.find(
      (issue) => decodeRolloutMarker(issue.body)?.id === plan.id
    );
    if (!duplicate) {
      const createdAt = new Date().toISOString();
      const campaign = {
        ...plan,
        blockedReason: null,
        createdAt,
        status: "active",
        updatedAt: createdAt,
        version: 1
      };
      const issue = await createCampaignIssue(
        controlClient,
        maintainerRepository,
        campaign
      );
      await reconcileRolloutCampaign({
        campaign,
        campaignIssue: issue,
        client,
        controlClient,
        maintainerRepository,
        ref
      });
      campaignIssues.push(issue);
    }
  }

  const results = [];
  for (const issue of campaignIssues) {
    const campaign = decodeRolloutMarker(issue.body);
    if (!campaign || campaign.status === "completed") {
      continue;
    }
    results.push(
      await reconcileRolloutCampaign({
        campaign,
        campaignIssue: issue,
        client,
        controlClient,
        maintainerRepository,
        ref
      })
    );
  }
  return results;
}

async function main() {
  const token = process.env.HAWK_APP_TOKEN;
  const organization = process.env.HAWK_ORGANIZATION;
  const changedPackages = uniqueStrings(
    String(process.env.HAWK_CHANGED_PACKAGES || "").split(",")
  );
  const sourcePullNumber = Number(process.env.HAWK_SOURCE_PULL_NUMBER);
  if (!token || !organization) {
    throw new Error("HAWK_APP_TOKEN and HAWK_ORGANIZATION are required.");
  }
  const results = await runCoordinator({
    changedPackages,
    controlToken: process.env.HAWK_CONTROL_TOKEN,
    maintainerRepository:
      process.env.HAWK_MAINTAINER_REPOSITORY ||
      "MrBoodj011/HawkOps",
    organization,
    ref: process.env.HAWK_MAINTAINER_REF || "main",
    sourcePullNumber:
      Number.isInteger(sourcePullNumber) && sourcePullNumber > 0
        ? sourcePullNumber
        : null,
    sourceRepository: process.env.HAWK_SOURCE_REPOSITORY || null,
    token
  });
  console.log(
    JSON.stringify(
      results.map((campaign) => ({
        id: campaign.id,
        status: campaign.status
      })),
      null,
      2
    )
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}
