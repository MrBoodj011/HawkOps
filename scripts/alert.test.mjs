import assert from "node:assert/strict";
import test from "node:test";

import { buildAlertBody, publishAlert, resolveAlert } from "./alert.mjs";

test("alert body contains a stable source marker", () => {
  const body = buildAlertBody({
    details: "The workflow exited with status 1.",
    detectedAt: "2026-07-17T12:00:00.000Z",
    source: "Deploy Hawk webhook",
    sourceUrl: "https://github.com/example/run"
  });
  assert.match(body, /Deploy Hawk webhook/);
  assert.match(body, /hawk-alert:deploy-hawk-webhook/);
  assert.match(body, /Operator checklist/);
});

test("publishAlert updates an existing source alert", async () => {
  const calls = [];
  const fetchImplementation = async (url, options = {}) => {
    calls.push({ options, url });
    const body = url.endsWith("/labels/hawk-alert")
      ? { name: "hawk-alert" }
      : url.includes("/issues?state=open")
        ? [
            {
              body: "<!-- hawk-alert:organization-health -->",
              number: 9
            }
          ]
        : { html_url: "https://github.com/example/issues/9" };
    return {
      ok: true,
      status: 200,
      text: async () => JSON.stringify(body)
    };
  };

  const result = await publishAlert({
    fetchImplementation,
    repository: "Cybrense-IT-Services/Hawk",
    source: "Organization health",
    token: "token"
  });
  assert.deepEqual(result, {
    action: "updated",
    url: "https://github.com/example/issues/9"
  });
  assert.equal(calls.at(-1).options.method, "PATCH");
});

test("resolveAlert closes every duplicate alert for a recovered source", async () => {
  const calls = [];
  const fetchImplementation = async (url, options = {}) => {
    calls.push({ options, url });
    const body = url.includes("/issues?state=open")
      ? [
          {
            body: "<!-- hawk-alert:validate -->",
            html_url: "https://github.com/example/issues/7",
            number: 7
          },
          {
            body: "<!-- hawk-alert:validate -->",
            html_url: "https://github.com/example/issues/8",
            number: 8
          }
        ]
      : url.endsWith("/issues/7") || url.endsWith("/issues/8")
        ? { html_url: `https://github.com/example/issues/${url.split("/").at(-1)}` }
        : { html_url: "https://github.com/example/comment" };
    return {
      ok: true,
      status: 200,
      text: async () => JSON.stringify(body)
    };
  };

  const result = await resolveAlert({
    fetchImplementation,
    repository: "Cybrense-IT-Services/Hawk",
    source: "Validate",
    sourceUrl: "https://github.com/example/actions/runs/10",
    token: "token"
  });
  assert.deepEqual(result, {
    action: "resolved",
    urls: [
      "https://github.com/example/issues/7",
      "https://github.com/example/issues/8"
    ]
  });
  assert.equal(
    calls.filter((call) => call.url.endsWith("/comments")).length,
    2
  );
  assert.equal(
    calls.filter((call) => call.options.method === "PATCH").length,
    2
  );
});
