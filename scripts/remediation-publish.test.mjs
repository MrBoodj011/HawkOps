import assert from "node:assert/strict";
import test from "node:test";

import {
  buildRemediationPull,
  publishRemediation
} from "./remediation-publish.mjs";

test("remediation pull remains review-gated and links its audit source", () => {
  const pull = buildRemediationPull({
    base: "main",
    body: "Evidence passed.",
    branch: "hawk/remediate-react-18.3.2-42",
    packageName: "react",
    sourcePull: 7,
    version: "18.3.2"
  });
  assert.equal(pull.maintainer_can_modify, false);
  assert.equal(pull.head, "hawk/remediate-react-18.3.2-42");
  assert.match(pull.body, /#7/);
  assert.match(pull.body, /never auto-merged/);
});

test("publisher rejects unsafe remediation branch metadata before GitHub access", async () => {
  await assert.rejects(
    publishRemediation({
      base: "main",
      branch: "feature/not-hawk",
      executionReport: "passed",
      packageName: "react",
      repository: "Example/app",
      sourcePull: 7,
      token: "secret",
      version: "18.3.2"
    }),
    /Unsafe HawkOps/
  );
});
