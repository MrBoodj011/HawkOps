import assert from "node:assert/strict";
import test from "node:test";

import {
  checkedTaskMarkers,
  mergeCheckedTasks,
  migrateRepository,
  parseTargetRepositories,
  rebrandLegacyBody
} from "./migrate-dashboards.mjs";

test("checkedTaskMarkers reads approved dashboard tasks", () => {
  const markers = checkedTaskMarkers([
    " - [x] <!-- approve-branch=renovate/eslint-10 -->update eslint",
    " - [ ] <!-- approve-branch=renovate/typescript-7 -->update typescript",
    " - [X] <!-- unschedule-branch=renovate/motion -->replace motion"
  ].join("\n"));

  assert.deepEqual([...markers], [
    "approve-branch=renovate/eslint-10",
    "unschedule-branch=renovate/motion"
  ]);
});

test("mergeCheckedTasks preserves approvals in the HawkOps dashboard", () => {
  const legacy = [
    " - [x] <!-- approve-branch=renovate/eslint-10 -->update eslint",
    " - [x] <!-- approve-branch=renovate/typescript-7 -->update typescript"
  ].join("\n");
  const hawk = [
    " - [ ] <!-- approve-branch=renovate/eslint-10 -->update eslint",
    " - [ ] <!-- approve-branch=renovate/typescript-7 -->update typescript",
    " - [ ] <!-- approve-branch=renovate/prisma-7 -->update prisma"
  ].join("\n");

  assert.equal(
    mergeCheckedTasks(legacy, hawk),
    [
      " - [x] <!-- approve-branch=renovate/eslint-10 -->update eslint",
      " - [x] <!-- approve-branch=renovate/typescript-7 -->update typescript",
      " - [ ] <!-- approve-branch=renovate/prisma-7 -->update prisma"
    ].join("\n")
  );
});

test("rebrandLegacyBody updates the legacy identity", () => {
  assert.equal(
    rebrandLegacyBody(
      "Managed by Cybrense Maintainer at https://github.com/apps/cybrense-maintainer"
    ),
    "Managed by HawkOps at https://github.com/apps/hawkops-maintainer"
  );
});

test("parseTargetRepositories accepts only organization repositories", () => {
  assert.deepEqual(
    parseTargetRepositories(
      "CBS_WorkSpace, Cybrense-IT-Services/CBS_Mail, Other/example, HawkOps"
    ),
    [
      "Cybrense-IT-Services/CBS_WorkSpace",
      "Cybrense-IT-Services/CBS_Mail"
    ]
  );
});

test("migrateRepository merges approvals and closes the legacy duplicate", async () => {
  const calls = [];
  const client = {
    async paginate() {
      return [
        {
          number: 1,
          title: "Cybrense Maintainer Dashboard",
          body: " - [x] <!-- approve-branch=renovate/eslint-10 -->update eslint",
          labels: [
            { name: "cybrense-maintainer" },
            { name: "dependencies" }
          ]
        },
        {
          number: 3,
          title: "HawkOps Dependency Dashboard",
          body: " - [ ] <!-- approve-branch=renovate/eslint-10 -->update eslint",
          labels: [{ name: "dependencies" }, { name: "hawk" }]
        }
      ];
    },
    async request(path, options = {}) {
      calls.push({ path, options });
      if (path.endsWith("/labels/hawk")) {
        return { name: "hawk" };
      }
      return {};
    }
  };

  assert.deepEqual(
    await migrateRepository(client, "Cybrense-IT-Services/CBS_WorkSpace"),
    {
      repository: "Cybrense-IT-Services/CBS_WorkSpace",
      status: "merged",
      dashboard: 3,
      legacyDashboard: 1
    }
  );

  const hawkUpdate = calls.find((call) => call.path.endsWith("/issues/3"));
  assert.match(JSON.parse(hawkUpdate.options.body).body, /\[x\].*eslint-10/);

  const legacyUpdate = calls.find((call) => call.path.endsWith("/issues/1"));
  assert.deepEqual(JSON.parse(legacyUpdate.options.body), {
    title: "Migrated: Cybrense Maintainer Dashboard",
    state: "closed",
    state_reason: "completed",
    labels: ["dependencies"]
  });
});
