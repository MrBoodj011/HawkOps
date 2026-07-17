import assert from "node:assert/strict";
import test from "node:test";

import { isAuthorizedEvent, parseCommand, runChatOps } from "./chatops.mjs";

function event(overrides = {}) {
  return {
    comment: {
      author_association: "MEMBER",
      body: "/cybrense health"
    },
    issue: { number: 1 },
    repository: {
      default_branch: "main",
      full_name: "Cybrense-IT-Services/cybrense-maintainer"
    },
    ...overrides
  };
}

test("parseCommand accepts only the documented command grammar", () => {
  assert.deepEqual(parseCommand("/cybrense"), { name: "help" });
  assert.deepEqual(parseCommand("/cybrense status"), { name: "status" });
  assert.equal(parseCommand("/CYBRENSE status"), null);
  assert.deepEqual(parseCommand("/cybrense refresh"), { name: "health" });
  assert.deepEqual(parseCommand("/cybrense onboard dry-run"), {
    name: "onboard"
  });
  assert.deepEqual(parseCommand("/cybrense health now"), { name: "unknown" });
  assert.equal(parseCommand("hello"), null);
});

test("isAuthorizedEvent requires the trusted repository and association", () => {
  assert.equal(isAuthorizedEvent(event()), true);
  assert.equal(
    isAuthorizedEvent(
      event({
        comment: { author_association: "CONTRIBUTOR", body: "/cybrense health" }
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
      comment: { author_association: "NONE", body: "/cybrense health" }
    }),
    fetchImplementation
  });

  assert.deepEqual(result, { status: "denied" });
  assert.equal(calls.length, 1);
  assert.match(calls[0].url, /issues\/1\/comments$/);
});
