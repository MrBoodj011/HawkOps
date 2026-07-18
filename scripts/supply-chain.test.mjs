import assert from "node:assert/strict";
import test from "node:test";

import {
  assessPackageReputation,
  classifyVulnerabilityPriority,
  evaluateLicensePolicy
} from "./supply-chain.mjs";

test("license policy blocks denied and strict unknown licenses", () => {
  const result = evaluateLicensePolicy(
    [
      { licenseConcluded: "MIT", name: "safe" },
      { licenseConcluded: "SSPL-1.0", name: "restricted" },
      { licenseConcluded: "NOASSERTION", name: "unknown" }
    ],
    { denied: ["SSPL-1.0"], unknown: "block" }
  );
  assert.equal(result.compliant, false);
  assert.equal(result.unknown, 1);
  assert.deepEqual(
    result.blocked.map((violation) => violation.package),
    ["restricted", "unknown"]
  );
});

test("vulnerability priority combines severity, exploitation, and patch data", () => {
  assert.deepEqual(
    classifyVulnerabilityPriority({
      cisaKev: true,
      epss: 0.92,
      security_advisory: { severity: "high" },
      security_vulnerability: {
        first_patched_version: { identifier: "2.0.1" }
      }
    }),
    {
      knownExploited: true,
      level: "critical",
      patchAvailable: true,
      score: 100,
      severity: "high"
    }
  );
});

test("package reputation highlights deprecated single-maintainer packages", () => {
  const result = assessPackageReputation(
    {
      deprecated: "Use another package",
      latestPublishedAt: "2026-07-17T12:00:00.000Z",
      maintainers: [{ name: "one" }],
      provenance: false,
      weeklyDownloads: 20
    },
    Date.parse("2026-07-18T12:00:00.000Z")
  );
  assert.equal(result.level, "high-risk");
  assert.equal(result.score, 5);
  assert.match(result.reasons.join(" "), /deprecated/);
});
