#!/usr/bin/env node

import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";

const minimumVersion = [11, 5, 1];

export function parseVersion(value) {
  const match = String(value).trim().match(/^(\d+)\.(\d+)\.(\d+)/);
  if (!match) {
    throw new Error(`Unrecognized npm version: ${value}`);
  }
  return match.slice(1).map(Number);
}

export function supportsTrustedPublishing(value) {
  const version = parseVersion(value);
  return version.some(
    (part, index) =>
      part > minimumVersion[index] &&
      version.slice(0, index).every((entry, offset) => entry === minimumVersion[offset])
  ) || version.every((part, index) => part === minimumVersion[index]);
}

export function npmExecution(
  platform = process.platform,
  commandInterpreter = process.env.ComSpec
) {
  if (platform === "win32") {
    return {
      command: commandInterpreter || "cmd.exe",
      args: ["/d", "/s", "/c", "npm --version"]
    };
  }
  return {
    command: "npm",
    args: ["--version"]
  };
}

export function main() {
  const execution = npmExecution();
  const version = execFileSync(execution.command, execution.args, {
    encoding: "utf8",
    shell: false,
    stdio: ["ignore", "pipe", "inherit"]
  }).trim();
  if (!supportsTrustedPublishing(version)) {
    throw new Error(
      `npm ${version} cannot use trusted publishing. HawkOps requires npm >= ${minimumVersion.join(".")}.`
    );
  }
  console.log(`npm ${version} supports OIDC trusted publishing.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    main();
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
