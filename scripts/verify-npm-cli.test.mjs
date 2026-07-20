import assert from "node:assert/strict";
import test from "node:test";

import {
  npmExecution,
  parseVersion,
  supportsTrustedPublishing
} from "./verify-npm-cli.mjs";

test("parseVersion accepts npm semantic versions", () => {
  assert.deepEqual(parseVersion("12.0.1\n"), [12, 0, 1]);
  assert.deepEqual(parseVersion("11.5.1"), [11, 5, 1]);
});

test("supportsTrustedPublishing enforces the npm OIDC minimum", () => {
  assert.equal(supportsTrustedPublishing("11.5.0"), false);
  assert.equal(supportsTrustedPublishing("11.5.1"), true);
  assert.equal(supportsTrustedPublishing("11.6.2"), true);
  assert.equal(supportsTrustedPublishing("12.0.0"), true);
});

test("parseVersion rejects unexpected command output", () => {
  assert.throws(() => parseVersion("unknown"), /Unrecognized npm version/);
});

test("npmExecution uses the platform-safe npm launcher", () => {
  assert.deepEqual(npmExecution("win32", "C:\\Windows\\System32\\cmd.exe"), {
    command: "C:\\Windows\\System32\\cmd.exe",
    args: ["/d", "/s", "/c", "npm --version"]
  });
  assert.deepEqual(npmExecution("linux"), {
    command: "npm",
    args: ["--version"]
  });
});
