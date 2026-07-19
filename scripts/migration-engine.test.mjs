import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import {
  applyMigrationRecipe,
  loadMigrationRecipes,
  migrationEngineContract,
  planMigrationRepair,
  validateMigrationConfiguration
} from "./migration-engine.mjs";

const ecosystems = [
  "typescript",
  "react-next",
  "eslint-config",
  "composer-php",
  "python",
  "docker",
  "github-actions",
  "database-schema"
];

function recipe(ecosystem, index) {
  return {
    categories: [ecosystem],
    ecosystem,
    id: `${ecosystem}-migration-${index}`,
    operations: [
      {
        expectedMatches: 1,
        file: `config/${ecosystem}.conf`,
        replacement: "new",
        search: "old",
        type: "replace-exact"
      }
    ],
    signals: [`${ecosystem} failed`],
    verification: []
  };
}

test("migration schema covers every requested ecosystem", () => {
  const value = validateMigrationConfiguration({
    recipes: ecosystems.map(recipe),
    version: 1
  });
  assert.deepEqual(
    value.recipes.map((entry) => entry.ecosystem),
    ecosystems
  );
  assert.deepEqual(
    migrationEngineContract.ecosystems.sort(),
    [...ecosystems].sort()
  );
});

test("migration schema rejects path traversal and arbitrary commands", () => {
  assert.throws(
    () =>
      validateMigrationConfiguration({
        recipes: [
          {
            ...recipe("python", 1),
            operations: [
              {
                expectedMatches: 1,
                file: "../outside.py",
                replacement: "new",
                search: "old",
                type: "replace-exact"
              }
            ]
          }
        ],
        version: 1
      }),
    /Unsafe migration target/
  );
  assert.throws(
    () =>
      validateMigrationConfiguration({
        recipes: [
          {
            ...recipe("docker", 1),
            operations: [
              {
                args: ["rm", "-rf"],
                command: "sh",
                file: "Dockerfile",
                type: "command"
              }
            ]
          }
        ],
        version: 1
      }),
    /unknown fields|unsupported operation/
  );
  assert.throws(
    () =>
      validateMigrationConfiguration({
        recipes: [
          {
            ...recipe("github-actions", 1),
            operations: [
              {
                expectedMatches: 1,
                file: ".git/config",
                replacement: "new",
                search: "old",
                type: "replace-exact"
              }
            ]
          }
        ],
        version: 1
      }),
    /Unsafe migration target/
  );
});

test("migration schema protects package manifests and prototype keys", () => {
  assert.throws(
    () =>
      validateMigrationConfiguration({
        recipes: [
          {
            ...recipe("react-next", 1),
            operations: [
              {
                file: "package.json",
                path: ["scripts", "build"],
                type: "json-delete"
              }
            ]
          }
        ],
        version: 1
      }),
    /Unsafe migration target/
  );
  assert.throws(
    () =>
      validateMigrationConfiguration({
        recipes: [
          {
            ...recipe("typescript", 1),
            operations: [
              {
                file: "tsconfig.json",
                path: ["__proto__", "polluted"],
                type: "json-set",
                value: true
              }
            ]
          }
        ],
        version: 1
      }),
    /unsafe JSON key/
  );
  assert.throws(
    () =>
      validateMigrationConfiguration({
        recipes: [
          {
            ...recipe("python", 2),
            operations: [
              {
                file: "config/python.json",
                path: ["tool", "mode"],
                type: "json-set"
              }
            ]
          }
        ],
        version: 1
      }),
    /JSON value is required/
  );
});

test("built-in TypeScript migration removes retired compiler options", async () => {
  const workspace = await fs.mkdtemp(path.join(os.tmpdir(), "hawk-migration-"));
  await fs.writeFile(
    path.join(workspace, "tsconfig.json"),
    `${JSON.stringify({
      compilerOptions: {
        importsNotUsedAsValues: "remove",
        preserveValueImports: true,
        strict: true
      }
    }, null, 2)}\n`
  );
  const planned = await planMigrationRepair({
    failure: {
      category: "typescript",
      message: "TS5102 importsNotUsedAsValues has been removed"
    },
    workspace
  });
  assert.equal(planned.id, "typescript-remove-retired-compiler-options");
  const applied = await applyMigrationRecipe({ recipe: planned, workspace });
  assert.equal(applied.changed, true);
  const document = JSON.parse(
    await fs.readFile(path.join(workspace, "tsconfig.json"), "utf8")
  );
  assert.equal(document.compilerOptions.strict, true);
  assert.equal("importsNotUsedAsValues" in document.compilerOptions, false);
  assert.equal("preserveValueImports" in document.compilerOptions, false);
});

test("repository recipe applies exact text and JSON operations", async () => {
  const workspace = await fs.mkdtemp(path.join(os.tmpdir(), "hawk-migration-"));
  await fs.mkdir(path.join(workspace, ".github"));
  await fs.mkdir(path.join(workspace, "config"));
  await fs.writeFile(
    path.join(workspace, "config", "python.json"),
    `${JSON.stringify({ tool: { mode: "legacy", remove: true } }, null, 2)}\n`
  );
  await fs.writeFile(path.join(workspace, "config", "Dockerfile"), "ENV PORT 3000\n");
  await fs.writeFile(
    path.join(workspace, ".github", "hawk-migrations.json"),
    `${JSON.stringify({
      recipes: [
        {
          categories: ["python"],
          ecosystem: "python",
          id: "python-config-v2",
          operations: [
            {
              file: "config/python.json",
              path: ["tool", "mode"],
              type: "json-set",
              value: "modern"
            },
            {
              file: "config/python.json",
              path: ["tool", "remove"],
              type: "json-delete"
            }
          ],
          signals: ["legacy mode"],
          verification: ["python-test"]
        },
        {
          categories: ["docker"],
          ecosystem: "docker",
          id: "docker-env-format",
          operations: [
            {
              expectedMatches: 1,
              file: "config/Dockerfile",
              replacement: "ENV PORT=3000",
              search: "ENV PORT 3000",
              type: "replace-exact"
            }
          ],
          signals: ["legacy env"],
          verification: ["dockerfile-validate"]
        }
      ],
      version: 1
    }, null, 2)}\n`
  );
  const loaded = await loadMigrationRecipes({ workspace });
  assert.equal(loaded.some((entry) => entry.id === "python-config-v2"), true);
  const planned = await planMigrationRepair({
    failure: { category: "python", message: "legacy mode failed" },
    workspace
  });
  const applied = await applyMigrationRecipe({ recipe: planned, workspace });
  assert.deepEqual(applied.files, ["config/python.json"]);
  const value = JSON.parse(
    await fs.readFile(path.join(workspace, "config", "python.json"), "utf8")
  );
  assert.deepEqual(value, { tool: { mode: "modern" } });
});

test("exact replacement refuses ambiguous files", async () => {
  const workspace = await fs.mkdtemp(path.join(os.tmpdir(), "hawk-migration-"));
  await fs.writeFile(path.join(workspace, "Dockerfile"), "old\nold\n");
  await assert.rejects(
    applyMigrationRecipe({
      recipe: {
        operations: [
          {
            expectedMatches: 1,
            file: "Dockerfile",
            replacement: "new",
            search: "old",
            type: "replace-exact"
          }
        ],
        verification: []
      },
      workspace
    }),
    /Expected 1 exact matches/
  );
});

test("migration engine refuses a parent directory link outside the workspace", async (t) => {
  const workspace = await fs.mkdtemp(path.join(os.tmpdir(), "hawk-migration-"));
  const outside = await fs.mkdtemp(path.join(os.tmpdir(), "hawk-outside-"));
  await fs.writeFile(path.join(outside, "settings.json"), '{"mode":"old"}\n');
  try {
    await fs.symlink(
      outside,
      path.join(workspace, "linked"),
      process.platform === "win32" ? "junction" : "dir"
    );
  } catch (error) {
    if (["EPERM", "EACCES", "ENOTSUP"].includes(error.code)) {
      t.skip(`Directory links are unavailable: ${error.code}`);
      return;
    }
    throw error;
  }
  await assert.rejects(
    applyMigrationRecipe({
      recipe: {
        operations: [
          {
            expectedMatches: 1,
            file: "linked/settings.json",
            replacement: "modern",
            search: "old",
            type: "replace-exact"
          }
        ],
        verification: []
      },
      workspace
    }),
    /resolves outside the workspace/
  );
  assert.equal(
    await fs.readFile(path.join(outside, "settings.json"), "utf8"),
    '{"mode":"old"}\n'
  );
});
