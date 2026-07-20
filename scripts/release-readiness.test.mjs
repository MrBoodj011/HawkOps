import assert from "node:assert/strict";
import test from "node:test";

import {
  evaluateReleaseReadiness,
  renderReleaseReadiness
} from "./release-readiness.mjs";

const manifest = { version: "1.11.3" };
const lock = {
  packages: { "": { version: "1.11.3" } },
  version: "1.11.3"
};

test("matching release evidence is Safe", () => {
  const report = evaluateReleaseReadiness({
    changelog: "# Changelog\n\n## 1.11.3\n\n- Harden release evidence.\n",
    lock,
    manifest,
    releaseTag: "v1.11.3"
  });
  assert.equal(report.verdict, "Safe");
  assert.match(renderReleaseReadiness(report), /No release-integrity mismatch/);
});

test("a mismatched tag, lockfile, or changelog blocks publishing", () => {
  const report = evaluateReleaseReadiness({
    changelog: "# Changelog\n\n## 1.11.2\n",
    lock: { packages: { "": { version: "1.11.2" } }, version: "1.11.2" },
    manifest,
    releaseTag: "v1.12.0"
  });
  assert.equal(report.verdict, "Blocked");
  assert.equal(report.findings.length, 3);
});
