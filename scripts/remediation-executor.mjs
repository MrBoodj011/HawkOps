import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import {
  applyDeterministicRepairs,
  buildToolRepairCommands,
  isSafeRepairPath,
  parseFailureDiagnostics
} from "./remediation-repair.mjs";

const dependencySections = [
  "dependencies",
  "devDependencies",
  "optionalDependencies",
  "peerDependencies"
];
const composerSections = ["require", "require-dev"];

function preserveConstraint(value, version) {
  const current = String(value || "").trim();
  const prefix = current.match(/^(\^|~|>=|<=|>|<|=|v)/)?.[1] || "";
  if (/[|*,\s]/.test(current) || current.includes(" - ")) {
    throw new Error(`Hawk cannot safely rewrite complex constraint "${current}".`);
  }
  return `${prefix}${version}`;
}

function updateDependency(document, sections, packageName, version) {
  for (const section of sections) {
    if (
      document[section] &&
      Object.prototype.hasOwnProperty.call(document[section], packageName)
    ) {
      const previous = document[section][packageName];
      document[section][packageName] = preserveConstraint(previous, version);
      return {
        next: document[section][packageName],
        previous,
        section
      };
    }
  }
  throw new Error(`${packageName} was not found in a supported dependency section.`);
}

function canonical(value) {
  if (Array.isArray(value)) {
    return value.map(canonical);
  }
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((key) => [key, canonical(value[key])])
    );
  }
  return value;
}

export function validateManifestMutation({
  adapter,
  finalDocument,
  originalDocument,
  packageName,
  version
}) {
  const sections = adapter === "npm" ? dependencySections : composerSections;
  const expectedDocument = structuredClone(originalDocument);
  const expected = updateDependency(
    expectedDocument,
    sections,
    packageName,
    version
  );
  if (
    JSON.stringify(canonical(expectedDocument)) !==
    JSON.stringify(canonical(finalDocument))
  ) {
    throw new Error(
      "The remediation manifest contains changes outside the requested dependency."
    );
  }
  return expected;
}

export function updateManifest({
  adapter,
  content,
  packageName,
  version
}) {
  const document = JSON.parse(content);
  const sections = adapter === "npm" ? dependencySections : composerSections;
  if (!["composer", "npm"].includes(adapter)) {
    throw new Error(`Unsupported guarded remediation adapter: ${adapter}.`);
  }
  const change = updateDependency(document, sections, packageName, version);
  const indentation = content.match(/^[\t ]+(?=")/m)?.[0] || "  ";
  return {
    change,
    content: `${JSON.stringify(document, null, indentation)}\n`,
    manifest: adapter === "npm" ? "package.json" : "composer.json"
  };
}

export async function runProcess(
  command,
  args,
  { cwd, timeoutMs = 10 * 60_000 } = {}
) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd,
      env: {
        ...process.env,
        CI: "true"
      },
      shell: false,
      stdio: ["ignore", "pipe", "pipe"]
    });
    let output = "";
    const append = (chunk) => {
      output = `${output}${chunk}`.slice(-20_000);
    };
    child.stdout.on("data", append);
    child.stderr.on("data", append);
    const timer = setTimeout(() => {
      child.kill("SIGTERM");
      reject(new Error(`${command} timed out.\n${output}`));
    }, timeoutMs);
    child.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code !== 0) {
        reject(new Error(`${command} exited with ${code}.\n${output}`));
        return;
      }
      resolve({ code, output });
    });
  });
}

function testCommands(adapter, manifest) {
  if (adapter === "npm") {
    const scripts = manifest.scripts || {};
    return [
      {
        args: [
          "ci",
          "--ignore-scripts",
          "--no-audit",
          "--no-fund"
        ],
        command: "npm",
        label: "clean dependency install"
      },
      ...["lint", "check", "test", "build"]
        .filter((name) => scripts[name])
        .map((name) => ({
          args: ["run", name],
          command: "npm",
          label: `npm ${name}`
        }))
    ];
  }
  const scripts = manifest.scripts || {};
  return [
    {
      args: [
        "validate",
        "--strict",
        "--no-interaction",
        "--no-plugins"
      ],
      command: "composer",
      label: "composer validation"
    },
    ...(scripts.test
      ? [
          {
            args: ["run-script", "test", "--no-interaction"],
            command: "composer",
            label: "composer test"
          }
        ]
      : [])
  ];
}

function lockfileCommand(adapter, packageName) {
  return adapter === "npm"
    ? {
        args: [
          "install",
          "--package-lock-only",
          "--ignore-scripts",
          "--no-audit",
          "--no-fund"
        ],
        command: "npm",
        label: "npm lockfile refresh"
      }
    : {
        args: [
          "update",
          packageName,
          "--with-dependencies",
          "--no-interaction",
          "--no-plugins",
          "--no-scripts"
        ],
        command: "composer",
        label: "composer lockfile refresh"
      };
}

async function changedFiles(workspace, runner) {
  const result = await runner(
    "git",
    ["status", "--porcelain=v1", "--untracked-files=all"],
    {
      cwd: workspace,
      timeoutMs: 30_000
    }
  );
  return result.output
    .split(/\r?\n/)
    .map((entry) => entry.slice(3).split(" -> ").at(-1)?.trim())
    .map((entry) => entry?.replaceAll("\\", "/"))
    .filter(Boolean);
}

async function changedLineStats(workspace, runner) {
  const result = await runner(
    "git",
    ["diff", "--numstat", "--no-renames", "--", "."],
    {
      cwd: workspace,
      timeoutMs: 30_000
    }
  );
  return result.output
    .split(/\r?\n/)
    .map((entry) => entry.trim())
    .filter(Boolean)
    .map((entry) => {
      const [added, deleted, ...filenameParts] = entry.split("\t");
      const filename = filenameParts.join("\t").replaceAll("\\", "/");
      if (!/^\d+$/.test(added) || !/^\d+$/.test(deleted) || !filename) {
        throw new Error(
          `Hawk auto-fix refuses a binary or unreadable diff: ${entry}.`
        );
      }
      return {
        added: Number(added),
        deleted: Number(deleted),
        file: filename
      };
    });
}

function boundedLimit(value, fallback, minimum, maximum) {
  const parsed = Number(value);
  return Number.isInteger(parsed)
    ? Math.min(maximum, Math.max(minimum, parsed))
    : fallback;
}

function markdownInline(value) {
  return String(value || "")
    .split(/\r?\n/, 1)[0]
    .replaceAll("\\", "\\\\")
    .replaceAll("`", "'")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .slice(0, 500);
}

async function snapshotFiles(workspace, files) {
  const snapshots = new Map();
  for (const filename of files) {
    if (!isSafeRepairPath(filename)) {
      continue;
    }
    try {
      const absolute = path.join(workspace, filename);
      const handle = await fs.open(absolute, "r");
      try {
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
          continue;
        }
        snapshots.set(filename, await handle.readFile("utf8"));
      } finally {
        await handle.close();
      }
    } catch {
      // Missing files cannot be repaired by a diagnostic-directed tool.
    }
  }
  return snapshots;
}

async function runTestWithAutoFix({
  command,
  commands,
  manifest,
  plan,
  repairState,
  runner,
  workspace
}) {
  const settings = plan.autonomous.autoFix || {};
  const maxAttempts = boundedLimit(settings.maxAttempts, 2, 0, 3);
  const maxEdits = boundedLimit(settings.maxEdits, 32, 1, 64);
  const maxFiles = boundedLimit(settings.maxFiles, 8, 1, 12);
  for (let attempt = 0; ; attempt += 1) {
    try {
      await runner(command.command, command.args, { cwd: workspace });
      commands.push([command.command, ...command.args].join(" "));
      return;
    } catch (error) {
      const failureOutput = String(error.message || error).slice(-20_000);
      repairState.failures.push({
        attempt: attempt + 1,
        command: [command.command, ...command.args].join(" "),
        output: failureOutput.slice(0, 4_000)
      });
      if (settings.enabled === false || attempt >= maxAttempts) {
        throw error;
      }
      const diagnostics = parseFailureDiagnostics(failureOutput, workspace);
      if (!diagnostics.length) {
        throw error;
      }
      const deterministicEdits = repairState.repairs.filter(
        (repair) => Number.isInteger(repair.line)
      ).length;
      const deterministic = await applyDeterministicRepairs({
        diagnostics,
        existingFiles: repairState.files,
        maxEdits: Math.max(0, maxEdits - deterministicEdits),
        maxFiles,
        workspace
      });
      let applied = deterministic.length > 0;
      for (const repair of deterministic) {
        repairState.files.add(repair.file);
        repairState.repairs.push(repair);
      }
      if (!applied) {
        const toolCommands = buildToolRepairCommands({
          adapter: plan.autonomous.adapter,
          diagnostics,
          existingFiles: repairState.files,
          failureOutput,
          maxFiles,
          manifest
        }).filter(
          (tool) => !repairState.toolStrategies.has(tool.strategy)
        );
        for (const tool of toolCommands) {
          repairState.toolStrategies.add(tool.strategy);
          const before = await snapshotFiles(workspace, tool.files);
          const vettedFiles = tool.files.filter((filename) =>
            before.has(filename)
          );
          if (!vettedFiles.length) {
            continue;
          }
          const toolArgs = [
            ...tool.args.slice(0, tool.args.length - tool.files.length),
            ...vettedFiles
          ];
          try {
            await runner(tool.command, toolArgs, { cwd: workspace });
            commands.push([tool.command, ...toolArgs].join(" "));
          } catch (toolError) {
            repairState.failures.push({
              attempt: attempt + 1,
              command: [tool.command, ...toolArgs].join(" "),
              output: String(toolError.message || toolError).slice(0, 4_000)
            });
            continue;
          }
          const after = await snapshotFiles(workspace, vettedFiles);
          for (const filename of vettedFiles) {
            if (
              before.has(filename) &&
              after.has(filename) &&
              before.get(filename) !== after.get(filename)
            ) {
              applied = true;
              repairState.files.add(filename);
              repairState.repairs.push({
                file: filename,
                line: null,
                strategy: tool.strategy
              });
            }
          }
        }
      }
      if (!applied) {
        throw error;
      }
      repairState.attempts.push({
        command: [command.command, ...command.args].join(" "),
        diagnostics: diagnostics.length,
        number: attempt + 1,
        repairs: repairState.repairs.length
      });
    }
  }
}

function markdownReport({
  attempts,
  change,
  commands,
  files,
  plan,
  repairs,
  status,
  error
}) {
  return [
    "<!-- hawk-remediation-execution:v1 -->",
    "## Hawk autonomous remediation evidence",
    "",
    `- Result: **${status}**`,
    `- Package: \`${plan.packageName}\``,
    `- Adapter: \`${plan.autonomous.adapter}\``,
    `- Mode: **${plan.autonomous.mode || "version-fallback"}**`,
    `- Version: \`${change?.previous || plan.current}\` -> \`${change?.next || plan.autonomous.targetVersion || plan.fallbackVersion}\``,
    `- Changed files: ${files.length ? files.map((file) => `\`${file}\``).join(", ") : "none"}`,
    `- Source/config repairs: ${repairs.length ? repairs.map((repair) => `\`${repair.file}${repair.line ? `:${repair.line}` : ""}\` (${repair.strategy})`).join(", ") : "none"}`,
    `- Repair attempts: ${attempts.length}`,
    `- Verified commands: ${commands.length ? commands.map((command) => `\`${command}\``).join(", ") : "none"}`,
    ...(error ? [`- Failure: ${markdownInline(error.message || error)}`] : []),
    "",
    "Hawk used argument arrays with shell execution disabled. Install lifecycle scripts were blocked, and source/config edits were limited to diagnostic-directed files.",
    "",
    `Rollback: restore \`${plan.packageName}\` to \`${plan.current}\`, regenerate the lockfile, and rerun repository checks.`
  ].join("\n");
}

export async function executeRemediation({
  plan,
  reportDirectory,
  runner = runProcess,
  workspace
}) {
  if (!plan?.autonomous?.executable) {
    throw new Error(plan?.autonomous?.reason || "The remediation plan is not executable.");
  }
  const resolvedWorkspace = path.resolve(workspace);
  const resolvedReportDirectory = path.resolve(reportDirectory);
  const manifestName =
    plan.autonomous.adapter === "npm" ? "package.json" : "composer.json";
  const manifestPath = path.join(resolvedWorkspace, manifestName);
  for (const allowedFile of plan.autonomous.allowedFiles || []) {
    try {
      const stat = await fs.lstat(path.join(resolvedWorkspace, allowedFile));
      if (stat.isSymbolicLink()) {
        throw new Error(
          `Hawk refuses a dependency file stored as a symbolic link: ${allowedFile}.`
        );
      }
    } catch (error) {
      if (error.code !== "ENOENT") {
        throw error;
      }
    }
  }
  const original = await fs.readFile(manifestPath, "utf8");
  const originalDocument = JSON.parse(original);
  const selectedVersion =
    plan.autonomous.targetVersion || plan.fallbackVersion;
  if (!selectedVersion) {
    throw new Error("The remediation plan has no selected version.");
  }
  const updated = updateManifest({
    adapter: plan.autonomous.adapter,
    content: original,
    packageName: plan.packageName,
    version: selectedVersion
  });
  await fs.writeFile(manifestPath, updated.content);
  const commands = [];
  const repairState = {
    attempts: [],
    failures: [],
    files: new Set(),
    repairs: [],
    toolStrategies: new Set()
  };
  let files = [];
  let failure;
  try {
    const lockfile = lockfileCommand(
      plan.autonomous.adapter,
      plan.packageName
    );
    await runner(lockfile.command, lockfile.args, { cwd: resolvedWorkspace });
    commands.push([lockfile.command, ...lockfile.args].join(" "));
    const parsedManifest = JSON.parse(
      await fs.readFile(manifestPath, "utf8")
    );
    for (const command of testCommands(plan.autonomous.adapter, parsedManifest)) {
      await runTestWithAutoFix({
        command,
        commands,
        manifest: parsedManifest,
        plan,
        repairState,
        runner,
        workspace: resolvedWorkspace
      });
    }
    const finalManifest = JSON.parse(await fs.readFile(manifestPath, "utf8"));
    validateManifestMutation({
      adapter: plan.autonomous.adapter,
      finalDocument: finalManifest,
      originalDocument,
      packageName: plan.packageName,
      version: selectedVersion
    });
    files = await changedFiles(resolvedWorkspace, runner);
    const allowed = new Set([
      ...(plan.autonomous.allowedFiles || []),
      ...repairState.files
    ]);
    const unexpected = files.filter((file) => !allowed.has(file));
    if (unexpected.length) {
      throw new Error(
        `Guarded remediation changed unexpected files: ${unexpected.join(", ")}.`
      );
    }
    if (!files.includes(manifestName)) {
      throw new Error("The guarded remediation did not update its manifest.");
    }
    const maxFiles = boundedLimit(
      plan.autonomous.autoFix?.maxFiles,
      8,
      1,
      12
    );
    if (repairState.files.size > maxFiles) {
      throw new Error(
        `Hawk auto-fix changed ${repairState.files.size} files; the limit is ${maxFiles}.`
      );
    }
    const stats = await changedLineStats(resolvedWorkspace, runner);
    const repairStats = stats.filter((entry) =>
      repairState.files.has(entry.file)
    );
    const changedLines = repairStats.reduce(
      (total, entry) => total + entry.added + entry.deleted,
      0
    );
    const maxChangedLines = boundedLimit(
      plan.autonomous.autoFix?.maxChangedLines,
      120,
      1,
      300
    );
    if (changedLines > maxChangedLines) {
      throw new Error(
        `Hawk auto-fix changed ${changedLines} source/config lines; the limit is ${maxChangedLines}.`
      );
    }
  } catch (error) {
    failure = error;
    files = files.length ? files : await changedFiles(resolvedWorkspace, runner);
  }
  const report = {
    adapter: plan.autonomous.adapter,
    attempts: repairState.attempts,
    change: updated.change,
    commands,
    error: failure ? String(failure.message || failure).slice(0, 4_000) : null,
    failures: repairState.failures,
    files,
    mode: plan.autonomous.mode || "version-fallback",
    packageName: plan.packageName,
    repairs: repairState.repairs,
    status: failure ? "failed" : "passed",
    targetVersion: selectedVersion
  };
  await fs.mkdir(resolvedReportDirectory, { recursive: true });
  await Promise.all([
    fs.writeFile(
      path.join(resolvedReportDirectory, "remediation-execution.json"),
      `${JSON.stringify(report, null, 2)}\n`
    ),
    fs.writeFile(
      path.join(resolvedReportDirectory, "remediation-execution.md"),
      `${markdownReport({
        attempts: repairState.attempts,
        change: updated.change,
        commands,
        error: failure,
        files,
        plan,
        repairs: repairState.repairs,
        status: report.status
      })}\n`
    )
  ]);
  if (failure) {
    throw failure;
  }
  return report;
}

async function main() {
  const planPath = path.resolve(
    process.env.HAWK_PLAN_PATH || ".reports/remediation-plan.json"
  );
  const workspace = process.env.HAWK_TARGET_WORKSPACE;
  if (!workspace) {
    throw new Error("HAWK_TARGET_WORKSPACE is required.");
  }
  const plan = JSON.parse(await fs.readFile(planPath, "utf8"));
  await executeRemediation({
    plan,
    reportDirectory: path.dirname(planPath),
    workspace
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}
