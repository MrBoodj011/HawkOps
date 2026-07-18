import assert from "node:assert/strict";
import test from "node:test";

import {
  buildDoctorReport,
  buildPreviewReport
} from "./repository-inspection.mjs";

test("doctor reports missing installation and repository controls", () => {
  const report = buildDoctorReport({
    files: ["package-lock.json"],
    permissions: { contents: "read" },
    repository: "Cybrense-IT-Services/example",
    security: { dependabot: false, secretScanning: false },
    automationActive: true,
    workflows: []
  });
  assert.match(report, /Attention required/);
  assert.match(report, /expected write/);
  assert.match(report, /Secret scanning is disabled/);
});

test("preview remains a read-only report", () => {
  const report = buildPreviewReport({
    packageName: "react",
    pulls: [],
    sbom: { packages: [{ name: "react" }] }
  });
  assert.match(report, /No branch or pull request was created/);
  assert.match(report, /Package found in SBOM: \*\*yes\*\*/);
});
