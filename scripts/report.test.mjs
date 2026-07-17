import assert from "node:assert/strict";
import test from "node:test";

import {
  assessRepository,
  buildMarkdown,
  calculateOrganizationScore,
  classifyPullChecks,
  countAlertSeverities,
  parseNextLink,
  summarize
} from "./report.mjs";

const repositories = [
  {
    dashboardState: "open",
    dashboardUrl: "https://github.com/Cybrense-IT-Services/alpha/issues/1",
    failedUpdatePulls: 1,
    inspectionError: null,
    name: "alpha",
    openUpdatePulls: 2,
    pendingUpdatePulls: 0,
    securityBreakdown: {
      critical: 0,
      high: 1,
      medium: 0,
      low: 0,
      unknown: 0
    },
    securityAlerts: 1,
    staleUpdatePulls: 1,
    url: "https://github.com/Cybrense-IT-Services/alpha"
  },
  {
    dashboardState: "closed",
    dashboardUrl: "https://github.com/Cybrense-IT-Services/beta/issues/1",
    inspectionError: null,
    name: "beta",
    openUpdatePulls: 0,
    failedUpdatePulls: 0,
    pendingUpdatePulls: 0,
    securityBreakdown: {
      critical: 0,
      high: 0,
      medium: 0,
      low: 0,
      unknown: 0
    },
    securityAlerts: null,
    staleUpdatePulls: 0,
    url: "https://github.com/Cybrense-IT-Services/beta"
  }
];

test("summarize counts repository health data", () => {
  assert.deepEqual(summarize(repositories), {
    closedDashboards: 1,
    dashboards: 2,
    failedUpdatePulls: 1,
    highRiskRepositories: 1,
    highSecurityAlerts: 1,
    inspectionErrors: 0,
    maintenanceScore: 77,
    openDashboards: 1,
    openUpdatePulls: 2,
    pendingUpdatePulls: 0,
    repositories: 2,
    criticalSecurityAlerts: 0,
    securityAlerts: 1,
    securityUnknown: 1,
    staleUpdatePulls: 1
  });
});

test("buildMarkdown creates the central dashboard", () => {
  const markdown = buildMarkdown({
    generatedAt: "2026-07-17T12:00:00.000Z",
    mode: "apply",
    organization: "Cybrense-IT-Services",
    outcome: "success",
    repositories,
    runUrl: "https://github.com/example/run"
  });

  assert.match(markdown, /Cybrense Organization Dependency Health/);
  assert.match(markdown, /Maintenance score/);
  assert.match(markdown, /Priority queue/);
  assert.match(markdown, /High/);
  assert.match(markdown, /77\/100/);
  assert.match(markdown, /Closed \/ up to date/);
  assert.match(markdown, /New package releases must pass a three-day stability window/);
  assert.match(markdown, /Open workflow run/);
});

test("classifyPullChecks prioritizes failed and pending signals", () => {
  assert.equal(
    classifyPullChecks([{ status: "completed", conclusion: "failure" }], []),
    "failed"
  );
  assert.equal(
    classifyPullChecks([{ status: "in_progress", conclusion: null }], []),
    "pending"
  );
  assert.equal(
    classifyPullChecks([{ status: "completed", conclusion: "success" }], []),
    "passing"
  );
  assert.equal(classifyPullChecks([], []), "none");
});

test("countAlertSeverities normalizes GitHub severity names", () => {
  assert.deepEqual(
    countAlertSeverities([
      { security_advisory: { severity: "critical" } },
      { security_advisory: { severity: "high" } },
      { security_advisory: { severity: "moderate" } },
      { security_advisory: { severity: "low" } },
      { security_advisory: {} }
    ]),
    { critical: 1, high: 1, medium: 1, low: 1, unknown: 1 }
  );
});

test("assessRepository creates an actionable risk score", () => {
  const risk = assessRepository(repositories[0]);
  assert.equal(risk.level, "High");
  assert.equal(risk.score, 57);
  assert.match(risk.reasons.join(" "), /failed checks/);
  assert.equal(calculateOrganizationScore(repositories), 77);
});

test("parseNextLink supports cursor-based GitHub pagination", () => {
  const link =
    '<https://api.github.com/repos/example/repo/dependabot/alerts?after=abc&first=100>; rel="next", ' +
    '<https://api.github.com/repos/example/repo/dependabot/alerts?before=xyz&last=100>; rel="prev"';

  assert.equal(
    parseNextLink(link),
    "/repos/example/repo/dependabot/alerts?after=abc&first=100"
  );
  assert.equal(parseNextLink(null), null);
});
