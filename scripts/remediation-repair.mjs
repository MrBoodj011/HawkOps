import { constants as fsConstants } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";

const safeExtensions = new Set([
  ".cjs",
  ".css",
  ".cs",
  ".cts",
  ".go",
  ".java",
  ".js",
  ".json",
  ".jsonc",
  ".jsx",
  ".kt",
  ".kts",
  ".less",
  ".mjs",
  ".mts",
  ".php",
  ".rb",
  ".rs",
  ".scss",
  ".svelte",
  ".ts",
  ".tsx",
  ".vue"
]);
const protectedNames = new Set([
  ".env",
  "composer.json",
  "composer.lock",
  "npm-shrinkwrap.json",
  "package-lock.json",
  "package.json",
  "pnpm-lock.yaml",
  "yarn.lock"
]);
const protectedSegments = new Set([
  ".git",
  ".github",
  ".hawk",
  "build",
  "coverage",
  "dist",
  "node_modules",
  "vendor"
]);

function bounded(value, limit = 1_000) {
  return String(value || "").replace(/\u0000/g, "").slice(0, limit);
}

function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function normalizeDiagnosticPath(filename, workspace) {
  const raw = String(filename || "")
    .trim()
    .replace(/^["']|["']$/g, "");
  if (!raw) {
    return null;
  }
  const absolute = path.isAbsolute(raw)
    ? path.resolve(raw)
    : path.resolve(workspace, raw);
  const relative = path.relative(path.resolve(workspace), absolute);
  if (
    !relative ||
    relative === "." ||
    relative.startsWith("..") ||
    path.isAbsolute(relative)
  ) {
    return null;
  }
  return relative.replaceAll("\\", "/");
}

export function isSafeRepairPath(filename) {
  const normalized = String(filename || "").replaceAll("\\", "/");
  const segments = normalized.split("/").filter(Boolean);
  const basename = segments.at(-1)?.toLowerCase() || "";
  return Boolean(
    normalized &&
      !normalized.startsWith("/") &&
      !normalized.includes("\u0000") &&
      /^[A-Za-z0-9_@+./() -]+$/.test(normalized) &&
      !segments.includes("..") &&
      !segments.some((segment) =>
        protectedSegments.has(segment.toLowerCase())
      ) &&
      !protectedNames.has(basename) &&
      !basename.startsWith(".env.") &&
      safeExtensions.has(path.extname(basename))
  );
}

function addDiagnostic(diagnostics, value, workspace) {
  const filename = normalizeDiagnosticPath(value.file, workspace);
  const line = Number(value.line);
  const column = Number(value.column || 1);
  if (
    !filename ||
    !isSafeRepairPath(filename) ||
    !Number.isInteger(line) ||
    line < 1 ||
    !Number.isInteger(column) ||
    column < 1
  ) {
    return null;
  }
  const diagnostic = {
    code: bounded(value.code, 80),
    column,
    file: filename,
    line,
    message: bounded(value.message, 2_000),
    source: value.source || "compiler"
  };
  diagnostics.push(diagnostic);
  return diagnostic;
}

function diagnosticSource(filename, code = "") {
  const extension = path.extname(String(filename || "")).toLowerCase();
  if (extension === ".php") return "php";
  if (extension === ".java") return "java";
  if (extension === ".cs") return "csharp";
  if (extension === ".go") return "go";
  if (extension === ".rs") return "rust";
  if (extension === ".rb") return "ruby";
  if ([".kt", ".kts"].includes(extension)) return "kotlin";
  if ([".ts", ".tsx", ".mts", ".cts"].includes(extension) || /^TS\d+$/i.test(code)) {
    return "typescript";
  }
  return "compiler";
}

export function parseFailureDiagnostics(output, workspace) {
  const diagnostics = [];
  let eslintFile = null;
  let lastDiagnostic = null;
  let pendingCompilerMessage = null;
  for (const rawLine of String(output || "").split(/\r?\n/)) {
    const line = rawLine.replace(/\u001b\[[0-9;]*m/g, "");
    const rustError = line.match(/^\s*error(?:\[([A-Z]\d+)\])?:\s*(.+)$/i);
    if (rustError) {
      pendingCompilerMessage = {
        code: rustError[1] || "",
        message: rustError[2],
        source: "rust"
      };
      continue;
    }
    const rustLocation = line.match(
      /^\s*-->\s*((?:[A-Za-z]:)?[^\r\n]+?\.rs):(\d+):(\d+)\s*$/
    );
    if (rustLocation && pendingCompilerMessage) {
      lastDiagnostic = addDiagnostic(
        diagnostics,
        {
          ...pendingCompilerMessage,
          column: rustLocation[3],
          file: rustLocation[1],
          line: rustLocation[2]
        },
        workspace
      );
      pendingCompilerMessage = null;
      continue;
    }
    const suggestion = line.match(
      /^\s*(?:help|suggestion|note):\s*(.+(?:similar name|did you mean|perhaps you meant).*)$/i
    );
    if (suggestion && lastDiagnostic) {
      lastDiagnostic.message = bounded(
        `${lastDiagnostic.message}. ${suggestion[1]}`,
        2_000
      );
      continue;
    }
    const kotlin = line.match(
      /^\s*(?:e:?\s*)?((?:[A-Za-z]:)?[^\r\n]+?\.kts?):\s*\((\d+),\s*(\d+)\):\s*(.+)$/i
    );
    if (kotlin) {
      lastDiagnostic = addDiagnostic(
        diagnostics,
        {
          column: kotlin[3],
          file: kotlin[1],
          line: kotlin[2],
          message: kotlin[4],
          source: "kotlin"
        },
        workspace
      );
      continue;
    }
    const typescript = line.match(
      /^(.+?\.(?:[cm]?[jt]sx?|php|vue|svelte|jsonc?|java|cs|go|rs|rb|kts?))\((\d+),(\d+)\):\s*(?:error|warning)\s*([A-Z]{1,4}\d+)?\s*:?\s*(.+)$/i
    );
    if (typescript) {
      lastDiagnostic = addDiagnostic(
        diagnostics,
        {
          code: typescript[4],
          column: typescript[3],
          file: typescript[1],
          line: typescript[2],
          message: typescript[5],
          source: diagnosticSource(typescript[1], typescript[4])
        },
        workspace
      );
      continue;
    }
    const colon = line.match(
      /^((?:[A-Za-z]:)?[^:\r\n]+?\.(?:[cm]?[jt]sx?|php|vue|svelte|jsonc?|java|cs|go|rs|rb|kts?)):(\d+):(\d+)\s*(?:[-:]\s*)?(?:error|warning)?\s*([A-Z]{1,4}\d+)?\s*:?\s*(.+)$/i
    );
    if (colon) {
      lastDiagnostic = addDiagnostic(
        diagnostics,
        {
          code: colon[4],
          column: colon[3],
          file: colon[1],
          line: colon[2],
          message: colon[5],
          source: diagnosticSource(colon[1], colon[4])
        },
        workspace
      );
      continue;
    }
    const lineOnly = line.match(
      /^((?:[A-Za-z]:)?[^:\r\n]+?\.(?:java|cs|go|rs|rb|kts?)):(\d+)(?::in `[^']+')?:\s*(?:error:?\s*)?(.+)$/i
    );
    if (lineOnly) {
      lastDiagnostic = addDiagnostic(
        diagnostics,
        {
          column: 1,
          file: lineOnly[1],
          line: lineOnly[2],
          message: lineOnly[3],
          source: diagnosticSource(lineOnly[1])
        },
        workspace
      );
      continue;
    }
    const possibleFile = normalizeDiagnosticPath(line, workspace);
    if (possibleFile && isSafeRepairPath(possibleFile)) {
      eslintFile = possibleFile;
      continue;
    }
    const eslint = line.match(
      /^\s*(\d+):(\d+)\s+(error|warning)\s+(.+?)(?:\s{2,}([@A-Za-z0-9_./-]+))?\s*$/i
    );
    if (eslint && eslintFile) {
      lastDiagnostic = addDiagnostic(
        diagnostics,
        {
          code: eslint[5],
          column: eslint[2],
          file: eslintFile,
          line: eslint[1],
          message: eslint[4],
          source: "eslint"
        },
        workspace
      );
    }
  }
  return [
    ...new Map(
      diagnostics.map((entry) => [
        [
          entry.file,
          entry.line,
          entry.column,
          entry.code,
          entry.message
        ].join(":"),
        entry
      ])
    ).values()
  ];
}

function replaceSuggestedProperty(line, message) {
  const suggestion = message.match(
    /Property\s+['"`]([^'"`]+)['"`]\s+does not exist.*Did you mean\s+['"`]([^'"`]+)['"`]\??/i
  );
  if (!suggestion) {
    return null;
  }
  const [, previous, next] = suggestion;
  const property = new RegExp(`(\\?\\.|\\.)${escapeRegExp(previous)}\\b`, "g");
  const matches = [...line.matchAll(property)];
  if (matches.length !== 1) {
    return null;
  }
  return {
    line: line.replace(property, `$1${next}`),
    strategy: `rename-property:${previous}->${next}`
  };
}

function replaceSuggestedIdentifier(line, message) {
  const suggestion = message.match(
    /Cannot find name\s+['"`]([A-Za-z_$][\w$]*)['"`].*Did you mean\s+['"`]([A-Za-z_$][\w$]*)['"`]\??/i
  );
  if (!suggestion) {
    return null;
  }
  const [, previous, next] = suggestion;
  const identifier = new RegExp(`\\b${escapeRegExp(previous)}\\b`, "g");
  const matches = [...line.matchAll(identifier)];
  if (matches.length !== 1) {
    return null;
  }
  return {
    line: line.replace(identifier, next),
    strategy: `rename-identifier:${previous}->${next}`
  };
}

function replaceSuggestedExport(line, message) {
  const suggestion = message.match(
    /has no exported member(?: named)?\s+['"`]([A-Za-z_$][\w$]*)['"`].*Did you mean\s+['"`]([A-Za-z_$][\w$]*)['"`]\??/i
  );
  if (!suggestion || !/\bimport\b/.test(line) || !/[{}]/.test(line)) {
    return null;
  }
  const [, previous, next] = suggestion;
  const importBody = line.match(/\{([^}]+)\}/)?.[1];
  if (!importBody) {
    return null;
  }
  const identifier = new RegExp(`\\b${escapeRegExp(previous)}\\b`, "g");
  if ([...importBody.matchAll(identifier)].length !== 1) {
    return null;
  }
  return {
    line: line.replace(
      /\{([^}]+)\}/,
      (value) => value.replace(identifier, `${next} as ${previous}`)
    ),
    strategy: `alias-export:${previous}->${next}`
  };
}

function replaceSuggestedJsonOption(line, message, filename) {
  if (!/\.jsonc?$/i.test(filename)) {
    return null;
  }
  const suggestion = message.match(
    /Unknown\s+(?:option|property)\s+['"`]([^'"`]+)['"`].*Did you mean\s+['"`]([^'"`]+)['"`]\??/i
  );
  if (!suggestion) {
    return null;
  }
  const [, previous, next] = suggestion;
  const key = new RegExp(`(["'])${escapeRegExp(previous)}\\1(?=\\s*:)`, "g");
  if ([...line.matchAll(key)].length !== 1) {
    return null;
  }
  return {
    line: line.replace(key, `$1${next}$1`),
    strategy: `rename-config-option:${previous}->${next}`
  };
}

function replaceSuggestedPhpMember(line, message, filename) {
  if (!/\.php$/i.test(filename)) {
    return null;
  }
  const suggestion = message.match(
    /(?:call to an?\s+)?undefined method\s+(?:[A-Za-z_\\][\w\\]*::)?([A-Za-z_]\w*)\(\).*Did you mean\s+(?:[A-Za-z_\\][\w\\]*::)?([A-Za-z_]\w*)\(\)\??/i
  );
  if (!suggestion) {
    return null;
  }
  const [, previous, next] = suggestion;
  const member = new RegExp(
    `(->|::)${escapeRegExp(previous)}\\b`,
    "g"
  );
  if ([...line.matchAll(member)].length !== 1) {
    return null;
  }
  return {
    line: line.replace(member, `$1${next}`),
    strategy: `rename-php-method:${previous}->${next}`
  };
}

function replaceExplicitNativeSuggestion(line, diagnostic) {
  if (
    !["csharp", "go", "java", "kotlin", "ruby", "rust"].includes(
      diagnostic.source
    )
  ) {
    return null;
  }
  const patterns = [
    /(?:undefined|unresolved|unknown|cannot find|no)\s+(?:method|function|field|member|name|reference|symbol)?\s*(?:named\s*)?[`'"]([A-Za-z_$][\w$]*)[`'"].*?(?:did you mean|perhaps you meant)\??\s*[`'"]?([A-Za-z_$][\w$]*)/i,
    /no\s+(?:method|function|field)\s+named\s+[`'"]([A-Za-z_$][\w$]*)[`'"].*?there is (?:a|an)\s+(?:method|function|field)\s+[`'"]([A-Za-z_$][\w$]*)[`'"]/i,
    /undefined method\s+[`'"]([A-Za-z_$][\w$]*[!?=]?)[`'"].*?did you mean\??\s*[`'"]?([A-Za-z_$][\w$]*[!?=]?)/i,
    /(?:symbol|method|member|reference)\s+[`'"]?([A-Za-z_$][\w$]*)[`'"]?.*?similar name\s+(?:is|:)\s*[`'"]([A-Za-z_$][\w$]*)[`'"]/i
  ];
  const suggestion = patterns
    .map((pattern) => diagnostic.message.match(pattern))
    .find(Boolean);
  if (!suggestion) {
    return null;
  }
  const [, previous, next] = suggestion;
  const identifier = new RegExp(`\\b${escapeRegExp(previous)}\\b`, "g");
  if ([...line.matchAll(identifier)].length !== 1) {
    return null;
  }
  return {
    line: line.replace(identifier, next),
    strategy: `rename-${diagnostic.source}-symbol:${previous}->${next}`
  };
}

function repairLine(line, diagnostic) {
  return (
    replaceSuggestedExport(line, diagnostic.message) ||
    replaceSuggestedProperty(line, diagnostic.message) ||
    replaceSuggestedIdentifier(line, diagnostic.message) ||
    replaceSuggestedJsonOption(line, diagnostic.message, diagnostic.file) ||
    replaceSuggestedPhpMember(
      line,
      diagnostic.message,
      diagnostic.file
    ) ||
    replaceExplicitNativeSuggestion(line, diagnostic)
  );
}

async function openVerifiedRegularFile(absolute, displayName) {
  const noFollow = fsConstants.O_NOFOLLOW || 0;
  let handle;
  try {
    handle = await fs.open(absolute, fsConstants.O_RDWR | noFollow);
    const [descriptorStat, pathStat] = await Promise.all([
      handle.stat(),
      fs.lstat(absolute)
    ]);
    if (
      !descriptorStat.isFile() ||
      !pathStat.isFile() ||
      pathStat.isSymbolicLink() ||
      descriptorStat.dev !== pathStat.dev ||
      descriptorStat.ino !== pathStat.ino
    ) {
      throw new Error(
        `HawkOps refuses to repair a non-regular file: ${displayName}.`
      );
    }
    return {
      content: await handle.readFile("utf8"),
      handle
    };
  } catch (error) {
    await handle?.close().catch(() => {});
    if (error.code === "ELOOP") {
      throw new Error(
        `HawkOps refuses to repair a symbolic link: ${displayName}.`
      );
    }
    throw error;
  }
}

async function writeFileHandle(handle, content) {
  const buffer = Buffer.from(content, "utf8");
  await handle.truncate(0);
  let offset = 0;
  while (offset < buffer.length) {
    const { bytesWritten } = await handle.write(
      buffer,
      offset,
      buffer.length - offset,
      offset
    );
    if (bytesWritten < 1) {
      throw new Error("HawkOps auto-fix could not complete an atomic file write.");
    }
    offset += bytesWritten;
  }
  await handle.sync();
}

export async function applyDeterministicRepairs({
  diagnostics,
  existingFiles = [],
  maxEdits = 32,
  maxFiles = 8,
  workspace
}) {
  const documents = new Map();
  const changes = [];
  const resolvedWorkspace = path.resolve(workspace);
  try {
    for (const diagnostic of diagnostics) {
      if (!isSafeRepairPath(diagnostic.file)) {
        continue;
      }
      const absolute = path.resolve(resolvedWorkspace, diagnostic.file);
      if (
        path.relative(resolvedWorkspace, absolute).startsWith("..") ||
        path.isAbsolute(path.relative(resolvedWorkspace, absolute))
      ) {
        continue;
      }
      let document = documents.get(diagnostic.file);
      if (!document) {
        const opened = await openVerifiedRegularFile(
          absolute,
          diagnostic.file
        );
        document = {
          content: opened.content,
          handle: opened.handle,
          lines: opened.content.split(/\r?\n/)
        };
        documents.set(diagnostic.file, document);
      }
      const index = diagnostic.line - 1;
      if (index < 0 || index >= document.lines.length) {
        continue;
      }
      const before = document.lines[index];
      const repaired = repairLine(before, diagnostic);
      if (!repaired || repaired.line === before) {
        continue;
      }
      document.lines[index] = repaired.line;
      changes.push({
        after: bounded(repaired.line, 500),
        before: bounded(before, 500),
        file: diagnostic.file,
        line: diagnostic.line,
        strategy: repaired.strategy
      });
    }
    const changedFiles = new Set(changes.map((change) => change.file));
    const changedDocuments = [...documents.entries()].filter(([filename]) =>
      changedFiles.has(filename)
    );
    if (changes.length > maxEdits) {
      throw new Error(
        `HawkOps auto-fix exceeded the ${maxEdits}-edit safety limit.`
      );
    }
    const cumulativeFiles = new Set([...existingFiles, ...changedFiles]);
    if (cumulativeFiles.size > maxFiles) {
      throw new Error(
        `HawkOps auto-fix exceeded the ${maxFiles}-file safety limit.`
      );
    }
    for (const [filename, document] of changedDocuments) {
      const newline = document.content.includes("\r\n") ? "\r\n" : "\n";
      await writeFileHandle(document.handle, document.lines.join(newline));
      if (!changedFiles.has(filename)) {
        throw new Error("HawkOps auto-fix internal file accounting failed.");
      }
    }
    return changes;
  } finally {
    await Promise.all(
      [...documents.values()].map((document) =>
        document.handle.close().catch(() => {})
      )
    );
  }
}

function hasDependency(manifest, packageName) {
  return [
    manifest.dependencies,
    manifest.devDependencies,
    manifest.optionalDependencies
  ].some((section) => section && Object.hasOwn(section, packageName));
}

export function buildToolRepairCommands({
  adapter,
  diagnostics,
  existingFiles = [],
  failureOutput,
  maxFiles = 8,
  manifest
}) {
  if (
    adapter !== "npm" ||
    !hasDependency(manifest, "eslint") ||
    !/(?:eslint|@typescript-eslint|\s(?:error|warning)\s)/i.test(failureOutput)
  ) {
    return [];
  }
  const knownFiles = new Set(existingFiles);
  let remainingNewFiles = Math.max(0, maxFiles - knownFiles.size);
  const files = [];
  for (const filename of new Set(
    diagnostics
      .map((diagnostic) => diagnostic.file)
      .filter(isSafeRepairPath)
  )) {
    if (knownFiles.has(filename)) {
      files.push(filename);
    } else if (remainingNewFiles > 0) {
      files.push(filename);
      remainingNewFiles -= 1;
    }
  }
  if (!files.length) {
    return [];
  }
  return [
    {
      args: [
        "exec",
        "--offline",
        "--",
        "eslint",
        "--fix",
        "--no-error-on-unmatched-pattern",
        ...files
      ],
      command: "npm",
      files,
      strategy: "eslint-local-fix"
    }
  ];
}
