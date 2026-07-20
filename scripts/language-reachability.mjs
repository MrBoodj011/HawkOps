import path from "node:path";

const maximumFiles = 80;
const maximumFileBytes = 256_000;
const maximumTraces = 100;

const languageByExtension = new Map([
  [".cjs", "javascript"],
  [".cs", "csharp"],
  [".cts", "typescript"],
  [".go", "go"],
  [".java", "java"],
  [".js", "javascript"],
  [".jsx", "javascript"],
  [".kt", "kotlin"],
  [".kts", "kotlin"],
  [".mjs", "javascript"],
  [".mts", "typescript"],
  [".php", "php"],
  [".py", "python"],
  [".rb", "ruby"],
  [".rs", "rust"],
  [".ts", "typescript"],
  [".tsx", "typescript"]
]);

const ignoredCalls = new Set([
  "catch",
  "class",
  "else",
  "for",
  "foreach",
  "if",
  "import",
  "match",
  "new",
  "return",
  "sizeof",
  "switch",
  "typeof",
  "while",
  "with"
]);

const entrypointNames = new Set([
  "execute",
  "handler",
  "handle",
  "handleRequest",
  "lambda_handler",
  "main",
  "run",
  "start"
]);

function clean(value, limit = 300) {
  return String(value || "")
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, limit);
}

function normalizedPackage(value) {
  return clean(value, 214).toLowerCase();
}

function languageForFile(filename) {
  return languageByExtension.get(path.extname(filename).toLowerCase()) || null;
}

function packageCandidates(specifier, language) {
  const value = clean(specifier, 300)
    .replace(/^["']|["']$/g, "")
    .replaceAll("\\", "/");
  if (!value || value.startsWith(".") || value.startsWith("/")) {
    return [];
  }
  if (language === "go") {
    const parts = value.split("/");
    return [...new Set([value, parts.at(-1), parts.slice(0, 3).join("/")])];
  }
  if (["java", "kotlin", "csharp"].includes(language)) {
    const parts = value.split(".");
    return [...new Set([value, parts[0], parts.slice(0, 2).join(".")])];
  }
  if (language === "php") {
    const parts = value.split("/");
    return [...new Set([value, parts[0], parts.slice(0, 2).join("/")])];
  }
  if (value.startsWith("@")) {
    return [value.split("/").slice(0, 2).join("/")];
  }
  return [value.split("/")[0], value];
}

function importsForLine(line, language) {
  const values = [];
  const add = (value) => {
    for (const candidate of packageCandidates(value, language)) {
      if (candidate) {
        values.push(candidate);
      }
    }
  };
  const patterns = {
    csharp: [/^\s*(?:global\s+)?using\s+([A-Za-z_][\w.]*)\s*;/],
    go: [
      /^\s*(?:[A-Za-z_]\w*\s+)?"([^"]+)"\s*$/,
      /^\s*import\s+(?:[A-Za-z_]\w*\s+)?"([^"]+)"/
    ],
    java: [/^\s*import\s+(?:static\s+)?([A-Za-z_][\w.]*)\s*;/],
    javascript: [
      /\bfrom\s+["']([^"']+)["']/,
      /\brequire\s*\(\s*["']([^"']+)["']\s*\)/,
      /\bimport\s*\(\s*["']([^"']+)["']\s*\)/
    ],
    kotlin: [/^\s*import\s+([A-Za-z_][\w.]*)/],
    php: [
      /^\s*use\s+([A-Za-z_\\][\w\\]*)/,
      /\b(?:require|include)(?:_once)?\s*\(?\s*["']([^"']+)["']/
    ],
    python: [
      /^\s*from\s+([A-Za-z_][\w.]*)\s+import\b/,
      /^\s*import\s+([A-Za-z_][\w.]*)/
    ],
    ruby: [/\brequire(?:_relative)?\s*\(?\s*["']([^"']+)["']/],
    rust: [
      /^\s*use\s+([A-Za-z_][\w:]*)/,
      /^\s*extern\s+crate\s+([A-Za-z_]\w*)/
    ],
    typescript: [
      /\bfrom\s+["']([^"']+)["']/,
      /\brequire\s*\(\s*["']([^"']+)["']\s*\)/,
      /\bimport\s*\(\s*["']([^"']+)["']\s*\)/
    ]
  };
  for (const pattern of patterns[language] || []) {
    const match = line.match(pattern);
    if (match?.[1]) {
      add(match[1].replaceAll("::", "/").replaceAll("\\", "/"));
    }
  }
  return values;
}

function declaredFunction(line, language) {
  const patterns = {
    csharp:
      /^\s*(?:public|private|protected|internal|static|async|virtual|override|sealed|\s)+\s*[\w<>,?[\].]+\s+([A-Za-z_]\w*)\s*\(/,
    go: /^\s*func\s+(?:\([^)]*\)\s*)?([A-Za-z_]\w*)\s*\(/,
    java:
      /^\s*(?:public|private|protected|static|final|synchronized|abstract|native|\s)+\s*[\w<>,?[\].]+\s+([A-Za-z_]\w*)\s*\(/,
    javascript:
      /^\s*(?:export\s+)?(?:async\s+)?(?:function\s+([A-Za-z_$][\w$]*)|(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?\([^)]*\)\s*=>)/,
    kotlin:
      /^\s*(?:(?:public|private|protected|internal|open|override|suspend|inline|tailrec|operator|infix|external)\s+)*fun\s+([A-Za-z_]\w*)\s*\(/,
    php:
      /^\s*(?:(?:public|private|protected|static|final|abstract)\s+)*function\s+([A-Za-z_]\w*)\s*\(/,
    python: /^\s*(?:async\s+)?def\s+([A-Za-z_]\w*)\s*\(/,
    ruby: /^\s*def\s+(?:self\.)?([A-Za-z_]\w*[!?=]?)\b/,
    rust:
      /^\s*(?:(?:pub(?:\([^)]*\))?|async|unsafe|const|extern\s+"[^"]+")\s+)*fn\s+([A-Za-z_]\w*)\s*\(/,
    typescript:
      /^\s*(?:export\s+)?(?:async\s+)?(?:function\s+([A-Za-z_$][\w$]*)|(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?\([^)]*\)\s*=>)/
  };
  const match = line.match(patterns[language]);
  return match ? match.slice(1).find(Boolean) || null : null;
}

function callsForLine(line) {
  const calls = [];
  for (const match of line.matchAll(/\b([A-Za-z_$][\w$]*)\s*\(/g)) {
    if (!ignoredCalls.has(match[1])) {
      calls.push(match[1]);
    }
  }
  return calls;
}

function isEntrypointFile(filename) {
  const basename = path.basename(filename, path.extname(filename)).toLowerCase();
  return [
    "app",
    "application",
    "bootstrap",
    "cli",
    "index",
    "main",
    "program",
    "server"
  ].includes(basename);
}

function inspectFile(file) {
  const filename = clean(file.path || file.filename, 500).replaceAll("\\", "/");
  const content = String(file.content ?? file.patch ?? "");
  const language = languageForFile(filename);
  if (
    !filename ||
    !language ||
    Buffer.byteLength(content, "utf8") > maximumFileBytes
  ) {
    return null;
  }
  const functions = new Map();
  const imports = new Set();
  let current = `<module:${filename}>`;
  functions.set(current, {
    calls: new Set(),
    entrypoint: isEntrypointFile(filename),
    line: 1,
    name: current,
    symbols: new Set()
  });
  let braceDepth = 0;
  let functionDepth = null;
  for (const [index, rawLine] of content.split(/\r?\n/).entries()) {
    const line = rawLine.replace(/^\s*[+-](?![+-])/, "");
    const declaration = declaredFunction(line, language);
    if (declaration) {
      current = declaration;
      functionDepth = braceDepth;
      if (!functions.has(current)) {
        functions.set(current, {
          calls: new Set(),
          entrypoint: entrypointNames.has(current),
          line: index + 1,
          name: current,
          symbols: new Set()
        });
      }
    }
    for (const imported of importsForLine(line, language)) {
      imports.add(normalizedPackage(imported));
    }
    const node = functions.get(current);
    for (const call of callsForLine(line)) {
      if (call !== current) {
        node.calls.add(call);
      }
    }
    for (const identifier of line.matchAll(/\b[A-Za-z_$][\w$]*\b/g)) {
      node.symbols.add(identifier[0]);
    }
    const opens = (line.match(/{/g) || []).length;
    const closes = (line.match(/}/g) || []).length;
    braceDepth += opens - closes;
    if (
      functionDepth !== null &&
      !["python", "ruby"].includes(language) &&
      braceDepth <= functionDepth &&
      closes > 0
    ) {
      current = `<module:${filename}>`;
      functionDepth = null;
    }
  }
  return { filename, functions, imports, language };
}

function normalizeVulnerableSymbols(value = {}) {
  const result = new Map();
  for (const [packageName, symbols] of Object.entries(value || {})) {
    const normalized = normalizedPackage(packageName);
    const accepted = (Array.isArray(symbols) ? symbols : [])
      .map((symbol) => clean(symbol, 120))
      .filter((symbol) => /^[A-Za-z_$][\w$]*$/.test(symbol));
    if (normalized && accepted.length) {
      result.set(normalized, [...new Set(accepted)]);
    }
  }
  return result;
}

export function analyzeLanguageReachability({
  files = [],
  packages = [],
  vulnerableSymbols = {}
} = {}) {
  const inspected = files.slice(0, maximumFiles).map(inspectFile).filter(Boolean);
  const requestedPackages = new Set(packages.map(normalizedPackage).filter(Boolean));
  const symbolsByPackage = normalizeVulnerableSymbols(vulnerableSymbols);
  for (const packageName of symbolsByPackage.keys()) {
    requestedPackages.add(packageName);
  }
  const functions = new Map();
  const roots = [];
  for (const file of inspected) {
    for (const node of file.functions.values()) {
      const key = `${file.filename}#${node.name}`;
      functions.set(key, { ...node, file: file.filename, key });
      if (node.entrypoint) {
        roots.push(key);
      }
    }
  }
  const reachable = new Set(roots);
  const queue = [...roots];
  const predecessor = new Map(roots.map((key) => [key, null]));
  while (queue.length) {
    const key = queue.shift();
    const node = functions.get(key);
    for (const called of node?.calls || []) {
      const target = `${node.file}#${called}`;
      if (functions.has(target) && !reachable.has(target)) {
        reachable.add(target);
        predecessor.set(target, key);
        queue.push(target);
      }
    }
  }
  const entrypointPath = (key) => {
    if (!reachable.has(key)) {
      return [];
    }
    const result = [];
    const seen = new Set();
    let current = key;
    while (current && !seen.has(current)) {
      result.unshift(current);
      seen.add(current);
      current = predecessor.get(current) || null;
    }
    return result;
  };

  const packageEvidence = {};
  const traces = [];
  const importedPackages = new Set();
  for (const packageName of requestedPackages) {
    const importingFiles = inspected.filter((file) =>
      [...file.imports].some(
        (candidate) =>
          candidate === packageName ||
          candidate.startsWith(`${packageName}/`) ||
          packageName.startsWith(`${candidate}/`) ||
          packageName.startsWith(`${candidate}.`)
      )
    );
    for (const file of importingFiles) {
      importedPackages.add(packageName);
    }
    const vulnerable = symbolsByPackage.get(packageName) || [];
    const symbolTraces = [];
    for (const node of functions.values()) {
      for (const symbol of vulnerable) {
        if (node.calls.has(symbol) || node.symbols.has(symbol)) {
          symbolTraces.push({
            file: node.file,
            function: node.name,
            line: node.line,
            package: packageName,
            path: `${node.file}#${node.name}`,
            entrypointPath: entrypointPath(node.key),
            reachableFromEntrypoint: reachable.has(node.key),
            symbol
          });
        }
      }
    }
    const confirmed = symbolTraces.filter(
      (trace) => trace.reachableFromEntrypoint
    );
    if (confirmed.length) {
      packageEvidence[packageName] = {
        confidence: 92,
        reason: `${confirmed.length} vulnerable symbol trace(s) are reachable from an application entrypoint`,
        status: "reachable"
      };
      traces.push(...confirmed);
    } else if (symbolTraces.length) {
      packageEvidence[packageName] = {
        confidence: 65,
        reason:
          "Vulnerable symbols occur in code, but no bounded path from an entrypoint was proven",
        status: "possible"
      };
      traces.push(...symbolTraces);
    } else if (importingFiles.length) {
      packageEvidence[packageName] = {
        confidence: vulnerable.length ? 55 : 75,
        reason: vulnerable.length
          ? "The package is imported, but the advisory symbols were not found"
          : "The package is imported by application code",
        status: vulnerable.length ? "possible" : "likely"
      };
      traces.push(
        ...importingFiles.map((file) => ({
          file: file.filename,
          function: null,
          line: 1,
          package: packageName,
          path: file.filename,
          entrypointPath: isEntrypointFile(file.filename)
            ? [`${file.filename}#<module:${file.filename}>`]
            : [],
          reachableFromEntrypoint: isEntrypointFile(file.filename),
          symbol: null
        }))
      );
    } else {
      packageEvidence[packageName] = {
        confidence: 20,
        reason:
          "No import or vulnerable-symbol trace was found in the bounded source evidence",
        status: "unknown"
      };
    }
  }
  return {
    filesAnalyzed: inspected.length,
    imports: [...importedPackages].sort(),
    languages: [...new Set(inspected.map((file) => file.language))].sort(),
    packages: packageEvidence,
    traces: traces.slice(0, maximumTraces),
    truncated: files.length > maximumFiles || traces.length > maximumTraces
  };
}

export const languageReachabilityContract = Object.freeze({
  languages: [...new Set(languageByExtension.values())].sort(),
  maximumFileBytes,
  maximumFiles,
  maximumTraces
});
