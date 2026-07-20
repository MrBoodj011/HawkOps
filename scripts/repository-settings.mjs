import fs from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

const apiVersion = "2022-11-28";

export function buildBranchProtection(policy) {
  return {
    enforce_admins: policy.enforceAdmins,
    required_conversation_resolution: policy.requiredConversationResolution,
    required_linear_history: policy.requiredLinearHistory,
    required_pull_request_reviews: {
      dismiss_stale_reviews: policy.dismissStaleReviews,
      required_approving_review_count: policy.requiredApprovingReviewCount
    },
    required_status_checks: {
      checks: policy.requiredChecks.map((context) => ({ context })),
      strict: true
    },
    restrictions: null
  };
}

export function buildSecurityPatch(policy) {
  return {
    security_and_analysis: {
      advanced_security: {
        status: policy.advancedSecurity ? "enabled" : "disabled"
      },
      secret_scanning: {
        status: policy.secretScanning ? "enabled" : "disabled"
      },
      secret_scanning_push_protection: {
        status: policy.secretScanningPushProtection ? "enabled" : "disabled"
      },
      secret_scanning_non_provider_patterns: {
        status: policy.secretScanningNonProviderPatterns ? "enabled" : "disabled"
      },
      secret_scanning_validity_checks: {
        status: policy.secretScanningValidityChecks ? "enabled" : "disabled"
      }
    }
  };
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
        "User-Agent": "hawk-repository-settings",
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
}

async function attempt(name, operation) {
  try {
    await operation();
    console.log(`enabled: ${name}`);
    return { name, status: "enabled" };
  } catch (error) {
    console.warn(`blocked: ${name}: ${error.message}`);
    const planBlocked =
      error.status === 403 ||
      (error.status === 422 &&
        /not been purchased|upgrade|not available/i.test(error.message));
    return {
      message: error.message,
      name,
      status: planBlocked ? "plan-blocked" : "failed"
    };
  }
}

export async function applyRepositorySettings({
  fetchImplementation = fetch,
  policy,
  repository,
  token
}) {
  const client = new GitHubClient(token, fetchImplementation);
  const encodedRepository = repository
    .split("/")
    .map(encodeURIComponent)
    .join("/");
  const base = `/repos/${encodedRepository}`;
  const results = [];

  results.push(
    await attempt("Dependabot alerts", () =>
      client.request(`${base}/vulnerability-alerts`, { method: "PUT" })
    )
  );
  if (policy.security.privateVulnerabilityReporting) {
    results.push(
      await attempt("private vulnerability reporting", () =>
        client.request(`${base}/private-vulnerability-reporting`, {
          method: "PUT"
        })
      )
    );
  }
  results.push(
    await attempt("Advanced Security and secret scanning", () =>
      client.request(base, {
        body: JSON.stringify(buildSecurityPatch(policy.security)),
        method: "PATCH"
      })
    )
  );
  results.push(
    await attempt("Actions allowlist and SHA pinning", () =>
      client.request(`${base}/actions/permissions`, {
        body: JSON.stringify({
          allowed_actions: policy.actions.allowedActions,
          enabled: true,
          sha_pinning_required: policy.actions.shaPinningRequired
        }),
        method: "PUT"
      })
    )
  );
  results.push(
    await attempt("Actions selected policy", () =>
      client.request(`${base}/actions/permissions/selected-actions`, {
        body: JSON.stringify({
          github_owned_allowed: policy.actions.githubOwnedAllowed,
          patterns_allowed: policy.actions.patternsAllowed,
          verified_allowed: policy.actions.verifiedAllowed
        }),
        method: "PUT"
      })
    )
  );
  results.push(
    await attempt("main branch protection", () =>
      client.request(
        `${base}/branches/${encodeURIComponent(policy.branchProtection.branch)}/protection`,
        {
          body: JSON.stringify(buildBranchProtection(policy.branchProtection)),
          method: "PUT"
        }
      )
    )
  );

  return results;
}

export async function main() {
  const token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN;
  const repository =
    process.env.GITHUB_REPOSITORY || "Cybrense-IT-Services/Hawk";
  if (!token) {
    throw new Error("GITHUB_TOKEN or GH_TOKEN is required.");
  }

  const policy = JSON.parse(
    await fs.readFile(
      path.resolve(process.cwd(), ".github", "repository-settings.json"),
      "utf8"
    )
  );
  const results = await applyRepositorySettings({
    policy,
    repository,
    token
  });
  const failed = results.filter((result) => result.status === "failed");
  if (failed.length) {
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}
