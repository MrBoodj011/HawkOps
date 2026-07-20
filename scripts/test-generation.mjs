import crypto from "node:crypto";
import { constants as fsConstants } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";

const supportedSourcePattern = /\.(?:cjs|js|mjs)$/i;
const sourcePattern = /\.(?:cjs|cts|js|jsx|mjs|mts|ts|tsx)$/i;
const testPattern = /(?:^|\/)(?:__tests__|test|tests)(?:\/|$)|\.(?:spec|test)\.[^/]+$/i;

function normalizeRepositoryPath(value) {
  const normalized = String(value || "").replaceAll("\\", "/").trim();
  if (
    !normalized ||
    normalized.includes("\0") ||
    path.posix.isAbsolute(normalized) ||
    /^[A-Za-z]:\//.test(normalized)
  ) {
    throw new Error(`Unsafe repository path: ${String(value || "")}.`);
  }
  const clean = path.posix.normalize(normalized);
  if (clean === ".." || clean.startsWith("../")) {
    throw new Error(`Unsafe repository path: ${normalized}.`);
  }
  return clean.replace(/^\.\//, "");
}

function sourceStem(file) {
  return file.replace(/\.[^./]+$/, "");
}

function sourceBasename(file) {
  return path.posix.basename(sourceStem(file)).toLowerCase();
}

function hasLikelyCoverage(sourceFile, repositoryFiles) {
  const normalizedSource = normalizeRepositoryPath(sourceFile);
  const directory = path.posix.dirname(normalizedSource).toLowerCase();
  const basename = sourceBasename(normalizedSource);
  const hawkTest = generatedTestPath(normalizedSource).toLowerCase();
  return repositoryFiles.some((candidate) => {
    const file = normalizeRepositoryPath(candidate);
    if (file.toLowerCase() === hawkTest) {
      return true;
    }
    if (!testPattern.test(file)) {
      return false;
    }
    const lower = file.toLowerCase();
    const testDirectory = path.posix.dirname(lower);
    const testBasename = path.posix.basename(lower);
    const namedTest =
      testBasename.startsWith(`${basename}.test.`) ||
      testBasename.startsWith(`${basename}.spec.`) ||
      testBasename === `${basename}.test` ||
      testBasename === `${basename}.spec`;
    const colocatedTest = testDirectory === directory && namedTest;
    const groupedTest =
      /(?:^|\/)(?:__tests__|test|tests)(?:\/|$)/.test(testDirectory) &&
      (testBasename.startsWith(`${basename}.`) ||
        testBasename.startsWith(`${basename}-`) ||
        testBasename.startsWith(`${basename}_`));
    return colocatedTest || groupedTest;
  });
}

export function generatedTestPath(sourceFile) {
  const normalized = normalizeRepositoryPath(sourceFile);
  const basename = sourceBasename(normalized)
    .replace(/[^a-z0-9_.-]+/g, "-")
    .slice(0, 70);
  const digest = crypto
    .createHash("sha256")
    .update(normalized)
    .digest("hex")
    .slice(0, 12);
  return `hawk-tests/${basename || "module"}-${digest}.hawk.test.mjs`;
}

export function planTestGeneration({
  changedFiles = [],
  repositoryFiles = []
} = {}) {
  const files = [...new Set(repositoryFiles.map(normalizeRepositoryPath))];
  const repositorySet = new Set(files);
  const covered = [];
  const candidates = [];
  const unsupported = [];
  for (const entry of changedFiles) {
    const status = typeof entry === "string" ? "modified" : entry?.status;
    if (status === "removed") {
      continue;
    }
    const sourceFile = normalizeRepositoryPath(
      typeof entry === "string" ? entry : entry?.filename
    );
    if (!sourcePattern.test(sourceFile) || testPattern.test(sourceFile)) {
      continue;
    }
    if (!repositorySet.has(sourceFile)) {
      unsupported.push({
        reason: "The source file does not exist on the trusted base branch.",
        sourceFile
      });
      continue;
    }
    if (hasLikelyCoverage(sourceFile, files)) {
      covered.push(sourceFile);
      continue;
    }
    if (!supportedSourcePattern.test(sourceFile)) {
      unsupported.push({
        reason:
          "Safe standalone generation currently supports JavaScript, MJS, and CJS sources.",
        sourceFile
      });
      continue;
    }
    candidates.push({
      sourceFile,
      testFile: generatedTestPath(sourceFile)
    });
  }
  return {
    candidates,
    covered,
    enabled: candidates.length > 0,
    mode: "public-contract",
    required: candidates.length > 0,
    unsupported
  };
}

function addContract(contracts, name, type = null) {
  const cleanName = String(name || "").trim();
  if (!cleanName || cleanName === "type") {
    return;
  }
  const existing = contracts.find((contract) => contract.name === cleanName);
  if (!existing) {
    contracts.push({ name: cleanName, ...(type ? { type } : {}) });
  } else if (!existing.type && type) {
    existing.type = type;
  }
}

export function extractPublicContract(source) {
  const content = String(source || "");
  const contracts = [];
  let match;
  const declarationPattern =
    /\bexport\s+(?:async\s+)?(function|class)\s+([A-Za-z_$][\w$]*)/g;
  while ((match = declarationPattern.exec(content))) {
    addContract(contracts, match[2], "function");
  }
  const variablePattern =
    /\bexport\s+(?:declare\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?:=\s*([^;\n]+))?/g;
  while ((match = variablePattern.exec(content))) {
    const initializer = match[2] || "";
    addContract(
      contracts,
      match[1],
      /^(?:async\s*)?(?:function\b|\([^)]*\)\s*=>|[A-Za-z_$][\w$]*\s*=>)/.test(
        initializer.trim()
      )
        ? "function"
        : null
    );
  }
  const exportListPattern = /\bexport\s*\{([^}]+)\}(?:\s*from\s*["'][^"']+["'])?/g;
  while ((match = exportListPattern.exec(content))) {
    for (const item of match[1].split(",")) {
      const clean = item.trim().replace(/^type\s+/, "");
      if (!clean) {
        continue;
      }
      const parts = clean.split(/\s+as\s+/i).map((value) => value.trim());
      addContract(contracts, parts[1] || parts[0]);
    }
  }
  if (/\bexport\s+default\b/.test(content)) {
    addContract(
      contracts,
      "default",
      /\bexport\s+default\s+(?:async\s+)?(?:function|class)\b/.test(content)
        ? "function"
        : null
    );
  }
  const commonJsMemberPattern =
    /\b(?:module\.)?exports\.([A-Za-z_$][\w$]*)\s*=\s*([^;\n]+)/g;
  while ((match = commonJsMemberPattern.exec(content))) {
    addContract(
      contracts,
      match[1],
      /^(?:async\s*)?(?:function\b|\([^)]*\)\s*=>|[A-Za-z_$][\w$]*\s*=>)/.test(
        match[2].trim()
      )
        ? "function"
        : null
    );
  }
  const commonJsObjectPattern = /\bmodule\.exports\s*=\s*\{([^}]+)\}/g;
  while ((match = commonJsObjectPattern.exec(content))) {
    for (const item of match[1].split(",")) {
      const property = item
        .trim()
        .match(/^([A-Za-z_$][\w$]*)(?:\s*:|\s*$)/)?.[1];
      addContract(contracts, property);
    }
  }
  if (
    /\bmodule\.exports\s*=\s*(?:async\s*)?(?:function|class|\([^)]*\)\s*=>|[A-Za-z_$][\w$]*\s*=>)/.test(
      content
    )
  ) {
    addContract(contracts, "default", "function");
  }
  return contracts.sort((left, right) => left.name.localeCompare(right.name));
}

export function renderCharacterizationTest({
  contracts,
  sourceFile,
  testFile
}) {
  const relativeSource = path.posix.relative(
    path.posix.dirname(normalizeRepositoryPath(testFile)),
    normalizeRepositoryPath(sourceFile)
  );
  const importPath = relativeSource.startsWith(".")
    ? relativeSource
    : `./${relativeSource}`;
  const serializedContracts = JSON.stringify(contracts);
  return `// Generated by HawkOps. Review before merging; do not edit manually.
import assert from "node:assert/strict";
import test from "node:test";

const expected = ${serializedContracts};
const sourceUrl = new URL(${JSON.stringify(importPath)}, import.meta.url);

test(${JSON.stringify(`HawkOps preserves the public contract of ${sourceFile}`)}, async () => {
  const subject = await import(sourceUrl.href);
  for (const contract of expected) {
    const direct = Object.prototype.hasOwnProperty.call(subject, contract.name);
    const fromDefault =
      subject.default != null &&
      (typeof subject.default === "object" || typeof subject.default === "function") &&
      Object.prototype.hasOwnProperty.call(subject.default, contract.name);
    const exists = contract.name === "default" ? direct : direct || fromDefault;
    assert.equal(exists, true, \`Missing public export: \${contract.name}\`);
    if (contract.type) {
      const value =
        contract.name === "default"
          ? subject.default
          : direct
            ? subject[contract.name]
            : subject.default[contract.name];
      assert.equal(
        typeof value,
        contract.type,
        \`Changed type for public export: \${contract.name}\`
      );
    }
  }
});
`;
}

function resolveInside(workspace, repositoryPath) {
  const normalized = normalizeRepositoryPath(repositoryPath);
  const root = path.resolve(workspace);
  const resolved = path.resolve(root, ...normalized.split("/"));
  if (resolved !== root && !resolved.startsWith(`${root}${path.sep}`)) {
    throw new Error(`Repository path escapes the workspace: ${normalized}.`);
  }
  return { normalized, resolved, root };
}

async function ensureSafeDirectory(workspace, directory) {
  const target = resolveInside(workspace, directory);
  try {
    const stat = await fs.lstat(target.resolved);
    if (stat.isSymbolicLink() || !stat.isDirectory()) {
      throw new Error(`HawkOps refuses an unsafe generated-test directory: ${directory}.`);
    }
  } catch (error) {
    if (error.code !== "ENOENT") {
      throw error;
    }
    await fs.mkdir(target.resolved, { recursive: true });
  }
}

async function readSafeRegularFile(source) {
  const noFollow = fsConstants.O_NOFOLLOW || 0;
  let handle;
  try {
    handle = await fs.open(source.resolved, fsConstants.O_RDONLY | noFollow);
    const stat = await handle.stat();
    if (!stat.isFile()) {
      throw new Error(
        `HawkOps refuses an unsafe characterization source: ${source.normalized}.`
      );
    }
    return await handle.readFile("utf8");
  } catch (error) {
    if (["ELOOP", "EMLINK"].includes(error.code)) {
      throw new Error(
        `HawkOps refuses a symbolic-link characterization source: ${source.normalized}.`
      );
    }
    throw error;
  } finally {
    await handle?.close();
  }
}

export async function generateCharacterizationTests({
  testGeneration,
  workspace
}) {
  const candidates = testGeneration?.candidates || [];
  if (!testGeneration?.enabled || candidates.length === 0) {
    return {
      generated: [],
      mode: "public-contract",
      skipped: testGeneration?.unsupported || []
    };
  }
  await ensureSafeDirectory(workspace, "hawk-tests");
  const generated = [];
  const skipped = [...(testGeneration.unsupported || [])];
  for (const candidate of candidates) {
    const source = resolveInside(workspace, candidate.sourceFile);
    const expectedTestFile = generatedTestPath(source.normalized);
    if (normalizeRepositoryPath(candidate.testFile) !== expectedTestFile) {
      throw new Error(
        `Generated test path does not match HawkOps's deterministic plan for ${source.normalized}.`
      );
    }
    const destination = resolveInside(workspace, expectedTestFile);
    const content = await readSafeRegularFile(source);
    const contracts = extractPublicContract(content);
    await fs.writeFile(
      destination.resolved,
      renderCharacterizationTest({
        contracts,
        sourceFile: source.normalized,
        testFile: expectedTestFile
      }),
      { flag: "wx" }
    );
    generated.push({
      contractCount: contracts.length,
      sourceFile: source.normalized,
      testFile: expectedTestFile
    });
  }
  if (testGeneration.required && generated.length !== candidates.length) {
    throw new Error("HawkOps could not generate every required characterization test.");
  }
  return {
    generated,
    mode: "public-contract",
    skipped
  };
}
