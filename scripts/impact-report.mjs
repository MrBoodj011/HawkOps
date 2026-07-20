import fs from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { buildCrossRepositoryImpactGraph } from "./advanced-intelligence.mjs";

async function githubJson(
  endpoint,
  {
    fetchImplementation,
    token
  }
) {
  const response = await fetchImplementation(
    `https://api.github.com${endpoint}`,
    {
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${token}`,
        "User-Agent": "cybrense-hawk-impact",
        "X-GitHub-Api-Version": "2022-11-28"
      }
    }
  );
  if (!response.ok) {
    const error = new Error(`GitHub impact request failed (${response.status}).`);
    error.status = response.status;
    throw error;
  }
  return response.json();
}

async function paginate(endpoint, options) {
  const values = [];
  for (let page = 1; ; page += 1) {
    const separator = endpoint.includes("?") ? "&" : "?";
    const current = await githubJson(
      `${endpoint}${separator}per_page=100&page=${page}`,
      options
    );
    values.push(...current);
    if (current.length < 100) {
      return values;
    }
  }
}

function stringList(values = []) {
  return [...new Set(values.map(String).map((value) => value.trim()).filter(Boolean))];
}

export function sbomRepository(repository, sbom = {}, evidence = {}) {
  const described = new Set(sbom.documentDescribes || []);
  const packages = sbom.packages || [];
  const rootPackages = packages.filter((entry) => described.has(entry.SPDXID));
  const dependencies = stringList([
    ...packages
      .filter((entry) => !described.has(entry.SPDXID))
      .map((entry) => entry.name)
      .filter(Boolean),
    ...(evidence.dependencies || []),
    ...(evidence.apis || [])
  ]);
  const images = stringList([
    ...packages
      .flatMap((entry) => entry.externalRefs || [])
      .map((entry) => entry.referenceLocator)
      .filter((value) => String(value).startsWith("pkg:docker/")),
    ...(evidence.images || [])
  ]);
  return {
    consumes: stringList([
      ...dependencies,
      ...(evidence.consumes || [])
    ]),
    dependencies,
    dependsOnRepositories: stringList(
      evidence.dependsOnRepositories || []
    ),
    dependents: stringList([
      ...rootPackages.map((entry) => entry.name).filter(Boolean),
      ...(evidence.dependents || [])
    ]),
    images,
    name: repository.full_name,
    provides: stringList([
      ...rootPackages.map((entry) => entry.name).filter(Boolean),
      ...(evidence.provides || [])
    ]),
    services: stringList([
      repository.name,
      ...(repository.topics || []),
      ...(evidence.services || [])
    ])
  };
}

async function repositoryImpactEvidence(repository, options) {
  try {
    const value = await githubJson(
      `/repos/${repository.full_name
        .split("/")
        .map(encodeURIComponent)
        .join("/")}/contents/.github/hawk-impact.json`,
      options
    );
    if (!value?.content) {
      return {};
    }
    return JSON.parse(Buffer.from(value.content, "base64").toString("utf8"));
  } catch (error) {
    if (error.status === 404) {
      return {};
    }
    throw error;
  }
}

export async function collectOrganizationImpact({
  changedPackages,
  fetchImplementation = fetch,
  organization,
  token
}) {
  const repositories = await paginate(
    `/orgs/${encodeURIComponent(organization)}/repos?type=all`,
    { fetchImplementation, token }
  );
  const inventory = [];
  const errors = [];
  for (const repository of repositories.filter(
    (entry) => !entry.archived && !entry.fork
  )) {
    try {
      const options = { fetchImplementation, token };
      const [response, evidence] = await Promise.all([
        githubJson(
          `/repos/${repository.full_name
            .split("/")
            .map(encodeURIComponent)
            .join("/")}/dependency-graph/sbom`,
          options
        ),
        repositoryImpactEvidence(repository, options)
      ]);
      inventory.push(sbomRepository(repository, response.sbom, evidence));
    } catch (error) {
      errors.push({
        error: error.message,
        repository: repository.full_name
      });
    }
  }
  return {
    ...buildCrossRepositoryImpactGraph({
      changedPackages,
      repositories: inventory
    }),
    errors,
    generatedAt: new Date().toISOString(),
    inventory,
    organization
  };
}

export function renderImpactReport(report) {
  return [
    "# HawkOps cross-repository impact",
    "",
    `- Organization: \`${report.organization}\``,
    `- Repositories scanned: **${report.repositoriesScanned}**`,
    `- Maximum blast radius: **${report.maximumBlastRadius}/100**`,
    `- Inspection errors: **${report.errors.length}**`,
    "",
    "| Repository | Packages | Services | Images | Blast radius |",
    "| --- | --- | --- | --- | ---: |",
    ...(report.impacted.length
      ? report.impacted.map(
          (entry) =>
            `| ${entry.repository} | ${entry.matchedPackages.join(", ")} | ${entry.services.join(", ") || "-"} | ${entry.images.length} | ${entry.blastRadius}/100 |`
        )
      : ["| No impacted repository detected | - | - | - | 0 |"]),
    "",
    "_Missing SBOM visibility is reported as an inspection error, never as zero risk._"
  ].join("\n");
}

async function main() {
  const token = process.env.HAWK_APP_TOKEN || process.env.GITHUB_TOKEN;
  const organization = process.env.HAWK_ORGANIZATION;
  const changedPackages = String(process.env.HAWK_CHANGED_PACKAGES || "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);
  if (!token || !organization || !changedPackages.length) {
    throw new Error(
      "HAWK_APP_TOKEN, HAWK_ORGANIZATION, and HAWK_CHANGED_PACKAGES are required."
    );
  }
  const report = await collectOrganizationImpact({
    changedPackages,
    organization,
    token
  });
  const outputDirectory = path.resolve("reports/impact");
  await fs.mkdir(outputDirectory, { recursive: true });
  await Promise.all([
    fs.writeFile(
      path.join(outputDirectory, "impact.json"),
      `${JSON.stringify(report, null, 2)}\n`
    ),
    fs.writeFile(
      path.join(outputDirectory, "impact.md"),
      `${renderImpactReport(report)}\n`
    )
  ]);
  console.log(renderImpactReport(report));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}
