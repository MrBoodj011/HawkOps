import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import {
  createAppJwt,
  createWebhookServer,
  isTrustedApplyEvent,
  isSupportedPullRequestEvent,
  parseWebhookCommand,
  processPullRequestEvent,
  processWebhookApply,
  verifyWebhookSignature
} from "./webhook.mjs";
import { EncryptedDeliveryJournal } from "./reliability.mjs";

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
      title: "Hawk Dependency Dashboard"
    },
    repository: {
      full_name: "Cybrense-IT-Services/example",
      owner: { login: "Cybrense-IT-Services" }
    },
    ...overrides
  };
}

test("parseWebhookCommand accepts only exact documented dashboard commands", () => {
  assert.deepEqual(parseWebhookCommand("/hawk apply"), { name: "apply" });
  assert.deepEqual(parseWebhookCommand("  /HAWK   APPLY  "), { name: "apply" });
  assert.deepEqual(parseWebhookCommand("/hawk retry"), { name: "retry" });
  assert.deepEqual(parseWebhookCommand("/hawk cancel"), { name: "cancel" });
  assert.deepEqual(parseWebhookCommand("/hawk status"), { name: "status" });
  assert.deepEqual(parseWebhookCommand("/hawk doctor"), { name: "doctor" });
  assert.deepEqual(parseWebhookCommand("/hawk freeze"), { name: "freeze" });
  assert.deepEqual(parseWebhookCommand("/hawk unfreeze"), {
    name: "unfreeze"
  });
  assert.deepEqual(parseWebhookCommand("/hawk rollback-last"), {
    name: "rollback-last"
  });
  assert.deepEqual(parseWebhookCommand("/hawk preview react"), {
    name: "preview",
    packageName: "react"
  });
  assert.deepEqual(parseWebhookCommand("/hawk explain @scope/package"), {
    name: "explain",
    packageName: "@scope/package"
  });
  assert.deepEqual(parseWebhookCommand("/hawk snooze react 14"), {
    days: 14,
    name: "snooze",
    packageName: "react"
  });
  assert.deepEqual(parseWebhookCommand("/hawk unsnooze react"), {
    name: "unsnooze",
    packageName: "react"
  });
  assert.deepEqual(parseWebhookCommand("/hawk rollback 12"), {
    name: "rollback",
    pullNumber: 12
  });
  assert.deepEqual(parseWebhookCommand("/hawk remediate 8"), {
    name: "remediate",
    pullNumber: 8
  });
  assert.equal(parseWebhookCommand("/hawk apply now"), null);
  assert.equal(parseWebhookCommand("/hawk snooze react 365"), null);
  assert.equal(parseWebhookCommand("/cybrense apply"), null);
  assert.equal(parseWebhookCommand("hello"), null);
});

test("processWebhookApply explains a package from open dependency pull requests", async () => {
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

  const result = await processWebhookApply({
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

test("processWebhookApply records an auditable package snooze", async () => {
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

  const result = await processWebhookApply({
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
  assert.match(body, /Hawk snoozed `react`/);
  assert.match(body, /<!-- hawk-snooze:/);
});

test("verifyWebhookSignature validates the exact request bytes", () => {
  const secret = "test-secret";
  const body = Buffer.from('{"zen":"keep it secure"}');
  const signature = `sha256=${crypto
    .createHmac("sha256", secret)
    .update(body)
    .digest("hex")}`;

  assert.equal(verifyWebhookSignature(secret, body, signature), true);
  assert.equal(
    verifyWebhookSignature(secret, Buffer.from("{}"), signature),
    false
  );
  assert.equal(verifyWebhookSignature("", body, signature), false);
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

test("isTrustedApplyEvent restricts apply to a trusted Hawk dashboard", () => {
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
          title: "Hawk Dependency Dashboard"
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
          title: "Hawk Dependency Dashboard"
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

test("processWebhookApply dispatches one targeted apply and confirms it", async () => {
  const { privateKey } = crypto.generateKeyPairSync("rsa", {
    modulusLength: 2048
  });
  const calls = [];
  const fetchImplementation = async (url, options) => {
    calls.push({ options, url });
    const isTargetToken = url.includes("/app/installations/123/access_tokens");
    const isMaintainerInstallation = url.endsWith(
      "/repos/Cybrense-IT-Services/Hawk/installation"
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

  const result = await processWebhookApply({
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
  assert.match(calls[2].url, /repos\/Cybrense-IT-Services\/Hawk\/installation$/);
  assert.match(calls[3].url, /app\/installations\/456\/access_tokens$/);
  assert.match(calls[4].url, /repos\/Cybrense-IT-Services\/Hawk\/issues\/1\/comments$/);
  assert.match(
    JSON.parse(calls[4].options.body).body,
    /^\/hawk apply Cybrense-IT-Services\/example/
  );
  assert.match(calls[5].url, /repos\/Cybrense-IT-Services\/example\/issues\/3\/comments$/);
  assert.match(JSON.parse(calls[5].options.body).body, /Hawk apply requested/);
});

test("pull request events create a Hawk check and one professional comment", async () => {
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
      result = [{ filename: "package-lock.json" }];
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
  const checkCall = calls.find((call) => call.url.endsWith("/check-runs"));
  assert.equal(JSON.parse(checkCall.options.body).conclusion, "success");
  const commentCall = calls.find(
    (call) =>
      call.url.endsWith("/issues/4/comments") &&
      call.options.method === "POST"
  );
  const comment = JSON.parse(commentCall.options.body).body;
  assert.match(comment, /Hawk PR Check: Safe/);
  assert.match(comment, /hawk-audit:/);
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
      result = [{ filename: "package-lock.json" }];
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
  assert.equal(result.verdict, "Safe");
});

test("processWebhookApply ignores unrelated issue comments", async () => {
  let called = false;
  const result = await processWebhookApply({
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

test("processWebhookApply refuses users without repository write access", async () => {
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

  const result = await processWebhookApply({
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

test("webhook server exposes health and no public dashboard routes", async () => {
  const server = createWebhookServer({
    allowedOrganizations: ["Cybrense-IT-Services"],
    appId: "4323504",
    privateKey: "unused",
    webhookSecret: "webhook-secret"
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  try {
    const health = await fetch(`http://127.0.0.1:${port}/health`);
    const dashboard = await fetch(`http://127.0.0.1:${port}/dashboard`);
    const dashboardApi = await fetch(
      `http://127.0.0.1:${port}/api/dashboard`
    );

    assert.equal(health.status, 200);
    const healthBody = await health.json();
    assert.equal(healthBody.mode, "github-only");
    assert.equal(healthBody.service, "hawk-webhook");
    assert.equal(healthBody.status, "ok");
    assert.deepEqual(healthBody.metrics, {
      accepted: 0,
      deadLettered: 0,
      deliveries: 0,
      duplicates: 0,
      ignored: 0,
      processingFailures: 0,
      pruned: 0,
      replayed: 0,
      signatureFailures: 0
    });
    assert.deepEqual(healthBody.journal, []);
    assert.equal(healthBody.lastDeliveryAt, null);
    assert.equal(Number.isInteger(healthBody.uptimeSeconds), true);
    assert.equal(dashboard.status, 404);
    assert.equal(dashboardApi.status, 404);
  } finally {
    await new Promise((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve()))
    );
  }
});

test("webhook server returns a stable 413 for oversized deliveries", async () => {
  const server = createWebhookServer({
    allowedOrganizations: ["Cybrense-IT-Services"],
    appId: "4323504",
    privateKey: "unused",
    webhookSecret: "webhook-secret"
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  try {
    const response = await fetch(
      `http://127.0.0.1:${port}/webhooks/github`,
      {
        body: "x".repeat(1_048_577),
        headers: {
          "Content-Type": "application/json",
          "X-GitHub-Delivery": "oversized-delivery",
          "X-GitHub-Event": "issue_comment"
        },
        method: "POST"
      }
    );
    assert.equal(response.status, 413);
    assert.match((await response.json()).error, /exceeds 1048576 bytes/);
  } finally {
    await new Promise((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve()))
    );
  }
});

test("webhook server persists completed deliveries and rejects durable duplicates", async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "hawk-server-"));
  const deliveryJournal = new EncryptedDeliveryJournal({
    directory,
    key: "integration-test-key"
  });
  await deliveryJournal.initialize();
  const webhookSecret = "webhook-secret";
  const server = createWebhookServer({
    allowedOrganizations: ["Cybrense-IT-Services"],
    appId: "4323504",
    deliveryJournal,
    privateKey: "unused",
    webhookSecret
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  const body = JSON.stringify(
    payload({
      issue: {
        labels: [],
        number: 19,
        state: "open",
        title: "Regular issue"
      }
    })
  );
  const signature = `sha256=${crypto
    .createHmac("sha256", webhookSecret)
    .update(body)
    .digest("hex")}`;
  const deliver = () =>
    fetch(`http://127.0.0.1:${port}/webhooks/github`, {
      body,
      headers: {
        "Content-Type": "application/json",
        "X-GitHub-Delivery": "durable-delivery-1",
        "X-GitHub-Event": "issue_comment",
        "X-Hub-Signature-256": signature
      },
      method: "POST"
    });
  try {
    const first = await deliver();
    const second = await deliver();
    assert.equal((await first.json()).status, "ignored");
    assert.equal((await second.json()).status, "duplicate_ignored");
    assert.equal(
      (await deliveryJournal.stats("Cybrense-IT-Services")).completed,
      1
    );
  } finally {
    await new Promise((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve()))
    );
  }
});

test("webhook server does not journal events from an unapproved organization", async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "hawk-tenant-"));
  const deliveryJournal = new EncryptedDeliveryJournal({
    directory,
    key: "tenant-test-key"
  });
  await deliveryJournal.initialize();
  const webhookSecret = "webhook-secret";
  const server = createWebhookServer({
    allowedOrganizations: ["Cybrense-IT-Services"],
    appId: "4323504",
    deliveryJournal,
    privateKey: "unused",
    webhookSecret
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  const body = JSON.stringify(
    payload({
      repository: {
        full_name: "Unapproved/example",
        owner: { login: "Unapproved" }
      }
    })
  );
  const signature = `sha256=${crypto
    .createHmac("sha256", webhookSecret)
    .update(body)
    .digest("hex")}`;
  try {
    const response = await fetch(
      `http://127.0.0.1:${port}/webhooks/github`,
      {
        body,
        headers: {
          "Content-Type": "application/json",
          "X-GitHub-Delivery": "unapproved-delivery",
          "X-GitHub-Event": "issue_comment",
          "X-Hub-Signature-256": signature
        },
        method: "POST"
      }
    );
    assert.equal((await response.json()).status, "organization_ignored");
    assert.equal(
      (await deliveryJournal.stats("Unapproved")).completed,
      0
    );
    assert.equal((await deliveryJournal.stats("Unapproved")).pending, 0);
  } finally {
    await new Promise((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve()))
    );
  }
});
