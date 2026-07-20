import fs from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

const slugPattern = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/;
const loginPattern = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/;
const profiles = new Set(["strict", "balanced", "fast"]);

function normalizePatterns(patterns) {
  if (
    !Array.isArray(patterns) ||
    !patterns.length ||
    patterns.some(
      (pattern) =>
        typeof pattern !== "string" ||
        !/^(\*|[A-Za-z0-9_.-]+(?:\*)?)$/.test(pattern)
    )
  ) {
    throw new Error("Governance repository patterns are invalid.");
  }
  return [...new Set(patterns)];
}

function normalizeRetention(value) {
  const days = Number(value);
  if (!Number.isInteger(days) || days < 7 || days > 400) {
    throw new Error("Governance retention must be between 7 and 400 days.");
  }
  return days;
}

function normalizePolicy(value, fallback = {}) {
  const policyProfile = value.policyProfile || fallback.policyProfile;
  if (!profiles.has(policyProfile)) {
    throw new Error("Governance policy profile is invalid.");
  }
  const delegatedAdmins = value.delegatedAdmins || [];
  if (
    !Array.isArray(delegatedAdmins) ||
    delegatedAdmins.some((login) => !loginPattern.test(login))
  ) {
    throw new Error("Governance delegated administrators are invalid.");
  }
  return Object.freeze({
    delegatedAdmins: Object.freeze([...new Set(delegatedAdmins)]),
    policyProfile,
    repositoryPatterns: Object.freeze(
      normalizePatterns(
        value.repositoryPatterns || fallback.repositoryPatterns || ["*"]
      )
    ),
    retentionDays: normalizeRetention(
      value.retentionDays ?? fallback.retentionDays
    )
  });
}

function patternMatches(pattern, repository) {
  return (
    pattern === "*" ||
    pattern === repository ||
    (pattern.endsWith("*") && repository.startsWith(pattern.slice(0, -1)))
  );
}

export class OrganizationGovernanceRegistry {
  constructor(configuration) {
    if (
      configuration?.schemaVersion !== 1 ||
      !configuration.defaults ||
      !configuration.organizations ||
      typeof configuration.organizations !== "object"
    ) {
      throw new Error("Invalid HawkOps organization governance configuration.");
    }
    this.defaults = normalizePolicy(configuration.defaults, {
      policyProfile: "balanced",
      repositoryPatterns: ["*"],
      retentionDays: 90
    });
    this.organizations = new Map();
    for (const [organization, value] of Object.entries(
      configuration.organizations
    )) {
      if (!slugPattern.test(organization)) {
        throw new Error(`Invalid organization identifier: ${organization}.`);
      }
      this.organizations.set(
        organization.toLowerCase(),
        Object.freeze({
          organization,
          ...normalizePolicy(value, this.defaults)
        })
      );
    }
  }

  resolve(organization, repository = "*") {
    const policy = this.organizations.get(String(organization).toLowerCase());
    if (!policy) {
      throw new Error(`Organization ${organization} is not governed by HawkOps.`);
    }
    if (
      !policy.repositoryPatterns.some((pattern) =>
        patternMatches(pattern, repository)
      )
    ) {
      throw new Error(
        `Repository ${organization}/${repository} is outside the organization policy scope.`
      );
    }
    return Object.freeze({ ...policy });
  }

  canAdminister(organization, actor, association = "") {
    const policy = this.organizations.get(String(organization).toLowerCase());
    if (!policy) {
      throw new Error(`Organization ${organization} is not governed by HawkOps.`);
    }
    return (
      association === "OWNER" ||
      policy.delegatedAdmins.some(
        (login) => login.toLowerCase() === String(actor).toLowerCase()
      )
    );
  }

  assertIsolation(organization, resolvedPolicy) {
    if (
      !resolvedPolicy ||
      resolvedPolicy.organization.toLowerCase() !==
        String(organization).toLowerCase()
    ) {
      throw new Error("Cross-organization governance access is forbidden.");
    }
    return true;
  }
}

export async function loadOrganizationGovernance(filePath) {
  const source = await fs.readFile(path.resolve(filePath), "utf8");
  return new OrganizationGovernanceRegistry(JSON.parse(source));
}

async function main() {
  const organization =
    process.env.HAWK_ORG || process.env.CYBRENSE_ORG || "Cybrense-IT-Services";
  const repository = process.env.HAWK_REPOSITORY_NAME || "*";
  const registry = await loadOrganizationGovernance(
    process.env.HAWK_GOVERNANCE_PATH || "governance/organizations.json"
  );
  const policy = registry.resolve(organization, repository);
  const output = {
    delegatedAdmins: policy.delegatedAdmins,
    organization: policy.organization,
    policyProfile: policy.policyProfile,
    retentionDays: policy.retentionDays,
    repositoryPatterns: policy.repositoryPatterns
  };
  console.log(JSON.stringify(output, null, 2));
  if (process.env.GITHUB_OUTPUT) {
    await fs.appendFile(
      process.env.GITHUB_OUTPUT,
      `retention-days=${policy.retentionDays}\npolicy-profile=${policy.policyProfile}\n`
    );
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}
