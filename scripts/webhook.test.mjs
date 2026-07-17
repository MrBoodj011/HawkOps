import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import {
  createAppJwt,
  createWebhookServer,
  dashboardPayload,
  isTrustedApplyEvent,
  parseWebhookCommand,
  processWebhookApply,
  storeSnapshot,
  validateSnapshot,
  verifyWebhookSignature
} from "./webhook.mjs";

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
  assert.equal(parseWebhookCommand("/hawk apply now"), null);
  assert.equal(parseWebhookCommand("/cybrense apply"), null);
  assert.equal(parseWebhookCommand("hello"), null);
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
    issues: "write",
    metadata: "read",
    pull_requests: "read"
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

test("dashboard snapshots are validated, deduplicated, and persisted", async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "hawk-history-"));
  const historyPath = path.join(directory, "history.json");
  const snapshot = {
    generatedAt: "2026-07-17T12:00:00.000Z",
    organization: "Cybrense-IT-Services",
    repositories: [],
    summary: { maintenanceScore: 100 }
  };
  assert.equal(validateSnapshot(snapshot), true);
  assert.equal(validateSnapshot({ generatedAt: "now" }), false);
  assert.equal((await storeSnapshot(historyPath, snapshot)).length, 1);
  assert.equal((await storeSnapshot(historyPath, snapshot)).length, 1);
  const stored = JSON.parse(await fs.readFile(historyPath, "utf8"));
  assert.equal(stored.snapshots[0].summary.maintenanceScore, 100);
});

test("dashboard history is isolated by organization", () => {
  const snapshots = [
    {
      generatedAt: "2026-07-17T08:00:00.000Z",
      organization: "Example",
      repositories: [{ name: "private-app" }],
      summary: { maintenanceScore: 80 }
    },
    {
      generatedAt: "2026-07-17T09:00:00.000Z",
      organization: "Another",
      repositories: [{ name: "another-private-app" }],
      summary: { maintenanceScore: 90 }
    }
  ];

  const result = dashboardPayload({ snapshots }, "Example");
  assert.equal(result.current.organization, "Example");
  assert.equal(result.current.repositories[0].name, "private-app");
  assert.equal(result.history.length, 1);
  assert.equal(result.history[0].organization, "Example");
});

test("platform server serves the landing page, dashboard, and assets", async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "hawk-static-"));
  const server = createWebhookServer({
    allowedOrganizations: ["Cybrense-IT-Services"],
    appId: "4323504",
    dashboardToken: "dashboard-token",
    historyPath: path.join(directory, "history.json"),
    privateKey: "unused",
    siteRoot: path.resolve("site"),
    webhookSecret: "webhook-secret"
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  try {
    const landing = await fetch(`http://127.0.0.1:${port}/`);
    const dashboard = await fetch(`http://127.0.0.1:${port}/dashboard`);
    const stylesheet = await fetch(`http://127.0.0.1:${port}/styles.css`);
    const prefixedLanding = await fetch(`http://127.0.0.1:${port}/hawk/`);
    const prefixedDashboard = await fetch(
      `http://127.0.0.1:${port}/hawk/dashboard`
    );

    assert.equal(landing.status, 200);
    assert.match(await landing.text(), /Hawk by Cybrense/);
    assert.equal(dashboard.status, 200);
    assert.match(await dashboard.text(), /Organization health/);
    assert.equal(prefixedLanding.status, 200);
    assert.equal(prefixedDashboard.status, 200);
    assert.match(
      stylesheet.headers.get("content-type"),
      /^text\/css/
    );
  } finally {
    await new Promise((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve()))
    );
  }
});
