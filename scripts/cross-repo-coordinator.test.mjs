import assert from "node:assert/strict";
import test from "node:test";

import {
  buildCrossRepositoryRollout,
  decodeRolloutMarker,
  encodeRolloutMarker,
  reconcileRolloutCampaign,
  renderRolloutCampaign
} from "./cross-repo-coordinator.mjs";

test("cross-repository rollout orders providers before transitive consumers", () => {
  const rollout = buildCrossRepositoryRollout({
    changedPackages: ["shared-auth"],
    organization: "Example",
    repositories: [
      {
        name: "Example/auth",
        provides: ["shared-auth"]
      },
      {
        consumes: ["shared-auth"],
        name: "Example/api",
        provides: ["users-api"]
      },
      {
        consumes: ["users-api"],
        name: "Example/portal"
      }
    ],
    sourcePullNumber: 10,
    sourceRepository: "Example/auth"
  });

  assert.equal(rollout.blocked, false);
  assert.deepEqual(
    rollout.stages.map((stage) =>
      stage.repositories.map((entry) => entry.repository)
    ),
    [["Example/auth"], ["Example/api"], ["Example/portal"]]
  );
  assert.equal(rollout.stages[0].repositories[0].pullNumber, 10);
});

test("cross-repository rollout blocks cycles instead of inventing an order", () => {
  const rollout = buildCrossRepositoryRollout({
    changedPackages: ["contract-a"],
    organization: "Example",
    repositories: [
      {
        consumes: ["contract-b"],
        name: "Example/a",
        provides: ["contract-a"]
      },
      {
        consumes: ["contract-a"],
        name: "Example/b",
        provides: ["contract-b"]
      }
    ],
    sourceRepository: "Example/a"
  });

  assert.equal(rollout.blocked, true);
  assert.deepEqual(rollout.cycles, ["Example/a", "Example/b"]);
  assert.deepEqual(rollout.stages, []);
});

test("rollout marker is round-trippable and report exposes linked stages", () => {
  const campaign = {
    changedPackages: ["shared-auth"],
    id: "abc",
    organization: "Example",
    sourcePullNumber: 10,
    sourceRepository: "Example/auth",
    stages: [
      {
        index: 0,
        repositories: [
          {
            predecessorRepositories: [],
            pullNumber: 10,
            pullUrl: "https://github.com/Example/auth/pull/10",
            repository: "Example/auth",
            status: "merged"
          }
        ]
      }
    ],
    status: "completed",
    version: 1
  };
  const marker = encodeRolloutMarker(campaign);
  assert.deepEqual(decodeRolloutMarker(marker), campaign);
  assert.match(renderRolloutCampaign(campaign), /1\/1 repositories merged/);
  assert.match(renderRolloutCampaign(campaign), /Example\/auth\/pull\/10/);
});

test("reconciliation dispatches only the first incomplete rollout stage", async () => {
  const calls = [];
  const controlCalls = [];
  const responses = new Map([
    [
      "/repos/Example/auth/pulls/10",
      {
        html_url: "https://github.com/Example/auth/pull/10",
        merge_commit_sha: "merge-auth",
        merged_at: "2026-07-19T00:00:00Z",
        number: 10,
        state: "closed"
      }
    ],
    [
      "/repos/Example/auth/commits/merge-auth/check-runs?per_page=100",
      {
        check_runs: [
          {
            conclusion: "success",
            name: "CI",
            status: "completed"
          }
        ]
      }
    ],
    [
      "/repos/Example/auth/commits/merge-auth/status",
      { statuses: [] }
    ],
    ["/repos/Example/api/pulls?state=all&sort=updated&direction=desc&per_page=100&page=1", []],
    ["/repos/Example/portal/pulls?state=all&sort=updated&direction=desc&per_page=100&page=1", []],
    ["/repos/Example/HawkOps/issues/4", { number: 4 }]
  ]);
  const client = {
    async paginate(endpoint) {
      calls.push({ endpoint, method: "GET" });
      return responses.get(`${endpoint}&per_page=100&page=1`) || [];
    },
    async request(endpoint, options = {}) {
      calls.push({ endpoint, method: options.method || "GET", options });
      return responses.get(endpoint) || {};
    }
  };
  const controlClient = {
    async request(endpoint, options = {}) {
      controlCalls.push({
        endpoint,
        method: options.method || "GET",
        options
      });
      return responses.get(endpoint) || {};
    }
  };
  const campaign = {
    changedPackages: ["shared-auth"],
    id: "campaign",
    organization: "Example",
    stages: [
      {
        index: 0,
        repositories: [
          {
            predecessorRepositories: [],
            pullNumber: 10,
            repository: "Example/auth",
            status: "source"
          }
        ]
      },
      {
        index: 1,
        repositories: [
          {
            predecessorRepositories: ["Example/auth"],
            repository: "Example/api",
            status: "pending"
          }
        ]
      },
      {
        index: 2,
        repositories: [
          {
            predecessorRepositories: ["Example/api"],
            repository: "Example/portal",
            status: "pending"
          }
        ]
      }
    ],
    status: "active",
    version: 1
  };

  await reconcileRolloutCampaign({
    campaign,
    campaignIssue: {
      html_url: "https://github.com/Example/HawkOps/issues/4",
      number: 4
    },
    client,
    controlClient,
    maintainerRepository: "Example/HawkOps"
  });

  const dispatches = controlCalls.filter((call) =>
    call.endpoint.endsWith("/actions/workflows/renovate.yml/dispatches")
  );
  assert.equal(dispatches.length, 1);
  assert.equal(
    JSON.parse(dispatches[0].options.body).inputs.repositories,
    "Example/api"
  );
  assert.equal(
    calls.some((call) =>
      call.endpoint.endsWith("/actions/workflows/renovate.yml/dispatches")
    ),
    false
  );
  assert.equal(campaign.stages[2].repositories[0].status, "pending");
});

test("reconciliation blocks downstream dispatch when a merged predecessor failed", async () => {
  const calls = [];
  const responses = new Map([
    [
      "/repos/Example/auth/pulls/10",
      {
        html_url: "https://github.com/Example/auth/pull/10",
        merge_commit_sha: "merge-auth",
        merged_at: "2026-07-19T00:00:00Z",
        number: 10,
        state: "closed"
      }
    ],
    [
      "/repos/Example/auth/commits/merge-auth/check-runs?per_page=100",
      {
        check_runs: [
          {
            conclusion: "failure",
            name: "Deploy",
            status: "completed"
          }
        ]
      }
    ],
    [
      "/repos/Example/auth/commits/merge-auth/status",
      { statuses: [] }
    ],
    [
      "/repos/Example/api/pulls?state=all&sort=updated&direction=desc&per_page=100&page=1",
      []
    ]
  ]);
  const client = {
    async paginate(endpoint) {
      calls.push({ endpoint, method: "GET" });
      return responses.get(`${endpoint}&per_page=100&page=1`) || [];
    },
    async request(endpoint, options = {}) {
      calls.push({ endpoint, method: options.method || "GET", options });
      return responses.get(endpoint) || {};
    }
  };
  const campaign = {
    changedPackages: ["shared-auth"],
    id: "campaign-failed",
    organization: "Example",
    stages: [
      {
        index: 0,
        repositories: [
          {
            predecessorRepositories: [],
            pullNumber: 10,
            repository: "Example/auth",
            status: "source"
          }
        ]
      },
      {
        index: 1,
        repositories: [
          {
            predecessorRepositories: ["Example/auth"],
            repository: "Example/api",
            status: "pending"
          }
        ]
      }
    ],
    status: "active",
    version: 1
  };

  await reconcileRolloutCampaign({
    campaign,
    campaignIssue: {
      html_url: "https://github.com/Example/HawkOps/issues/5",
      number: 5
    },
    client,
    maintainerRepository: "Example/HawkOps"
  });

  assert.equal(campaign.status, "blocked");
  assert.match(campaign.blockedReason, /Deploy/);
  assert.equal(
    calls.some((call) =>
      call.endpoint.endsWith("/actions/workflows/renovate.yml/dispatches")
    ),
    false
  );
});
