import assert from "node:assert/strict";
import crypto from "node:crypto";
import test from "node:test";

import { configureWebhook } from "./configure-webhook.mjs";

test("configureWebhook sends a signed secure GitHub App webhook configuration", async () => {
  const { privateKey } = crypto.generateKeyPairSync("rsa", {
    modulusLength: 2048
  });
  let call;
  const result = await configureWebhook({
    appId: 4323504,
    fetchImplementation: async (url, options) => {
      call = { options, url };
      return {
        json: async () => ({
          content_type: "json",
          insecure_ssl: "0",
          url: "https://mail.cybrense.com/hawk/webhooks/github"
        }),
        ok: true,
        status: 200,
        text: async () => ""
      };
    },
    privateKey,
    secret: "signed-secret",
    url: "https://mail.cybrense.com/hawk/webhooks/github"
  });

  assert.equal(call.url, "https://api.github.com/app/hook/config");
  assert.equal(call.options.method, "PATCH");
  assert.match(call.options.headers.Authorization, /^Bearer [^.]+\.[^.]+\.[^.]+$/);
  assert.deepEqual(JSON.parse(call.options.body), {
    content_type: "json",
    insecure_ssl: "0",
    secret: "signed-secret",
    url: "https://mail.cybrense.com/hawk/webhooks/github"
  });
  assert.deepEqual(result, {
    contentType: "json",
    insecureSsl: "0",
    url: "https://mail.cybrense.com/hawk/webhooks/github"
  });
});
