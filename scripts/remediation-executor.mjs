import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { generateCharacterizationTests } from "./test-generation.mjs";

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
  { cwd, sanitizeEnvironment = false, timeoutMs = 10 * 60_000 } = {}
) {
  return new Promise((resolve, reject) => {
    const environment = sanitizeEnvironment
      ? Object.fromEntries(
          [
            "CI",
            "HOME",
            "LANG",
            "LC_ALL",
            "PATH",
            "PATHEXT",
            "SystemRoot",
            "TEMP",
            "TMP",
            "USERPROFILE",
            "WINDIR"
          ]
            .filter((name) => process.env[name] != null)
            .map((name) => [name, process.env[name]])
        )
      : { ...process.env };
    const child = spawn(command, args, {
      cwd,
      env: {
        ...environment,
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

function testCommands(adapter, manifest, generatedTests = []) {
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
      ...["check", "test", "build"]
        .filter((name) => scripts[name])
        .map((name) => ({
          args: ["run", name],
          command: "npm",
          label: `npm ${name}`
        })),
      ...(generatedTests.length
        ? [
            {
              args: ["--test", ...generatedTests],
              command: process.execPath,
              label: "Hawk generated characterization tests",
              sanitizeEnvironment: true
            }
          ]
        : [])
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

function markdownReport({
  change,
  commands,
  error,
  files,
  plan,
  status,
  testGeneration
}) {
  return [
    "<!-- hawk-remediation-execution:v1 -->",
    "## Hawk autonomous remediation evidence",
    "",
    `- Result: **${status}**`,
    `- Package: \`${plan.packageName}\``,
    `- Adapter: \`${plan.autonomous.adapter}\``,
    `- Version: \`${change?.previous || plan.current}\` -> \`${change?.next || plan.fallbackVersion}\``,
    `- Changed files: ${files.length ? files.map((file) => `\`${file}\``).join(", ") : "none"}`,
    `- Verified commands: ${commands.length ? commands.map((command) => `\`${command}\``).join(", ") : "none"}`,
    `- Generated tests: ${
      testGeneration.generated.length
        ? testGeneration.generated
            .map(
              (entry) =>
                `\`${entry.testFile}\` for \`${entry.sourceFile}\` (${entry.contractCount} public exports)`
            )
            .join(", ")
        : "none"
    }`,
    `- Coverage-generation limits: ${
      testGeneration.skipped.length
        ? testGeneration.skipped
            .map((entry) => `\`${entry.sourceFile}\`: ${entry.reason}`)
            .join("; ")
        : "none"
    }`,
    ...(error ? [`- Failure: ${String(error.message || error).split(/\r?\n/)[0]}`] : []),
    "",
    "Hawk used argument arrays with shell execution disabled. No install lifecycle scripts were allowed. Generated tests ran with token and secret environment variables removed.",
    "",
    "Generated tests preserve the statically detectable public module contract and module-load behavior. They do not claim full business-logic coverage.",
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
  const updated = updateManifest({
    adapter: plan.autonomous.adapter,
    content: original,
    packageName: plan.packageName,
    version: plan.fallbackVersion
  });
  const commands = [];
  let files = [];
  let failure;
  let testGeneration = {
    generated: [],
    mode: "public-contract",
    skipped: plan.autonomous.testGeneration?.unsupported || []
  };
  try {
    testGeneration = await generateCharacterizationTests({
      testGeneration: plan.autonomous.testGeneration,
      workspace: resolvedWorkspace
    });
    await fs.writeFile(manifestPath, updated.content);
    const lockfile = lockfileCommand(
      plan.autonomous.adapter,
      plan.packageName
    );
    await runner(lockfile.command, lockfile.args, { cwd: resolvedWorkspace });
    commands.push([lockfile.command, ...lockfile.args].join(" "));
    const parsedManifest = JSON.parse(
      await fs.readFile(manifestPath, "utf8")
    );
    const generatedTests = testGeneration.generated.map(
      (entry) => entry.testFile
    );
    for (const command of testCommands(
      plan.autonomous.adapter,
      parsedManifest,
      generatedTests
    )) {
      await runner(command.command, command.args, {
        cwd: resolvedWorkspace,
        sanitizeEnvironment: command.sanitizeEnvironment === true
      });
      commands.push(
        command.label === "Hawk generated characterization tests"
          ? `node --test ${generatedTests.join(" ")}`
          : [command.command, ...command.args].join(" ")
      );
    }
    const finalManifest = JSON.parse(await fs.readFile(manifestPath, "utf8"));
    validateManifestMutation({
      adapter: plan.autonomous.adapter,
      finalDocument: finalManifest,
      originalDocument,
      packageName: plan.packageName,
      version: plan.fallbackVersion
    });
    files = await changedFiles(resolvedWorkspace, runner);
    const allowed = new Set(plan.autonomous.allowedFiles || []);
    const unexpected = files.filter((file) => !allowed.has(file));
    if (unexpected.length) {
      throw new Error(
        `Guarded remediation changed unexpected files: ${unexpected.join(", ")}.`
      );
    }
    if (!files.includes(manifestName)) {
      throw new Error("The guarded remediation did not update its manifest.");
    }
  } catch (error) {
    failure = error;
    files = files.length ? files : await changedFiles(resolvedWorkspace, runner);
  }
  const report = {
    adapter: plan.autonomous.adapter,
    change: updated.change,
    commands,
    error: failure ? String(failure.message || failure).slice(0, 4_000) : null,
    files,
    packageName: plan.packageName,
    status: failure ? "failed" : "passed",
    targetVersion: plan.fallbackVersion,
    testGeneration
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
        change: updated.change,
        commands,
        error: failure,
        files,
        plan,
        status: report.status,
        testGeneration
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
