import { constants as fsConstants } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";

const configurationPath = ".github/hawk-migrations.json";
const ecosystems = new Set([
  "composer-php",
  "database-schema",
  "docker",
  "eslint-config",
  "github-actions",
  "python",
  "react-next",
  "typescript"
]);
const operationTypes = new Set([
  "json-delete",
  "json-set",
  "replace-exact"
]);
const verificationIds = new Set([
  "composer-test",
  "composer-validate",
  "database-validate",
  "dockerfile-validate",
  "github-actions-validate",
  "npm-build",
  "npm-check",
  "npm-test",
  "python-test"
]);
const blockedTargets = new Set([
  configurationPath,
  "composer.json",
  "composer.lock",
  "package-lock.json",
  "package.json",
  "npm-shrinkwrap.json"
]);
const dangerousKeys = new Set(["__proto__", "constructor", "prototype"]);
const maximumConfigurationBytes = 256_000;
const maximumFileBytes = 2_000_000;

const builtInRecipes = [
  {
    categories: ["typescript"],
    ecosystem: "typescript",
    id: "typescript-remove-retired-compiler-options",
    operations: [
      {
        file: "tsconfig.json",
        path: ["compilerOptions", "importsNotUsedAsValues"],
        required: false,
        type: "json-delete"
      },
      {
        file: "tsconfig.json",
        path: ["compilerOptions", "preserveValueImports"],
        required: false,
        type: "json-delete"
      }
    ],
    signals: ["importsNotUsedAsValues", "preserveValueImports"],
    source: "built-in",
    verification: []
  }
];

function normalizeRepositoryPath(value) {
  const normalized = String(value || "").replaceAll("\\", "/").trim();
  if (
    !normalized ||
    normalized.includes("\0") ||
    path.posix.isAbsolute(normalized) ||
    /^[A-Za-z]:\//.test(normalized)
  ) {
    throw new Error(`Unsafe migration path: ${String(value || "")}.`);
  }
  const clean = path.posix.normalize(normalized).replace(/^\.\//, "");
  if (
    clean === ".." ||
    clean.startsWith("../") ||
    !/^[A-Za-z0-9@._+/-]+$/.test(clean) ||
    clean.split("/").some((segment) => segment.toLowerCase() === ".git") ||
    blockedTargets.has(clean)
  ) {
    throw new Error(`Unsafe migration target: ${clean}.`);
  }
  return clean;
}

function resolveInside(workspace, repositoryPath) {
  const normalized = normalizeRepositoryPath(repositoryPath);
  const root = path.resolve(workspace);
  const resolved = path.resolve(root, ...normalized.split("/"));
  if (resolved !== root && !resolved.startsWith(`${root}${path.sep}`)) {
    throw new Error(`Migration path escapes the workspace: ${normalized}.`);
  }
  return { normalized, resolved, root };
}

function assertObject(value, label) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`${label} must be an object.`);
  }
}

function assertKnownKeys(value, allowed, label) {
  const unknown = Object.keys(value).filter((key) => !allowed.has(key));
  if (unknown.length) {
    throw new Error(`${label} contains unknown fields: ${unknown.join(", ")}.`);
  }
}

function validateStringArray(value, label, { maximum = 12, required = true } = {}) {
  if (
    !Array.isArray(value) ||
    (required && value.length === 0) ||
    value.length > maximum ||
    value.some(
      (entry) =>
        typeof entry !== "string" ||
        entry.length === 0 ||
        entry.length > 500 ||
        entry.includes("\0")
    )
  ) {
    throw new Error(`${label} must contain 1-${maximum} bounded strings.`);
  }
  return [...new Set(value)];
}

function validateJsonPath(value, label) {
  const keys = validateStringArray(value, label, { maximum: 12 });
  if (
    keys.some(
      (key) =>
        dangerousKeys.has(key) ||
        !/^[A-Za-z0-9@._:/-]+$/.test(key)
    )
  ) {
    throw new Error(`${label} contains an unsafe JSON key.`);
  }
  return keys;
}

function validateOperation(operation, recipeId, index) {
  const label = `Migration recipe ${recipeId} operation ${index + 1}`;
  assertObject(operation, label);
  assertKnownKeys(
    operation,
    new Set([
      "expectedMatches",
      "file",
      "path",
      "replacement",
      "required",
      "search",
      "type",
      "value"
    ]),
    label
  );
  if (!operationTypes.has(operation.type)) {
    throw new Error(`${label} uses an unsupported operation.`);
  }
  const normalized = {
    ...operation,
    file: normalizeRepositoryPath(operation.file)
  };
  if (operation.type === "replace-exact") {
    if (
      typeof operation.search !== "string" ||
      !operation.search ||
      operation.search.length > 20_000 ||
      typeof operation.replacement !== "string" ||
      operation.replacement.length > 20_000 ||
      !Number.isInteger(operation.expectedMatches) ||
      operation.expectedMatches < 1 ||
      operation.expectedMatches > 20
    ) {
      throw new Error(`${label} has an unsafe exact replacement.`);
    }
  } else {
    normalized.path = validateJsonPath(operation.path, `${label} path`);
    if (
      operation.required != null &&
      typeof operation.required !== "boolean"
    ) {
      throw new Error(`${label} required must be boolean.`);
    }
    if (operation.type === "json-set") {
      if (!Object.prototype.hasOwnProperty.call(operation, "value")) {
        throw new Error(`${label} JSON value is required.`);
      }
      const serialized = JSON.stringify(operation.value);
      if (serialized == null || serialized.length > 20_000) {
        throw new Error(`${label} JSON value is invalid or too large.`);
      }
    }
  }
  return normalized;
}

export function validateMigrationConfiguration(value) {
  assertObject(value, "Migration configuration");
  assertKnownKeys(
    value,
    new Set(["recipes", "version"]),
    "Migration configuration"
  );
  if (value.version !== 1 || !Array.isArray(value.recipes) || value.recipes.length > 50) {
    throw new Error("Migration configuration must use version 1 and at most 50 recipes.");
  }
  const identifiers = new Set();
  const recipes = value.recipes.map((recipe, recipeIndex) => {
    const label = `Migration recipe ${recipeIndex + 1}`;
    assertObject(recipe, label);
    assertKnownKeys(
      recipe,
      new Set([
        "categories",
        "ecosystem",
        "id",
        "operations",
        "signals",
        "verification"
      ]),
      label
    );
    if (
      typeof recipe.id !== "string" ||
      !/^[a-z0-9][a-z0-9._-]{0,79}$/.test(recipe.id) ||
      identifiers.has(recipe.id)
    ) {
      throw new Error(`${label} has an invalid or duplicate id.`);
    }
    identifiers.add(recipe.id);
    if (!ecosystems.has(recipe.ecosystem)) {
      throw new Error(`${label} has an unsupported ecosystem.`);
    }
    if (
      !Array.isArray(recipe.operations) ||
      recipe.operations.length === 0 ||
      recipe.operations.length > 30
    ) {
      throw new Error(`${label} must contain 1-30 guarded operations.`);
    }
    const categories = validateStringArray(
      recipe.categories,
      `${label} categories`,
      { maximum: 8 }
    );
    if (categories.some((category) => !ecosystems.has(category))) {
      throw new Error(`${label} contains an unsupported failure category.`);
    }
    const verification = validateStringArray(
      recipe.verification || [],
      `${label} verification`,
      { maximum: 12, required: false }
    );
    if (verification.some((entry) => !verificationIds.has(entry))) {
      throw new Error(`${label} requests an unsupported verification.`);
    }
    return {
      ...recipe,
      categories,
      operations: recipe.operations.map((operation, operationIndex) =>
        validateOperation(operation, recipe.id, operationIndex)
      ),
      signals: validateStringArray(recipe.signals, `${label} signals`, {
        maximum: 12
      }),
      source: "repository",
      verification
    };
  });
  return { recipes, version: 1 };
}

function insideRealRoot(root, target) {
  const normalize = (value) =>
    process.platform === "win32" ? value.toLowerCase() : value;
  const normalizedRoot = normalize(root);
  const normalizedTarget = normalize(target);
  return (
    normalizedTarget === normalizedRoot ||
    normalizedTarget.startsWith(`${normalizedRoot}${path.sep}`)
  );
}

async function resolveRealTarget(target) {
  const [realRoot, realTarget] = await Promise.all([
    fs.realpath(target.root),
    fs.realpath(target.resolved)
  ]);
  if (!insideRealRoot(realRoot, realTarget)) {
    throw new Error(
      `Migration path resolves outside the workspace: ${target.normalized}.`
    );
  }
  return realTarget;
}

async function readSafeFile(target, maximumBytes = maximumFileBytes) {
  const noFollow = process.platform === "win32" ? 0 : fsConstants.O_NOFOLLOW || 0;
  let handle;
  try {
    const realTarget = await resolveRealTarget(target);
    const pathStat = await fs.lstat(realTarget);
    if (pathStat.isSymbolicLink() || !pathStat.isFile()) {
      throw new Error(`Unsafe migration file: ${target.normalized}.`);
    }
    handle = await fs.open(realTarget, fsConstants.O_RDONLY | noFollow);
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > maximumBytes) {
      throw new Error(`Unsafe or oversized migration file: ${target.normalized}.`);
    }
    return await handle.readFile("utf8");
  } catch (error) {
    if (["ELOOP", "EMLINK"].includes(error.code)) {
      throw new Error(`Migration file is a symbolic link: ${target.normalized}.`);
    }
    throw error;
  } finally {
    await handle?.close();
  }
}

async function writeSafeFile(target, content) {
  const noFollow = process.platform === "win32" ? 0 : fsConstants.O_NOFOLLOW || 0;
  let handle;
  try {
    const realTarget = await resolveRealTarget(target);
    const pathStat = await fs.lstat(realTarget);
    if (pathStat.isSymbolicLink() || !pathStat.isFile()) {
      throw new Error(`Unsafe migration destination: ${target.normalized}.`);
    }
    handle = await fs.open(
      realTarget,
      fsConstants.O_RDWR | noFollow
    );
    const stat = await handle.stat();
    if (!stat.isFile()) {
      throw new Error(`Unsafe migration destination: ${target.normalized}.`);
    }
    await handle.truncate(0);
    await handle.writeFile(content, "utf8");
  } catch (error) {
    if (["ELOOP", "EMLINK"].includes(error.code)) {
      throw new Error(
        `Migration destination is a symbolic link: ${target.normalized}.`
      );
    }
    throw error;
  } finally {
    await handle?.close();
  }
}

export async function loadMigrationRecipes({ workspace }) {
  const configTarget = {
    normalized: configurationPath,
    resolved: path.join(path.resolve(workspace), ".github", "hawk-migrations.json"),
    root: path.resolve(workspace)
  };
  let configured = [];
  try {
    const source = await readSafeFile(configTarget, maximumConfigurationBytes);
    configured = validateMigrationConfiguration(JSON.parse(source)).recipes;
  } catch (error) {
    if (error.code !== "ENOENT") {
      throw error;
    }
  }
  return [...builtInRecipes.map((recipe) => structuredClone(recipe)), ...configured];
}

function recipeMatches(recipe, failure) {
  const message = String(failure.message || "").toLowerCase();
  return (
    recipe.categories.includes(failure.category) &&
    recipe.signals.some((signal) => message.includes(signal.toLowerCase()))
  );
}

export async function planMigrationRepair({
  failure,
  usedRecipeIds = [],
  workspace
}) {
  const excluded = new Set(usedRecipeIds);
  const recipes = await loadMigrationRecipes({ workspace });
  const recipe = recipes.find(
    (candidate) =>
      !excluded.has(candidate.id) && recipeMatches(candidate, failure)
  );
  if (!recipe) {
    return null;
  }
  return {
    ...recipe,
    files: [...new Set(recipe.operations.map((operation) => operation.file))]
  };
}

function countOccurrences(content, search) {
  let count = 0;
  let index = 0;
  while ((index = content.indexOf(search, index)) !== -1) {
    count += 1;
    index += search.length;
  }
  return count;
}

function getJsonParent(document, keys, { create = false } = {}) {
  let current = document;
  for (const key of keys.slice(0, -1)) {
    if (
      current == null ||
      typeof current !== "object" ||
      Array.isArray(current)
    ) {
      return null;
    }
    if (!Object.prototype.hasOwnProperty.call(current, key)) {
      if (!create) {
        return null;
      }
      current[key] = {};
    }
    current = current[key];
  }
  return current;
}

function applyOperation(content, operation) {
  if (operation.type === "replace-exact") {
    const matches = countOccurrences(content, operation.search);
    if (matches !== operation.expectedMatches) {
      throw new Error(
        `Expected ${operation.expectedMatches} exact matches in ${operation.file}, found ${matches}.`
      );
    }
    return {
      changed: operation.search !== operation.replacement,
      content: content.split(operation.search).join(operation.replacement)
    };
  }

  const document = JSON.parse(content);
  const parent = getJsonParent(document, operation.path, {
    create: operation.type === "json-set" && operation.required === false
  });
  const key = operation.path.at(-1);
  if (!parent || typeof parent !== "object" || Array.isArray(parent)) {
    if (operation.required === false) {
      return { changed: false, content };
    }
    throw new Error(
      `JSON path ${operation.path.join(".")} does not exist in ${operation.file}.`
    );
  }
  const exists = Object.prototype.hasOwnProperty.call(parent, key);
  if (operation.type === "json-delete") {
    if (!exists) {
      if (operation.required === false) {
        return { changed: false, content };
      }
      throw new Error(
        `JSON path ${operation.path.join(".")} does not exist in ${operation.file}.`
      );
    }
    delete parent[key];
  } else {
    if (!exists && operation.required !== false) {
      throw new Error(
        `JSON path ${operation.path.join(".")} does not exist in ${operation.file}.`
      );
    }
    if (exists && JSON.stringify(parent[key]) === JSON.stringify(operation.value)) {
      return { changed: false, content };
    }
    parent[key] = structuredClone(operation.value);
  }
  const indentation = content.match(/^[\t ]+(?=")/m)?.[0] || "  ";
  return {
    changed: true,
    content: `${JSON.stringify(document, null, indentation)}\n`
  };
}

export async function applyMigrationRecipe({ recipe, workspace }) {
  const files = new Map();
  for (const operation of recipe.operations || []) {
    const target = resolveInside(workspace, operation.file);
    if (!files.has(target.normalized)) {
      files.set(target.normalized, {
        content: await readSafeFile(target),
        original: null,
        target
      });
      files.get(target.normalized).original = files.get(target.normalized).content;
    }
    const file = files.get(target.normalized);
    const result = applyOperation(file.content, operation);
    file.content = result.content;
  }
  const changedFiles = [...files.values()].filter(
    (file) => file.content !== file.original
  );
  if (changedFiles.length === 0) {
    return {
      changed: false,
      files: [],
      operations: 0,
      verification: recipe.verification || []
    };
  }

  const written = [];
  try {
    for (const file of changedFiles) {
      written.push(file);
      await writeSafeFile(file.target, file.content);
    }
  } catch (error) {
    for (const file of written.reverse()) {
      await writeSafeFile(file.target, file.original);
    }
    throw error;
  }
  return {
    changed: true,
    files: changedFiles.map((file) => file.target.normalized),
    operations: recipe.operations.length,
    verification: recipe.verification || []
  };
}

export const migrationEngineContract = Object.freeze({
  configurationPath,
  ecosystems: [...ecosystems],
  maximumAttempts: 3,
  operations: [...operationTypes],
  verification: [...verificationIds]
});
