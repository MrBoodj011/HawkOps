import assert from "node:assert/strict";
import test from "node:test";

import {
  buildProjectMemory,
  inferAcceptedReviewers,
  inferConventions,
  inferTestCommands,
  loadProjectMemory,
  parseCodeOwners,
  summarizeProjectMemory
} from "./project-memory.mjs";

test("project memory learns only from merged pull requests and approved reviews", () => {
  const mergedPulls = [
    {
      labels: [{ name: "dependencies" }],
      merged_at: "2026-07-18T12:00:00Z",
      number: 7,
      title: "fix: preserve API compatibility",
      user: { login: "author" }
    },
    {
      merged_at: null,
      number: 8,
      title: "rejected experiment",
      user: { login: "author" }
    }
  ];
  const reviewsByPull = new Map([
    [
      7,
      [
        {
          state: "APPROVED",
          submitted_at: "2026-07-18T10:00:00Z",
          user: { login: "maintainer" }
        },
        {
          state: "COMMENTED",
          submitted_at: "2026-07-18T11:00:00Z",
          user: { login: "observer" }
        }
      ]
    ]
  ]);
  const memory = buildProjectMemory({
    codeowners: "* @platform/team\n/docs/ @writer",
    files: [
      ".editorconfig",
      "eslint.config.mjs",
      ".github/workflows/validate.yml"
    ],
    mergedPulls,
    packageJson: {
      scripts: {
        build: "vite build",
        lint: "eslint .",
        test: "node --test"
      }
    },
    repository: "Example/app",
    reviewsByPull
  });

  assert.equal(memory.mergedPullsAnalyzed, 1);
  assert.equal(memory.acceptedChanges[0].number, 7);
  assert.deepEqual(memory.reviewers, [
    { approvals: 1, login: "maintainer" }
  ]);
  assert.deepEqual(memory.testCommands, ["npm run lint", "npm run test"]);
  assert.deepEqual(memory.codeOwners, ["@platform/team", "@writer"]);
  assert.match(memory.conventions.join(","), /ESLint rules/);
});

test("project-memory inference is deterministic and bounded", () => {
  assert.deepEqual(
    inferTestCommands({
      composer: { scripts: { check: "phpstan", postInstall: "unsafe" } },
      packageJson: {
        scripts: {
          "test:`unsafe": "bad",
          test: "node --test",
          start: "node ."
        }
      }
    }),
    ["npm run test", "composer check"]
  );
  assert.deepEqual(
    inferConventions(["tsconfig.json", ".prettierrc", "src/index.ts"]),
    ["Prettier formatting", "TypeScript compiler rules"]
  );
  assert.deepEqual(parseCodeOwners("* invalid @valid-owner"), [
    "@valid-owner"
  ]);
  assert.deepEqual(
    inferAcceptedReviewers({
      mergedPulls: [{ merged_at: "now", number: 1, user: { login: "owner" } }],
      reviewsByPull: new Map([
        [
          1,
          [
            {
              state: "APPROVED",
              submitted_at: "1",
              user: { login: "owner" }
            },
            {
              state: "APPROVED",
              submitted_at: "2",
              user: { login: "hawk[bot]" }
            }
          ]
        ]
      ])
    }),
    []
  );
});

test("project memory loads GitHub-native repository context", async () => {
  const client = {
    async request(endpoint) {
      if (endpoint.includes("/pulls?state=closed")) {
        return [
          {
            merged_at: "2026-07-18T12:00:00Z",
            number: 3,
            title: "fix: accepted behavior",
            user: { login: "author" }
          }
        ];
      }
      if (endpoint.includes("/pulls/3/reviews")) {
        return [
          {
            state: "APPROVED",
            submitted_at: "2026-07-18T11:00:00Z",
            user: { login: "reviewer" }
          }
        ];
      }
      if (endpoint.includes("/git/trees/")) {
        return {
          tree: [
            { path: "package.json", type: "blob" },
            { path: ".editorconfig", type: "blob" }
          ]
        };
      }
      if (endpoint.includes("/contents/package.json")) {
        return {
          content: Buffer.from(
            JSON.stringify({ scripts: { test: "node --test" } })
          ).toString("base64"),
          encoding: "base64",
          type: "file"
        };
      }
      if (endpoint.includes("/contents/.github/CODEOWNERS")) {
        return {
          content: Buffer.from("* @reviewer").toString("base64"),
          encoding: "base64",
          type: "file"
        };
      }
      const error = new Error("not found");
      error.status = 404;
      throw error;
    }
  };

  const memory = await loadProjectMemory({
    client,
    repository: "Example/app"
  });
  assert.equal(memory.repository, "Example/app");
  assert.deepEqual(memory.testCommands, ["npm run test"]);
  assert.deepEqual(memory.reviewers, [{ approvals: 1, login: "reviewer" }]);
  assert.match(summarizeProjectMemory(memory).reviewers, /@reviewer/);
});
