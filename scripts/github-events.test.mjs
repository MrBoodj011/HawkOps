import assert from "node:assert/strict";
import crypto from "node:crypto";
import test from "node:test";

import {
  changedContractNames,
  createAppJwt,
  isTrustedApplyEvent,
  isSupportedPullRequestEvent,
  parseGitHubCommand,
  processGitHubActionsEvent,
  processPullRequestEvent,
  processGitHubApply,
  resolveInstallationId
} from "./github-events.mjs";

function payload(overrides = {}) {
  return {
    action: "created",
    comment: {
      author_association: "MEMBER",
      body: "/hawk apply",
      user: { login: "maintainer" }
    },
    installation: { id: 123 },
    issue: {
      labels: [{ name: "dependencies" }, { name: "hawk" }],
      number: 3,
      state: "open",
      title: "HawkOps Dependency Dashboard"
    },
    repository: {
      full_name: "Cybrense-IT-Services/example",
      owner: { login: "Cybrense-IT-Services" }
    },
    ...overrides
  };
}

test("parseGitHubCommand accepts only exact documented dashboard commands", () => {
  assert.deepEqual(parseGitHubCommand("/hawk apply"), { name: "apply" });
  assert.deepEqual(parseGitHubCommand("  /HAWK   APPLY  "), { name: "apply" });
  assert.deepEqual(parseGitHubCommand("/hawk retry"), { name: "retry" });
  assert.deepEqual(parseGitHubCommand("/hawk cancel"), { name: "cancel" });
  assert.deepEqual(parseGitHubCommand("/hawk status"), { name: "status" });
  assert.deepEqual(parseGitHubCommand("/hawk doctor"), { name: "doctor" });
  assert.deepEqual(parseGitHubCommand("/hawk freeze"), { name: "freeze" });
  assert.deepEqual(parseGitHubCommand("/hawk unfreeze"), {
    name: "unfreeze"
  });
  assert.deepEqual(parseGitHubCommand("/hawk rollback-last"), {
    name: "rollback-last"
  });
  assert.deepEqual(parseGitHubCommand("/hawk preview react"), {
    name: "preview",
    packageName: "react"
  });
  assert.deepEqual(parseGitHubCommand("/hawk explain @scope/package"), {
    name: "explain",
    packageName: "@scope/package"
  });
  assert.deepEqual(parseGitHubCommand("/hawk snooze react 14"), {
    days: 14,
    name: "snooze",
    packageName: "react"
  });
  assert.deepEqual(parseGitHubCommand("/hawk unsnooze react"), {
    name: "unsnooze",
    packageName: "react"
  });
  assert.deepEqual(parseGitHubCommand("/hawk rollback 12"), {
    name: "rollback",
    pullNumber: 12
  });
  assert.deepEqual(parseGitHubCommand("/hawk remediate 8"), {
    name: "remediate",
    pullNumber: 8
  });
  assert.equal(parseGitHubCommand("/hawk apply now"), null);
  assert.equal(parseGitHubCommand("/hawk snooze react 365"), null);
  assert.equal(parseGitHubCommand("/cybrense apply"), null);
  assert.equal(parseGitHubCommand("hello"), null);
});

test("changedContractNames accepts explicit bounded API contract declarations", () => {
  assert.deepEqual(
    changedContractNames({
      body: [
        "Migration notes",
        "HawkOps-Changed-Contracts: Users-API, @example/shared-auth, invalid value"
      ].join("\n"),
      labels: [{ name: "hawk-contract:billing-api" }],
      title: "feat(api): add v2"
    }),
    ["users-api", "@example/shared-auth", "billing-api"]
  );
});

test("processGitHubApply explains a package from open dependency pull requests", async () => {
  const { privateKey } = crypto.generateKeyPairSync("rsa", {
    modulusLength: 2048
  });
  const calls = [];
  const fetchImplementation = async (url, options) => {
    calls.push({ options, url });
    const isTargetToken = url.includes("/app/installations/123/access_tokens");
    const isPermission = url.endsWith(
      "/repos/Cybrense-IT-Services/example/collaborators/maintainer/permission"
    );
    const isPulls = url.includes("/pulls?state=open");
    const result = isTargetToken
      ? { token: "target-token" }
      : isPermission
        ? { permission: "write" }
        : isPulls
          ? [
              {
                body: "Major update with breaking changes.",
                html_url: "https://github.com/Cybrense-IT-Services/example/pull/2",
                labels: [{ name: "risk-score:80" }],
                number: 2,
                title: "chore(deps): update eslint to v10"
              }
            ]
          : { id: 1 };
    return {
      ok: true,
      status: isTargetToken ? 201 : 200,
      text: async () => JSON.stringify(result)
    };
  };

  const result = await processGitHubApply({
    appId: 4323504,
    fetchImplementation,
    payload: payload({
      comment: {
        author_association: "MEMBER",
        body: "/hawk explain eslint",
        user: { login: "maintainer" }
      }
    }),
    privateKey
  });

  assert.deepEqual(result, {
    packageName: "eslint",
    status: "package-explained",
    targetRepository: "Cybrense-IT-Services/example"
  });
  const comment = calls.find((call) =>
    call.url.endsWith("/issues/3/comments")
  );
  assert.match(JSON.parse(comment.options.body).body, /high \(80\/100\)/);
});

test("processGitHubApply runs the read-only repository doctor end to end", async () => {
  const { privateKey } = crypto.generateKeyPairSync("rsa", {
    modulusLength: 2048
  });
  const calls = [];
  const installationPermissions = {
    checks: "write",
    contents: "write",
    issues: "write",
    pull_requests: "write",
    vulnerability_alerts: "read"
  };
  const fetchImplementation = async (url, options = {}) => {
    calls.push({ options, url });
    let result = { id: 1 };
    let status = 200;
    if (url.includes("/app/installations/123/access_tokens")) {
      result = {
        permissions: installationPermissions,
        token: "target-token"
      };
      status = 201;
    } else if (url.endsWith("/app/installations/123")) {
      result = { permissions: installationPermissions };
    } else if (url.endsWith("/collaborators/maintainer/permission")) {
      result = { permission: "maintain" };
    } else if (url.endsWith("/repos/Cybrense-IT-Services/example")) {
      result = {
        default_branch: "main",
        security_and_analysis: {
          dependabot_security_updates: { status: "enabled" },
          secret_scanning: { status: "enabled" }
        }
      };
    } else if (url.includes("/git/trees/main?recursive=1")) {
      result = {
        tree: [
          { path: "README.md", size: 100, type: "blob" },
          { path: "LICENSE", size: 100, type: "blob" }
        ],
        truncated: false
      };
    } else if (url.includes("/branches/main/protection")) {
      result = { required_status_checks: {} };
    } else if (url.endsWith("/dependency-graph/sbom")) {
      result = { sbom: { packages: [] } };
    } else if (url.endsWith("/languages")) {
      result = { JavaScript: 100 };
    }
    return {
      ok: true,
      status,
      text: async () => JSON.stringify(result)
    };
  };

  const result = await processGitHubApply({
    appId: 4323504,
    deliveryId: "doctor-delivery",
    fetchImplementation,
    payload: payload({
      comment: {
        author_association: "MEMBER",
        body: "/hawk doctor",
        user: { login: "maintainer" }
      }
    }),
    privateKey
  });

  assert.deepEqual(result, {
    status: "repository-inspected",
    targetRepository: "Cybrense-IT-Services/example"
  });
  const comment = calls.find((call) =>
    call.url.endsWith("/issues/3/comments")
  );
  const body = JSON.parse(comment.options.body).body;
  assert.match(body, /HawkOps doctor/);
  assert.match(body, /Secret scanning: enabled/);
  assert.match(body, /Findings by category/);
  assert.match(body, /hawk-audit:/);
});

test("processGitHubApply records an auditable package snooze", async () => {
  const { privateKey } = crypto.generateKeyPairSync("rsa", {
    modulusLength: 2048
  });
  const calls = [];
  const fetchImplementation = async (url, options) => {
    calls.push({ options, url });
    const isTargetToken = url.includes("/app/installations/123/access_tokens");
    const isPermission = url.endsWith(
      "/repos/Cybrense-IT-Services/example/collaborators/maintainer/permission"
    );
    const result = isTargetToken
      ? { token: "target-token" }
      : isPermission
        ? { permission: "maintain" }
        : { id: 1 };
    return {
      ok: true,
      status: isTargetToken ? 201 : 200,
      text: async () => JSON.stringify(result)
    };
  };

  const result = await processGitHubApply({
    appId: 4323504,
    fetchImplementation,
    payload: payload({
      comment: {
        author_association: "MEMBER",
        body: "/hawk snooze react 7",
        user: { login: "maintainer" }
      }
    }),
    privateKey
  });

  assert.equal(result.status, "package-snoozed");
  const comment = calls.find((call) =>
    call.url.endsWith("/issues/3/comments")
  );
  const body = JSON.parse(comment.options.body).body;
  assert.match(body, /HawkOps snoozed `react`/);
  assert.match(body, /<!-- hawk-snooze:/);
});

test("createAppJwt signs a valid RS256 GitHub App token", () => {
  const { privateKey, publicKey } = crypto.generateKeyPairSync("rsa", {
    modulusLength: 2048
  });
  const token = createAppJwt(4323504, privateKey, 1_700_000_000_000);
  const [header, claims, signature] = token.split(".");

  assert.deepEqual(JSON.parse(Buffer.from(header, "base64url")), {
    alg: "RS256",
    typ: "JWT"
  });
  assert.equal(
    JSON.parse(Buffer.from(claims, "base64url")).iss,
    "4323504"
  );
  assert.equal(
    crypto.verify(
      "RSA-SHA256",
      Buffer.from(`${header}.${claims}`),
      publicKey,
      Buffer.from(signature, "base64url")
    ),
    true
  );
});

test("isTrustedApplyEvent restricts apply to a trusted HawkOps dashboard", () => {
  assert.equal(isTrustedApplyEvent(payload()), true);
  assert.equal(
    isTrustedApplyEvent(
      payload({
        issue: {
          labels: [
            { name: "dependencies" },
            { name: "cybrense-maintainer" }
          ],
          number: 13,
          state: "open",
          title: "Cybrense Maintainer Dashboard"
        }
      })
    ),
    true
  );
  assert.equal(
    isTrustedApplyEvent(
      payload({
        comment: {
          author_association: "NONE",
          body: "/hawk apply",
          user: { login: "outsider" }
        }
      })
    ),
    false
  );
  assert.equal(
    isTrustedApplyEvent(
      payload({
        issue: {
          labels: [{ name: "hawk" }],
          number: 3,
          state: "open",
          title: "HawkOps Dependency Dashboard"
        }
      })
    ),
    false
  );
  assert.equal(
    isTrustedApplyEvent(
      payload({
        issue: {
          labels: [
            { name: "dependencies" },
            { name: "cybrense-maintainer" }
          ],
          number: 13,
          state: "open",
          title: "HawkOps Dependency Dashboard"
        }
      })
    ),
    false
  );
  assert.equal(
    isTrustedApplyEvent(
      payload({
        repository: {
          full_name: "someone/example",
          owner: { login: "someone" }
        }
      })
    ),
    false
  );
});

test("GitHub Actions mode trusts only the HawkOps App bot or repository maintainers", () => {
  assert.equal(
    isTrustedApplyEvent(
      payload({
        comment: {
          author_association: "NONE",
          body: "/hawk apply",
          user: { login: "hawkops-maintainer[bot]" }
        }
      })
    ),
    true
  );
  assert.equal(
    isTrustedApplyEvent(
      payload({
        comment: {
          author_association: "NONE",
          body: "/hawk apply",
          user: { login: "lookalike-bot" }
        }
      })
    ),
    false
  );
});

test("processGitHubActionsEvent rejects an invalid installation identifier", async () => {
  await assert.rejects(
    processGitHubActionsEvent({
      appId: 4323504,
      eventName: "issue_comment",
      installationId: "invalid",
      payload: payload({ installation: undefined }),
      privateKey: "unused"
    }),
    /valid GitHub App installation/
  );
});

test("resolveInstallationId obtains the repository installation without trusting event input", async () => {
  const { privateKey } = crypto.generateKeyPairSync("rsa", {
    modulusLength: 2048
  });
  const calls = [];
  const installationId = await resolveInstallationId({
    appId: 4323504,
    fetchImplementation: async (url) => {
      calls.push(url);
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ id: 987 })
      };
    },
    payload: payload({ installation: undefined }),
    privateKey
  });

  assert.equal(installationId, 987);
  assert.match(
    calls[0],
    /repos\/Cybrense-IT-Services\/example\/installation$/
  );
});

test("processGitHubApply dispatches one targeted apply and confirms it", async () => {
  const { privateKey } = crypto.generateKeyPairSync("rsa", {
    modulusLength: 2048
  });
  const calls = [];
  const fetchImplementation = async (url, options) => {
    calls.push({ options, url });
    const isTargetToken = url.includes("/app/installations/123/access_tokens");
    const isMaintainerInstallation = url.endsWith(
      "/repos/MrBoodj011/HawkOps/installation"
    );
    const isMaintainerToken = url.includes(
      "/app/installations/456/access_tokens"
    );
    const isPermission = url.endsWith(
      "/repos/Cybrense-IT-Services/example/collaborators/maintainer/permission"
    );
    return {
      json: async () =>
        isTargetToken
          ? { token: "target-token" }
          : isMaintainerInstallation
            ? { id: 456 }
            : isMaintainerToken
              ? { token: "maintainer-token" }
          : isPermission
            ? { permission: "maintain" }
            : { id: 1 },
      ok: true,
      status: isTargetToken || isMaintainerToken ? 201 : 200,
      text: async () => ""
    };
  };

  const result = await processGitHubApply({
    appId: 4323504,
    deliveryId: "delivery-1",
    fetchImplementation,
    payload: payload(),
    privateKey
  });

  assert.deepEqual(result, {
    status: "apply-dispatched",
    targetRepository: "Cybrense-IT-Services/example"
  });
  assert.equal(calls.length, 6);
  assert.match(calls[0].url, /app\/installations\/123\/access_tokens$/);
  assert.deepEqual(JSON.parse(calls[0].options.body).permissions, {
    administration: "read",
    contents: "read",
    issues: "write",
    metadata: "read",
    pull_requests: "read",
    vulnerability_alerts: "read"
  });
  assert.match(calls[1].url, /collaborators\/maintainer\/permission$/);
  assert.match(calls[2].url, /repos\/MrBoodj011\/HawkOps\/installation$/);
  assert.match(calls[3].url, /app\/installations\/456\/access_tokens$/);
  assert.match(calls[4].url, /repos\/MrBoodj011\/HawkOps\/issues\/1\/comments$/);
  assert.match(
    JSON.parse(calls[4].options.body).body,
    /^\/hawk apply Cybrense-IT-Services\/example/
  );
  assert.match(calls[5].url, /repos\/Cybrense-IT-Services\/example\/issues\/3\/comments$/);
  assert.match(JSON.parse(calls[5].options.body).body, /HawkOps apply requested/);
});

test("pull request events create separate dependency and reviewer checks", async () => {
  const { privateKey } = crypto.generateKeyPairSync("rsa", {
    modulusLength: 2048
  });
  const calls = [];
  const pullPayload = {
    action: "opened",
    installation: { id: 123 },
    pull_request: {
      body: "Patch update",
      head: { sha: "abc123" },
      html_url: "https://github.com/Cybrense-IT-Services/example/pull/4",
      labels: [{ name: "risk-score:20" }],
      number: 4,
      title: "chore(deps): update dependency react to v19.1.1"
    },
    repository: {
      default_branch: "main",
      full_name: "Cybrense-IT-Services/example",
      owner: { login: "Cybrense-IT-Services" }
    }
  };
  const fetchImplementation = async (url, options = {}) => {
    calls.push({ options, url });
    let result = {};
    let status = 200;
    if (url.includes("/app/installations/123/access_tokens")) {
      result = { token: "target-token" };
      status = 201;
    } else if (url.includes("/pulls/4/files")) {
      result = [
        {
          filename: "package-lock.json",
          patch: "@@ -1 +1 @@\n-old\n+new",
          status: "modified"
        }
      ];
    } else if (url.endsWith("/dependency-graph/sbom")) {
      result = {
        sbom: {
          packages: [
            {
              licenseConcluded: "MIT",
              name: "react",
              SPDXID: "SPDXRef-React"
            }
          ]
        }
      };
    } else if (url.includes("/dependabot/alerts")) {
      result = [];
    } else if (url.includes("/contents/.github/hawk-policy.json")) {
      status = 404;
      result = { message: "Not Found" };
    } else if (url.includes("/check-runs")) {
      result = { id: 88 };
      status = 201;
    } else if (url.includes("/issues/4/comments")) {
      result =
        options.method === "POST" ? { id: 99 } : [];
      status = options.method === "POST" ? 201 : 200;
    }
    return {
      ok: status >= 200 && status < 300,
      status,
      text: async () => JSON.stringify(result)
    };
  };

  assert.equal(isSupportedPullRequestEvent(pullPayload), true);
  const result = await processPullRequestEvent({
    appId: 4323504,
    deliveryId: "delivery-pr-4",
    fetchImplementation,
    payload: pullPayload,
    privateKey
  });
  assert.equal(result.status, "pull-request-assessed");
  assert.equal(result.commentStatus, "posted");
  assert.equal(result.verdict, "Safe");
  const tokenCall = calls.find((call) =>
    call.url.includes("/app/installations/123/access_tokens")
  );
  assert.equal(
    JSON.parse(tokenCall.options.body).permissions.pull_requests,
    "write"
  );
  const checkCalls = calls.filter((call) => call.url.endsWith("/check-runs"));
  assert.equal(checkCalls.length, 2);
  const dependencyCheck = checkCalls
    .map((call) => JSON.parse(call.options.body))
    .find((check) => check.name === "HawkOps PR Check");
  const reviewerCheck = checkCalls
    .map((call) => JSON.parse(call.options.body))
    .find((check) => check.name === "HawkOps PR Reviewer");
  assert.equal(dependencyCheck.conclusion, "success");
  assert.equal(reviewerCheck.conclusion, "success");
  const commentCalls = calls.filter(
    (call) =>
      call.url.endsWith("/issues/4/comments") &&
      call.options.method === "POST"
  );
  assert.equal(commentCalls.length, 2);
  const comments = commentCalls.map(
    (call) => JSON.parse(call.options.body).body
  );
  assert.match(
    comments.find((comment) => comment.includes("hawk-pr-intelligence")),
    /HawkOps PR Check: Safe/
  );
  assert.match(
    comments.find((comment) => comment.includes("hawk-pr-reviewer")),
    /HawkOps PR Reviewer: Safe/
  );
  assert.equal(comments.every((comment) => comment.includes("hawk-audit:")), true);
  assert.equal(result.reviewVerdict, "Safe");
  assert.equal(result.reviewerCommentStatus, "posted");
});

test("pull request events defer draft reviews until ready_for_review", () => {
  assert.equal(
    isSupportedPullRequestEvent({
      action: "opened",
      installation: { id: 123 },
      pull_request: {
        draft: true,
        head: { sha: "draft123" },
        number: 6
      },
      repository: {
        full_name: "Cybrense-IT-Services/example",
        owner: { login: "Cybrense-IT-Services" }
      }
    }),
    false
  );
});

test("pull request checks survive a temporarily unavailable PR comment API", async () => {
  const { privateKey } = crypto.generateKeyPairSync("rsa", {
    modulusLength: 2048
  });
  const pullPayload = {
    action: "synchronize",
    installation: { id: 123 },
    pull_request: {
      body: "Patch update",
      head: { sha: "def456" },
      html_url: "https://github.com/Cybrense-IT-Services/example/pull/5",
      labels: [],
      number: 5,
      title: "chore(deps): update dependency react to v19.1.2"
    },
    repository: {
      default_branch: "main",
      full_name: "Cybrense-IT-Services/example",
      owner: { login: "Cybrense-IT-Services" }
    }
  };
  const fetchImplementation = async (url, options = {}) => {
    let result = {};
    let status = 200;
    if (url.includes("/app/installations/123/access_tokens")) {
      result = { token: "target-token" };
      status = 201;
    } else if (url.includes("/pulls/5/files")) {
      result = [
        {
          filename: "package-lock.json",
          patch: "@@ -1 +1 @@\n-old\n+new",
          status: "modified"
        }
      ];
    } else if (url.endsWith("/dependency-graph/sbom")) {
      result = { sbom: { packages: [] } };
    } else if (url.includes("/dependabot/alerts")) {
      result = [];
    } else if (url.includes("/contents/.github/hawk-policy.json")) {
      status = 404;
      result = { message: "Not Found" };
    } else if (url.includes("/check-runs")) {
      result = { id: 89 };
      status = 201;
    } else if (url.includes("/issues/5/comments")) {
      result = { message: "Resource not accessible by integration" };
      status = 403;
    }
    return {
      ok: status >= 200 && status < 300,
      status,
      text: async () => JSON.stringify(result)
    };
  };

  const result = await processPullRequestEvent({
    appId: 4323504,
    deliveryId: "delivery-pr-5",
    fetchImplementation,
    payload: pullPayload,
    privateKey
  });

  assert.equal(result.status, "pull-request-assessed");
  assert.equal(result.commentStatus, "unavailable");
  assert.equal(result.reviewerCommentStatus, "unavailable");
  assert.equal(result.verdict, "Safe");
  assert.equal(result.reviewVerdict, "Safe");
});

test("merged dependency pull requests dispatch guardian and ordered rollout", async () => {
  const { privateKey } = crypto.generateKeyPairSync("rsa", {
    modulusLength: 2048
  });
  const calls = [];
  const pullPayload = {
    action: "closed",
    installation: { id: 123 },
    pull_request: {
      body: "Updates shared-auth from 1.0.0 to 2.0.0.",
      head: {
        ref: "renovate/shared-auth-2.x",
        sha: "merge-source"
      },
      merge_commit_sha: "merge123",
      merged_at: "2026-07-19T00:00:00Z",
      number: 17,
      state: "closed",
      title: "chore(deps): update dependency shared-auth to v2",
      user: { login: "hawkops-maintainer[bot]" }
    },
    repository: {
      default_branch: "main",
      full_name: "Example/auth",
      owner: { login: "Example" }
    }
  };
  const fetchImplementation = async (url, options = {}) => {
    calls.push({ options, url });
    let result = {};
    let status = 200;
    if (url.endsWith("/repos/MrBoodj011/HawkOps/installation")) {
      result = { id: 456 };
    } else if (url.includes("/app/installations/456/access_tokens")) {
      result = { token: "maintainer-token" };
      status = 201;
    } else if (url.includes("/actions/workflows/")) {
      status = 204;
    }
    return {
      ok: status >= 200 && status < 300,
      status,
      text: async () => (status === 204 ? "" : JSON.stringify(result))
    };
  };

  const result = await processPullRequestEvent({
    allowedOrganizations: ["Example"],
    appId: 4323504,
    deliveryId: "delivery-pr-17",
    fetchImplementation,
    payload: pullPayload,
    privateKey
  });

  assert.deepEqual(result, {
    guardianDispatched: true,
    pullNumber: 17,
    rolloutDispatched: true,
    status: "post-merge-automation-dispatched",
    targetRepository: "Example/auth"
  });
  const tokenCall = calls.find((call) =>
    call.url.includes("/app/installations/456/access_tokens")
  );
  assert.deepEqual(JSON.parse(tokenCall.options.body).permissions, {
    actions: "write",
    issues: "write",
    metadata: "read"
  });
  const guardian = calls.find((call) =>
    call.url.endsWith(
      "/actions/workflows/post-merge-guardian.yml/dispatches"
    )
  );
  assert.deepEqual(JSON.parse(guardian.options.body), {
    inputs: {
      pull_number: "17",
      repository: "Example/auth",
      repository_name: "auth",
      repository_owner: "Example"
    },
    ref: "main"
  });
  const coordinator = calls.find((call) =>
    call.url.endsWith("/actions/workflows/cross-repo.yml/dispatches")
  );
  assert.deepEqual(JSON.parse(coordinator.options.body), {
    inputs: {
      changed_packages: "shared-auth",
      organization: "Example",
      source_pull_number: "17",
      source_repository: "Example/auth"
    },
    ref: "main"
  });
});

test("merged API contracts dispatch rollout without dependency rollback monitoring", async () => {
  const { privateKey } = crypto.generateKeyPairSync("rsa", {
    modulusLength: 2048
  });
  const calls = [];
  const fetchImplementation = async (url, options = {}) => {
    calls.push({ options, url });
    const tokenRequest = url.includes("/app/installations/456/access_tokens");
    const workflowDispatch = url.includes("/actions/workflows/");
    const value = url.endsWith("/repos/MrBoodj011/HawkOps/installation")
      ? { id: 456 }
      : tokenRequest
        ? { token: "maintainer-token" }
        : {};
    return {
      ok: true,
      status: workflowDispatch ? 204 : tokenRequest ? 201 : 200,
      text: async () => (workflowDispatch ? "" : JSON.stringify(value))
    };
  };

  const result = await processPullRequestEvent({
    allowedOrganizations: ["Example"],
    appId: 4323504,
    deliveryId: "delivery-pr-18",
    fetchImplementation,
    payload: {
      action: "closed",
      installation: { id: 123 },
      pull_request: {
        body: "HawkOps-Changed-Contracts: users-api",
        head: { ref: "feat/users-v2", sha: "source-sha" },
        merge_commit_sha: "merge-api",
        merged_at: "2026-07-19T00:00:00Z",
        number: 18,
        state: "closed",
        title: "feat(api): publish users v2",
        user: { login: "developer" }
      },
      repository: {
        default_branch: "main",
        full_name: "Example/users",
        owner: { login: "Example" }
      }
    },
    privateKey
  });

  assert.deepEqual(result, {
    guardianDispatched: false,
    pullNumber: 18,
    rolloutDispatched: true,
    status: "post-merge-automation-dispatched",
    targetRepository: "Example/users"
  });
  assert.equal(
    calls.some((call) =>
      call.url.includes("/post-merge-guardian.yml/dispatches")
    ),
    false
  );
  assert.equal(
    calls.filter((call) => call.url.includes("/cross-repo.yml/dispatches"))
      .length,
    1
  );
});

test("processGitHubApply ignores unrelated issue comments", async () => {
  let called = false;
  const result = await processGitHubApply({
    appId: 4323504,
    fetchImplementation: async () => {
      called = true;
    },
    payload: payload({
      issue: {
        labels: [],
        number: 8,
        state: "open",
        title: "Regular issue"
      }
    }),
    privateKey: "unused"
  });

  assert.deepEqual(result, { status: "ignored" });
  assert.equal(called, false);
});

test("processGitHubApply refuses users without repository write access", async () => {
  const { privateKey } = crypto.generateKeyPairSync("rsa", {
    modulusLength: 2048
  });
  const calls = [];
  const fetchImplementation = async (url, options) => {
    calls.push({ options, url });
    const isToken = url.includes("/app/installations/123/access_tokens");
    const isPermission = url.includes("/collaborators/maintainer/permission");
    return {
      json: async () =>
        isToken
          ? { token: "installation-token" }
          : isPermission
            ? { permission: "read" }
            : { id: 1 },
      ok: true,
      status: isToken ? 201 : isPermission ? 200 : 201,
      text: async () => ""
    };
  };

  const result = await processGitHubApply({
    appId: 4323504,
    deliveryId: "delivery-denied",
    fetchImplementation,
    payload: payload(),
    privateKey
  });

  assert.deepEqual(result, {
    status: "permission-denied",
    targetRepository: "Cybrense-IT-Services/example"
  });
  assert.equal(calls.length, 3);
  assert.equal(
    calls.some((call) => call.url.includes("/actions/workflows/")),
    false
  );
  assert.match(
    JSON.parse(calls[2].options.body).body,
    /requires write, maintain, or admin/
  );
});
