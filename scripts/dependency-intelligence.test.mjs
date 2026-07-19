import assert from "node:assert/strict";
import test from "node:test";

import {
  assessDependencyPull,
  buildDependencyExplanation,
  createFreezeRecord,
  createSnoozeRecord,
  createZeroDayRecord,
  decodeSnoozeMarkers,
  decodeZeroDayMarkers,
  encodeFreezeMarker,
  encodeSnoozeMarker,
  encodeZeroDayMarker,
  parseDashboardCommand,
  resolveActiveSnoozes,
  resolveActiveZeroDayRecords,
  resolveRepositoryFreeze,
  fetchNpmPackageReputation
} from "./dependency-intelligence.mjs";

test("parseDashboardCommand accepts strict explain and snooze commands", () => {
  assert.deepEqual(parseDashboardCommand("/hawk explain @scope/package"), {
    name: "explain",
    packageName: "@scope/package"
  });
  assert.deepEqual(parseDashboardCommand("/hawk snooze react 14"), {
    days: 14,
    name: "snooze",
    packageName: "react"
  });
  assert.deepEqual(parseDashboardCommand("/hawk unsnooze ghcr.io/org/app"), {
    name: "unsnooze",
    packageName: "ghcr.io/org/app"
  });
  assert.deepEqual(parseDashboardCommand("/hawk preview react"), {
    name: "preview",
    packageName: "react"
  });
  assert.deepEqual(parseDashboardCommand("/hawk doctor"), { name: "doctor" });
  assert.deepEqual(parseDashboardCommand("/hawk freeze"), { name: "freeze" });
  assert.deepEqual(parseDashboardCommand("/hawk unfreeze"), {
    name: "unfreeze"
  });
  assert.deepEqual(parseDashboardCommand("/hawk rollback-last"), {
    name: "rollback-last"
  });
  assert.equal(parseDashboardCommand("/hawk snooze react 0"), null);
  assert.equal(parseDashboardCommand("/hawk snooze react 91"), null);
  assert.equal(parseDashboardCommand("/hawk explain ../../secret"), null);
  assert.equal(parseDashboardCommand("/hawk explain react extra"), null);
});

test("repository freeze markers resolve to the latest operator decision", () => {
  const frozen = createFreezeRecord({
    actor: "maintainer",
    createdAt: "2026-07-18T10:00:00.000Z"
  });
  const unfrozen = createFreezeRecord({
    active: false,
    actor: "maintainer",
    createdAt: "2026-07-18T11:00:00.000Z",
    reason: "Maintenance resumed"
  });
  const resolved = resolveRepositoryFreeze([
    { body: encodeFreezeMarker(frozen) },
    { body: encodeFreezeMarker(unfrozen) }
  ]);
  assert.equal(resolved.active, false);
  assert.equal(resolved.reason, "Maintenance resumed");
});

test("zero-day markers retain only the latest active package decision", () => {
  const active = createZeroDayRecord({
    actor: "cybrense-hawk[bot]",
    advisoryId: "CVE-2026-12345",
    affectedVersion: "1.4.0",
    createdAt: "2026-07-19T10:00:00.000Z",
    ecosystem: "npm",
    fixedVersion: "1.4.2",
    packageName: "unsafe-package",
    remediationDispatched: true
  });
  const resolved = createZeroDayRecord({
    active: false,
    actor: "security-maintainer",
    advisoryId: "CVE-2026-12345",
    affectedVersion: "1.4.0",
    createdAt: "2026-07-19T11:00:00.000Z",
    ecosystem: "npm",
    fixedVersion: "1.4.2",
    packageName: "unsafe-package"
  });
  const comments = [
    { body: encodeZeroDayMarker(active) },
    { body: encodeZeroDayMarker(resolved) }
  ];
  assert.equal(decodeZeroDayMarkers(comments[0].body).length, 1);
  assert.deepEqual(resolveActiveZeroDayRecords(comments), []);
});

test("malformed zero-day records are ignored", () => {
  const marker = `<!-- hawk-zero-day:${Buffer.from(
    JSON.stringify({
      active: true,
      actor: "attacker",
      advisoryId: "not valid with spaces",
      affectedVersion: "1.0.0",
      createdAt: new Date().toISOString(),
      fixedVersion: null,
      packageName: "package",
      remediationDispatched: false,
      version: 1
    })
  ).toString("base64url")} -->`;
  assert.deepEqual(decodeZeroDayMarkers(marker), []);
});

test("assessDependencyPull honors labels and detects major risk", () => {
  assert.deepEqual(
    assessDependencyPull({
      labels: [{ name: "risk-score:20" }, { name: "risk-score:95" }],
      title: "fix(deps): patch vulnerable package"
    }),
    { level: "critical", score: 95 }
  );
  assert.deepEqual(
    assessDependencyPull({
      labels: [{ name: "risk-score:20" }],
      title: "chore(deps): update react"
    }),
    { level: "low", score: 20 }
  );
  assert.deepEqual(
    assessDependencyPull({
      labels: [],
      title: "chore(deps): update dependency eslint to v10 (major)"
    }),
    { level: "high", score: 85 }
  );
  assert.deepEqual(
    assessDependencyPull({
      labels: [],
      title: "chore(deps): update non-major dependencies"
    }),
    { level: "moderate", score: 60 }
  );
});

test("buildDependencyExplanation reports evidence without inventing safety", () => {
  const body = buildDependencyExplanation({
    packageName: "eslint",
    pulls: [
      {
        body: "This is a major update with migration required.",
        html_url: "https://github.com/example/repo/pull/4",
        labels: [{ name: "risk-score:80" }],
        number: 4,
        title: "chore(deps): update dependency eslint to v10"
      }
    ]
  });
  assert.match(body, /high \(80\/100\)/);
  assert.match(body, /Breaking-change indicators: \*\*detected\*\*/);
  assert.match(body, /pull\/4/);

  const missing = buildDependencyExplanation({
    dashboardBody: "- [ ] update react",
    packageName: "react"
  });
  assert.match(missing, /listed on the Dependency Dashboard/);
  assert.match(missing, /No breaking-change claim/);

  const nonMajor = buildDependencyExplanation({
    packageName: "framer-motion",
    pulls: [
      {
        body: "Routine grouped update including framer-motion.",
        html_url: "https://github.com/example/repo/pull/8",
        labels: [],
        number: 8,
        title: "chore(deps): update non-major dependencies"
      }
    ]
  });
  assert.match(nonMajor, /moderate \(60\/100\)/);
  assert.match(nonMajor, /Breaking-change indicators: \*\*not detected/);
});

test("snooze markers are auditable, reversible, and expiry-aware", () => {
  const first = createSnoozeRecord({
    actor: "maintainer",
    createdAt: "2026-07-01T00:00:00.000Z",
    days: 14,
    packageName: "react"
  });
  const marker = encodeSnoozeMarker(first);
  assert.deepEqual(decodeSnoozeMarkers(marker), [first]);
  assert.deepEqual(
    resolveActiveSnoozes([{ body: marker }], Date.parse("2026-07-05T00:00:00Z")),
    [first]
  );
  assert.deepEqual(
    resolveActiveSnoozes([{ body: marker }], Date.parse("2026-07-16T00:00:00Z")),
    []
  );

  const undo = createSnoozeRecord({
    active: false,
    actor: "maintainer",
    createdAt: "2026-07-02T00:00:00.000Z",
    packageName: "react"
  });
  assert.deepEqual(
    resolveActiveSnoozes(
      [{ body: marker }, { body: encodeSnoozeMarker(undo) }],
      Date.parse("2026-07-05T00:00:00Z")
    ),
    []
  );
});

test("npm reputation uses registry evidence without failing closed", async () => {
  const responses = [
    {
      "dist-tags": { latest: "2.0.0" },
      maintainers: [{ name: "one" }, { name: "two" }],
      time: { "2.0.0": "2026-07-01T00:00:00.000Z" },
      versions: {
        "2.0.0": { dist: { attestations: { url: "https://example.test" } } }
      }
    },
    { downloads: 5000 }
  ];
  const reputation = await fetchNpmPackageReputation(
    "example-package",
    async () => ({
      ok: true,
      text: async () => JSON.stringify(responses.shift())
    }),
    Date.parse("2026-07-18T00:00:00.000Z")
  );
  assert.equal(reputation.available, true);
  assert.equal(reputation.level, "trusted");
  assert.equal(reputation.weeklyDownloads, 5000);
});
