import assert from "node:assert/strict";
import test from "node:test";

import { isAuthorizedEvent, parseCommand, runChatOps } from "./chatops.mjs";

function event(overrides = {}) {
  return {
    comment: {
      author_association: "MEMBER",
      body: "/hawk health",
      user: { login: "maintainer" }
    },
    issue: { number: 1 },
    repository: {
      default_branch: "main",
      full_name: "MrBoodj011/HawkOps"
    },
    ...overrides
  };
}

test("parseCommand accepts only the documented command grammar", () => {
  assert.deepEqual(parseCommand("/hawk"), { name: "help" });
  assert.deepEqual(parseCommand("/hawk status"), { name: "status" });
  assert.deepEqual(parseCommand("/HAWK status"), { name: "status" });
  assert.deepEqual(
    parseCommand("/hawk status Example-Org/repository"),
    { name: "status", repository: "Example-Org/repository" }
  );
  assert.deepEqual(parseCommand("/hawk refresh"), { name: "health" });
  assert.deepEqual(parseCommand("/hawk onboard dry-run"), {
    name: "onboard"
  });
  assert.deepEqual(
    parseCommand("/hawk apply Cybrense-IT-Services/CBS_WorkSpace"),
    {
      name: "apply",
      repository: "Cybrense-IT-Services/CBS_WorkSpace"
    }
  );
  assert.deepEqual(parseCommand("/hawk retry someone/repository"), {
    name: "retry",
    repository: "someone/repository"
  });
  assert.deepEqual(parseCommand("/hawk cancel someone/repository"), {
    name: "cancel",
    repository: "someone/repository"
  });
  assert.deepEqual(parseCommand("/hawk rollback someone/repository#42"), {
    name: "rollback",
    pullNumber: 42,
    repository: "someone/repository"
  });
  assert.deepEqual(parseCommand("/hawk remediate someone/repository#7"), {
    name: "remediate",
    pullNumber: 7,
    repository: "someone/repository"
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
      comment: {
        author_association: "NONE",
        body: "/hawk health",
        user: { login: "outsider" }
      }
    }),
    fetchImplementation
  });

  assert.deepEqual(result, { status: "denied" });
  assert.equal(calls.length, 1);
  assert.match(calls[0].url, /issues\/1\/comments$/);
});

test("runChatOps accepts a targeted apply only from the HawkOps App relay", async () => {
  const calls = [];
  const fetchImplementation = async (url, options) => {
    calls.push({ options, url });
    const isDispatch = url.endsWith(
      "/actions/workflows/renovate.yml/dispatches"
    );
    return {
      json: async () => ({ id: 1 }),
      ok: true,
      status: isDispatch ? 204 : 201,
      text: async () => ""
    };
  };
  const applyEvent = event({
    comment: {
      author_association: "NONE",
      body: "/hawk apply Cybrense-IT-Services/CBS_WorkSpace",
      user: { login: "hawkops-maintainer[bot]" }
    }
  });

  const result = await runChatOps({
    appToken: "app-token",
    dispatchToken: "workflow-token",
    event: applyEvent,
    fetchImplementation
  });

  assert.deepEqual(result, {
    repository: "Cybrense-IT-Services/CBS_WorkSpace",
    status: "apply-dispatched"
  });
  assert.equal(calls.length, 2);
  assert.match(calls[0].url, /actions\/workflows\/renovate\.yml\/dispatches$/);
  assert.deepEqual(JSON.parse(calls[0].options.body).inputs, {
    log_level: "info",
    mode: "apply",
    organization: "Cybrense-IT-Services",
    repositories: "Cybrense-IT-Services/CBS_WorkSpace"
  });
});

test("runChatOps cancels only active runs matching the target repository", async () => {
  const calls = [];
  const fetchImplementation = async (url, options = {}) => {
    calls.push({ options, url });
    const isRuns = url.includes("/actions/workflows/renovate.yml/runs");
    const body = isRuns
      ? {
          workflow_runs: [
            {
              display_title:
                "HawkOps - Cybrense-IT-Services - Cybrense-IT-Services/CBS_WorkSpace - apply",
              id: 77,
              status: "in_progress"
            },
            {
              display_title: "HawkOps - Other - repo - apply",
              id: 78,
              status: "in_progress"
            }
          ]
        }
      : {};
    return {
      ok: true,
      status: url.endsWith("/cancel") ? 202 : 200,
      text: async () => JSON.stringify(body)
    };
  };
  const result = await runChatOps({
    appToken: "app-token",
    dispatchToken: "workflow-token",
    event: event({
      comment: {
        author_association: "NONE",
        body: "/hawk cancel Cybrense-IT-Services/CBS_WorkSpace",
        user: { login: "hawkops-maintainer[bot]" }
      }
    }),
    fetchImplementation
  });

  assert.deepEqual(result, {
    cancelled: 1,
    repository: "Cybrense-IT-Services/CBS_WorkSpace",
    status: "cancel-completed"
  });
  assert.equal(
    calls.filter((call) => call.url.endsWith("/cancel")).length,
    1
  );
  assert.match(calls.find((call) => call.url.endsWith("/cancel")).url, /77/);
});

test("runChatOps refuses direct user attempts to relay an apply command", async () => {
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
      comment: {
        author_association: "OWNER",
        body: "/hawk apply Cybrense-IT-Services/CBS_WorkSpace",
        user: { login: "human-owner" }
      }
    }),
    fetchImplementation
  });

  assert.deepEqual(result, { status: "denied" });
  assert.equal(calls.length, 1);
  assert.equal(
    calls.some((call) => call.url.includes("/actions/workflows/")),
    false
  );
});

test("runChatOps dispatches a guarded rollback with repository-scoped inputs", async () => {
  const calls = [];
  const fetchImplementation = async (url, options) => {
    calls.push({ options, url });
    const isDispatch = url.endsWith(
      "/actions/workflows/rollback.yml/dispatches"
    );
    return {
      ok: true,
      status: isDispatch ? 204 : 201,
      text: async () => ""
    };
  };

  const result = await runChatOps({
    appToken: "app-token",
    dispatchToken: "workflow-token",
    event: event({
      comment: {
        author_association: "NONE",
        body: "/hawk rollback Cybrense-IT-Services/CBS_Mail#42",
        user: { login: "hawkops-maintainer[bot]" }
      }
    }),
    fetchImplementation
  });

  assert.deepEqual(result, {
    pullNumber: 42,
    repository: "Cybrense-IT-Services/CBS_Mail",
    status: "rollback-dispatched"
  });
  assert.match(calls[0].url, /actions\/workflows\/rollback\.yml\/dispatches$/);
  assert.deepEqual(JSON.parse(calls[0].options.body).inputs, {
    pull_number: "42",
    repository: "Cybrense-IT-Services/CBS_Mail",
    repository_name: "CBS_Mail"
  });
});

test("runChatOps dispatches remediation only through the trusted App relay", async () => {
  const calls = [];
  const fetchImplementation = async (url, options) => {
    calls.push({ options, url });
    const isDispatch = url.endsWith(
      "/actions/workflows/remediate.yml/dispatches"
    );
    return {
      ok: true,
      status: isDispatch ? 204 : 201,
      text: async () => ""
    };
  };

  const result = await runChatOps({
    appToken: "app-token",
    dispatchToken: "workflow-token",
    event: event({
      comment: {
        author_association: "NONE",
        body: "/hawk remediate Cybrense-IT-Services/CBS_Mail#7",
        user: { login: "hawkops-maintainer[bot]" }
      }
    }),
    fetchImplementation
  });

  assert.equal(result.status, "remediate-dispatched");
  assert.match(calls[0].url, /actions\/workflows\/remediate\.yml\/dispatches$/);
});
