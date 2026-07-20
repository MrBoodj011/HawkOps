import fs from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

import {
  createFreezeRecord,
  encodeFreezeMarker
} from "./dependency-intelligence.mjs";
import { buildIncidentPlan } from "./platform-controls.mjs";

async function githubRequest(
  endpoint,
  {
    body,
    fetchImplementation,
    method = "GET",
    token
  }
) {
  const response = await fetchImplementation(
    `https://api.github.com${endpoint}`,
    {
      body: body ? JSON.stringify(body) : undefined,
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        "User-Agent": "cybrense-hawk-incident",
        "X-GitHub-Api-Version": "2022-11-28"
      },
      method
    }
  );
  if (!response.ok) {
    throw new Error(
      `${method} ${endpoint} failed during incident response (${response.status}).`
    );
  }
  const text = await response.text();
  return text ? JSON.parse(text) : null;
}

function encodedRepository(repository) {
  return repository.split("/").map(encodeURIComponent).join("/");
}

function trustedDependencyPull(pull, packageNames) {
  const trusted =
    pull.user?.login === "hawkops-maintainer[bot]" ||
    String(pull.head?.ref || "").startsWith("renovate/");
  const text = `${pull.title || ""}\n${pull.body || ""}`.toLowerCase();
  return (
    trusted &&
    packageNames.some((packageName) =>
      text.includes(String(packageName).toLowerCase())
    )
  );
}

export async function executeIncidentResponse({
  affectedPackages,
  actor = "hawkops-maintainer[bot]",
  fetchImplementation = fetch,
  owners = [],
  repositories,
  token,
  vulnerability
}) {
  const plan = buildIncidentPlan({
    affectedPackages,
    owners,
    repositories,
    vulnerability
  });
  const results = [];
  for (const repository of repositories) {
    const encoded = encodedRepository(repository);
    const [pulls, issues] = await Promise.all([
      githubRequest(`/repos/${encoded}/pulls?state=open&per_page=100`, {
        fetchImplementation,
        token
      }),
      githubRequest(
        `/repos/${encoded}/issues?state=open&labels=dependencies&per_page=100`,
        { fetchImplementation, token }
      )
    ]);
    const closedPulls = [];
    for (const pull of pulls.filter((entry) =>
      trustedDependencyPull(entry, affectedPackages)
    )) {
      await githubRequest(`/repos/${encoded}/pulls/${pull.number}`, {
        body: { state: "closed" },
        fetchImplementation,
        method: "PATCH",
        token
      });
      closedPulls.push(pull.number);
    }
    const dashboard = issues.find(
      (issue) =>
        /(?:HawkOps|Cybrense Maintainer) Dependency Dashboard/.test(
          issue.title || ""
        ) && !issue.pull_request
    );
    if (dashboard) {
      const freeze = createFreezeRecord({
        active: true,
        actor,
        createdAt: new Date().toISOString()
      });
      await githubRequest(
        `/repos/${encoded}/issues/${dashboard.number}/comments`,
        {
          body: {
            body: [
              `## HawkOps incident containment: ${vulnerability}`,
              "",
              `Dependency updates for ${affectedPackages.map((entry) => `\`${entry}\``).join(", ")} are frozen.`,
              "",
              `Closed trusted risky pull requests: ${closedPulls.length ? closedPulls.map((number) => `#${number}`).join(", ") : "none"}.`,
              "",
              "A maintainer must review the generated rollback and explicitly unfreeze the repository.",
              "",
              encodeFreezeMarker(freeze)
            ].join("\n")
          },
          fetchImplementation,
          method: "POST",
          token
        }
      );
    }
    results.push({
      closedPulls,
      dashboardNotified: Boolean(dashboard),
      repository
    });
  }
  return { plan, results };
}

async function main() {
  const token = process.env.HAWK_APP_TOKEN;
  const affectedPackages = String(process.env.HAWK_INCIDENT_PACKAGES || "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);
  const repositories = String(process.env.HAWK_INCIDENT_REPOSITORIES || "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);
  const vulnerability = process.env.HAWK_INCIDENT_VULNERABILITY;
  if (!token || !affectedPackages.length || !repositories.length || !vulnerability) {
    throw new Error(
      "HAWK_APP_TOKEN, HAWK_INCIDENT_PACKAGES, HAWK_INCIDENT_REPOSITORIES, and HAWK_INCIDENT_VULNERABILITY are required."
    );
  }
  const value = await executeIncidentResponse({
    affectedPackages,
    owners: String(process.env.HAWK_INCIDENT_OWNERS || "")
      .split(",")
      .map((entry) => entry.trim())
      .filter(Boolean),
    repositories,
    token,
    vulnerability
  });
  const outputDirectory = path.resolve("reports/incident");
  await fs.mkdir(outputDirectory, { recursive: true });
  await fs.writeFile(
    path.join(outputDirectory, "incident.json"),
    `${JSON.stringify(value, null, 2)}\n`
  );
  console.log(JSON.stringify(value, null, 2));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}

