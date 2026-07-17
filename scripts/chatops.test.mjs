import assert from "node:assert/strict";
import test from "node:test";

import { isAuthorizedEvent, parseCommand, runChatOps } from "./chatops.mjs";

function event(overrides = {}) {
  return {
    comment: {
      author_association: "MEMBER",
      body: "/hawk health"
    },
    issue: { number: 1 },
    repository: {
      default_branch: "main",
      full_name: "Cybrense-IT-Services/Hawk"
    },
    ...overrides
  };
}

test("parseCommand accepts only the documented command grammar", () => {
  assert.deepEqual(parseCommand("/hawk"), { name: "help" });
  assert.deepEqual(parseCommand("/hawk status"), { name: "status" });
  assert.deepEqual(parseCommand("/HAWK status"), { name: "status" });
  assert.deepEqual(parseCommand("/hawk refresh"), { name: "health" });
  assert.deepEqual(parseCommand("/hawk onboard dry-run"), {
    name: "onboard"
  });
  assert.deepEqual(parseCommand("/hawk health now"), { name: "unknown" });
  assert.deepEqual(parseCommand("/cybrense health"), { name: "health" });
  assert.equal(parseCommand("hello"), null);
});

test("isAuthorizedEvent requires the trusted repository and association", () => {
  assert.equal(isAuthorizedEvent(event()), true);
  assert.equal(
    isAuthorizedEvent(
      event({
        comment: { author_association: "CONTRIBUTOR", body: "/hawk health" }
      })
    ),
    false
  );
  assert.equal(
    isAuthorizedEvent(
      event({
        repository: { default_branch: "main", full_name: "someone/fork" }
      })
    ),
    false
  );
});

test("runChatOps dispatches health with the workflow token and comments as the App", async () => {
  const calls = [];
  const fetchImplementation = async (url, options) => {
    calls.push({ options, url });
    const isDispatch = url.endsWith("/actions/workflows/health.yml/dispatches");
    return {
      json: async () => ({ html_url: "https://github.com/comment" }),
      ok: true,
      status: isDispatch ? 204 : 201,
      text: async () => ""
    };
  };

  const result = await runChatOps({
    appToken: "app-token",
    dispatchToken: "workflow-token",
    event: event(),
    fetchImplementation
  });

  assert.deepEqual(result, { status: "health-dispatched" });
  assert.equal(calls.length, 2);
  assert.match(calls[0].url, /actions\/workflows\/health\.yml\/dispatches$/);
  assert.equal(calls[0].options.headers.Authorization, "Bearer workflow-token");
  assert.match(calls[1].url, /issues\/1\/comments$/);
  assert.equal(calls[1].options.headers.Authorization, "Bearer app-token");
});

test("runChatOps denies commands from untrusted associations", async () => {
  const calls = [];
  const fetchImplementation = async (url, options) => {
    calls.push({ options, url });
    return {
      json: async () => ({}),
      ok: true,
      status: 201,
      text: async () => ""
    };
  };
  const result = await runChatOps({
    appToken: "app-token",
    dispatchToken: "workflow-token",
    event: event({
      comment: { author_association: "NONE", body: "/hawk health" }
    }),
    fetchImplementation
  });

  assert.deepEqual(result, { status: "denied" });
  assert.equal(calls.length, 1);
  assert.match(calls[0].url, /issues\/1\/comments$/);
});
