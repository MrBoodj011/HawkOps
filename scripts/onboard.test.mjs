import assert from "node:assert/strict";
import test from "node:test";

import {
  GitHubClient,
  createCanaryWorkflow,
  createConfig,
  createRealtimeWorkflow,
  createRepositoryPolicy,
  selectRepositories
} from "./onboard.mjs";

test("createConfig uses the Cybrense preset for the primary organization", () => {
  assert.deepEqual(JSON.parse(createConfig("Cybrense-IT-Services")), {
    $schema: "https://docs.renovatebot.com/renovate-schema.json",
    description: ["Managed by HawkOps dependency automation"],
    extends: ["github>MrBoodj011/HawkOps"]
  });
});

test("createCanaryWorkflow is isolated, secret-free, and branch-scoped", () => {
  const workflow = createCanaryWorkflow();
  assert.match(workflow, /branches:\n\s+- "renovate\/\*\*"/);
  assert.match(workflow, /permissions:\n\s+contents: read/);
  assert.equal(
    workflow.match(/runs-on: \[self-hosted, linux, x64, hawkops\]/g)?.length,
    3
  );
  assert.doesNotMatch(workflow, /runs-on: ubuntu-latest/);
  assert.match(workflow, /persist-credentials: false/);
  assert.match(workflow, /--ignore-scripts/);
  assert.match(workflow, /sandbox:/);
  assert.match(workflow, /staging:\n\s+name: Staging quality gate\n\s+needs: sandbox/);
  assert.match(
    workflow,
    /production-gate:\n\s+name: Production promotion gate\n\s+needs: staging/
  );
  assert.match(workflow, /npm run build --if-present/);
  assert.match(workflow, /npm sbom --sbom-format spdx/);
  assert.match(workflow, /Enforce repository license policy/);
  assert.match(workflow, /hawk-sbom\.spdx\.json/);
  assert.doesNotMatch(workflow, /\$\{\{\s*secrets\./);
});

test("createRepositoryPolicy uses the balanced reviewed default", () => {
  assert.deepEqual(JSON.parse(createRepositoryPolicy()), {
    dashboardRequired: true,
    profile: "balanced",
    reviewers: [],
    securityReviewers: []
  });
});

test("createRealtimeWorkflow is instant, secret-scoped, and commit-pinned", () => {
  const workflow = createRealtimeWorkflow();
  assert.match(workflow, /issue_comment:/);
  assert.match(workflow, /pull_request_target:/);
  assert.match(workflow, /- closed/);
  assert.match(
    workflow,
    /runs-on: \[self-hosted, linux, x64, hawkops\]/
  );
  assert.doesNotMatch(workflow, /runs-on: ubuntu-latest/);
  assert.match(
    workflow,
    /uses: actions\/create-github-app-token@bcd2ba49218906704ab6c1aa796996da409d3eb1/
  );
  assert.match(workflow, /uses: actions\/checkout@9c091bb21b7c1c1d1991bb908d89e4e9dddfe3e0/);
  assert.match(workflow, /repository: MrBoodj011\/HawkOps/);
  assert.match(workflow, /ref: 3ee473f6f396cdd651868f9523a377904167a182/);
  assert.match(workflow, /token: \$\{\{ steps\.hawk-source-token\.outputs\.token \}\}/);
  assert.match(workflow, /uses: \.\/\.hawk-action/);
  assert.match(workflow, /vars\.HAWK_CLIENT_ID != ''/);
  assert.match(workflow, /client-id: \$\{\{ vars\.HAWK_CLIENT_ID \}\}/);
  assert.match(workflow, /private-key: \$\{\{ secrets\.HAWK_PRIVATE_KEY \}\}/);
  assert.match(workflow, /permissions:\n  contents: read/);
  assert.match(workflow, /never pull-request code/);
  assert.match(workflow, /persist-credentials: false/);
  assert.doesNotMatch(workflow, /app-id:/);
  assert.doesNotMatch(workflow, /HAWK_APP_ID/);
  assert.doesNotMatch(workflow, /uses: MrBoodj011\/HawkOps@/);
});

test("createRealtimeWorkflow rejects mutable action references", () => {
  assert.throws(
    () => createRealtimeWorkflow({ actionRef: "main" }),
    /immutable 40-character commit SHA/
  );
});

test("createConfig is self-contained for external organizations", () => {
  assert.deepEqual(JSON.parse(createConfig("Example")), {
    $schema: "https://docs.renovatebot.com/renovate-schema.json",
    description: ["Managed by HawkOps dependency automation"],
    extends: ["config:recommended"]
  });
});

test("createConfig supports a custom organization preset", () => {
  assert.deepEqual(JSON.parse(createConfig("Example", "Example/policy")), {
    $schema: "https://docs.renovatebot.com/renovate-schema.json",
    description: ["Managed by HawkOps dependency automation"],
    extends: ["github>Example/policy"]
  });
});

test("selectRepositories excludes forks, archives, profile, and bot repositories", () => {
  const owner = { login: "Example" };
  const repositories = [
    { name: "app", full_name: "Example/app", owner, archived: false, fork: false },
    { name: ".github", full_name: "Example/.github", owner, archived: false, fork: false },
    {
      name: "HawkOps",
      full_name: "Example/HawkOps",
      owner,
      archived: false,
      fork: false
    },
    {
      name: "cybrense-maintainer",
      full_name: "Example/cybrense-maintainer",
      owner,
      archived: false,
      fork: false
    },
    { name: "archive", full_name: "Example/archive", owner, archived: true, fork: false },
    { name: "fork", full_name: "Example/fork", owner, archived: false, fork: true },
    {
      name: "foreign",
      full_name: "Another/foreign",
      owner: { login: "Another" },
      archived: false,
      fork: false
    }
  ];

  assert.deepEqual(
    selectRepositories(repositories, "Example").map((repository) => repository.name),
    ["app"]
  );
});

test("GitHubClient follows pagination", async () => {
  const pages = [
    Array.from({ length: 100 }, (_, index) => ({ id: index })),
    [{ id: 100 }]
  ];
  const calls = [];
  const client = new GitHubClient("token", async (url) => {
    calls.push(url);
    const page = Number(new URL(url).searchParams.get("page"));
    return new Response(JSON.stringify(pages[page - 1]), {
      status: 200,
      headers: { "Content-Type": "application/json" }
    });
  });

  const values = await client.paginate("/orgs/Example/repos?type=all");
  assert.equal(values.length, 101);
  assert.equal(calls.length, 2);
});

test("GitHubClient retries transient read failures", async () => {
  const statuses = [504, 200];
  const delays = [];
  const client = new GitHubClient(
    "token",
    async () => {
      const status = statuses.shift();
      return new Response(status === 200 ? JSON.stringify({ ok: true }) : "", {
        status,
        headers: { "Content-Type": "application/json" }
      });
    },
    async (milliseconds) => delays.push(milliseconds)
  );

  assert.deepEqual(await client.request("/repos/Example/app"), { ok: true });
  assert.deepEqual(delays, [250]);
});
