import assert from "node:assert/strict";
import test from "node:test";

import {
  assessRepository,
  buildCsv,
  buildHtmlReport,
  buildMarkdown,
  calculateGovernanceScore,
  calculateOrganizationScore,
  classifyPullChecks,
  contentUsesCentralPolicy,
  countAlertSeverities,
  evaluateSecuritySla,
  parseNextLink,
  scoreGovernance,
  shouldNotifySlack,
  summarize,
  closeSupersededWeeklyDigests,
  weeklyReportTitle
} from "./report.mjs";

const repositories = [
  {
    dashboardState: "open",
    dashboardUrl: "https://github.com/Cybrense-IT-Services/alpha/issues/1",
    dashboardRequired: true,
    failedUpdatePulls: 1,
    governance: {
      branchProtection: true,
      ci: true,
      codeowners: true,
      codeql: true,
      contributing: false,
      canary: true,
      dependencyPolicy: true,
      license: true,
      secretScanning: true,
      securityPolicy: false
    },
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
    securitySla: {
      bySeverity: { critical: 0, high: 0, medium: 0, low: 0, unknown: 0 },
      oldestAgeHours: 2,
      total: 0
    },
    sbom: {
      available: true,
      blockedLicenses: 0,
      packageCount: 20,
      unknownLicenses: 2
    },
    staleUpdatePulls: 1,
    url: "https://github.com/Cybrense-IT-Services/alpha"
  },
  {
    dashboardState: "closed",
    dashboardUrl: "https://github.com/Cybrense-IT-Services/beta/issues/1",
    dashboardRequired: true,
    inspectionError: null,
    governance: {
      branchProtection: true,
      ci: true,
      codeowners: true,
      codeql: false,
      contributing: true,
      canary: false,
      dependencyPolicy: true,
      license: true,
      secretScanning: null,
      securityPolicy: true
    },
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
    securitySla: {
      bySeverity: { critical: 0, high: 0, medium: 0, low: 0, unknown: 0 },
      oldestAgeHours: 0,
      total: 0
    },
    sbom: {
      available: false,
      blockedLicenses: 0,
      packageCount: 0,
      unknownLicenses: 0
    },
    staleUpdatePulls: 0,
    url: "https://github.com/Cybrense-IT-Services/beta"
  }
];

test("summarize counts repository health data", () => {
  assert.deepEqual(summarize(repositories), {
    closedDashboards: 1,
    dashboards: 2,
    failedUpdatePulls: 1,
    governanceAttention: 0,
    governanceScore: 90,
    canaryRepositories: 1,
    blockedPackageLicenses: 0,
    codeqlRepositories: 1,
    highRiskRepositories: 1,
    highSecurityAlerts: 1,
    inspectionErrors: 0,
    maintenanceScore: 77,
    openDashboards: 1,
    openUpdatePulls: 2,
    pendingUpdatePulls: 0,
    repositories: 2,
    criticalSecurityAlerts: 0,
    criticalPriorityRepositories: 0,
    overdueSecurityAlerts: 0,
    securityAlerts: 1,
    securityControlGaps: 0,
    secretScanningRepositories: 1,
    secretScanningUnknown: 1,
    securityUnknown: 1,
    sbomRepositories: 1,
    staleUpdatePulls: 1,
    trackedPackages: 20,
    unknownPackageLicenses: 2
  });
});

test("weeklyReportTitle uses an ISO week identifier", () => {
  assert.equal(
    weeklyReportTitle(new Date("2026-07-17T12:00:00.000Z")),
    "Hawk Weekly Dependency Digest - 2026-W29"
  );
});

test("closeSupersededWeeklyDigests keeps only the current weekly issue open", async () => {
  const calls = [];
  const client = {
    async request(route, options) {
      calls.push({ options, route });
      return {};
    }
  };
  const closed = await closeSupersededWeeklyDigests(
    client,
    "Cybrense-IT-Services/Hawk",
    [
      {
        labels: [{ name: "weekly-digest" }],
        number: 67,
        state: "open",
        title: "Hawk Weekly Dependency Digest - 2026-W29"
      },
      {
        labels: [{ name: "weekly-digest" }],
        number: 70,
        state: "open",
        title: "Hawk Weekly Dependency Digest - 2026-W30"
      },
      {
        labels: [{ name: "maintenance-report" }],
        number: 1,
        state: "open",
        title: "Hawk Organization Dependency Health"
      }
    ],
    70
  );
  assert.deepEqual(closed, [67]);
  assert.equal(calls.length, 1);
  assert.equal(
    calls[0].route,
    "/repos/Cybrense-IT-Services/Hawk/issues/67"
  );
  assert.deepEqual(JSON.parse(calls[0].options.body), {
    state: "closed",
    state_reason: "completed"
  });
});

test("buildMarkdown creates the central GitHub health report", () => {
  const markdown = buildMarkdown({
    generatedAt: "2026-07-17T12:00:00.000Z",
    mode: "apply",
    organization: "Cybrense-IT-Services",
    outcome: "success",
    repositories,
    runUrl: "https://github.com/example/run"
  });

  assert.match(markdown, /Hawk Organization Dependency Health/);
  assert.match(markdown, /Organization health score/);
  assert.match(markdown, /Governance score/);
  assert.match(markdown, /Repositories with SPDX SBOM/);
  assert.match(markdown, /Priority queue/);
  assert.match(markdown, /High/);
  assert.match(markdown, /77\/100/);
  assert.match(markdown, /Closed \/ up to date/);
  assert.match(markdown, /New package releases must pass a three-day stability window/);
  assert.match(markdown, /Weekly performance/);
  assert.match(markdown, /Security SLA compliance/);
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

test("evaluateSecuritySla finds overdue alerts by severity", () => {
  const now = Date.parse("2026-07-17T12:00:00.000Z");
  assert.deepEqual(
    evaluateSecuritySla(
      [
        {
          created_at: "2026-07-16T10:00:00.000Z",
          security_advisory: { severity: "critical" }
        },
        {
          created_at: "2026-07-15T12:00:00.000Z",
          security_advisory: { severity: "high" }
        },
        {
          created_at: "2026-07-01T12:00:00.000Z",
          security_advisory: { severity: "moderate" }
        }
      ],
      now
    ),
    {
      bySeverity: { critical: 1, high: 0, medium: 1, low: 0, unknown: 0 },
      oldestAgeHours: 384,
      total: 2
    }
  );
});

test("scoreGovernance uses weighted known checks without penalizing unknowns", () => {
  assert.deepEqual(scoreGovernance(repositories[0].governance), {
    gaps: ["security policy", "contributing guide"],
    score: 80,
    unknown: []
  });
  assert.equal(calculateGovernanceScore(repositories), 90);
  assert.equal(
    scoreGovernance({
      branchProtection: null,
      ci: null,
      dependencyPolicy: true
    }).score,
    100
  );
});

test("contentUsesCentralPolicy detects policy drift", () => {
  assert.equal(
    contentUsesCentralPolicy(
      '{"extends":["github>Cybrense-IT-Services/Hawk"]}'
    ),
    true
  );
  assert.equal(
    contentUsesCentralPolicy(
      '{"extends":["github>Cybrense-IT-Services/cybrense-maintainer"]}'
    ),
    true
  );
  assert.equal(
    contentUsesCentralPolicy(
      '{"description":["Managed by Hawk dependency automation"],"extends":["config:recommended"]}'
    ),
    true
  );
  assert.equal(contentUsesCentralPolicy('{"extends":["config:recommended"]}'), false);
});

test("assessRepository creates an actionable risk score", () => {
  const risk = assessRepository(repositories[0]);
  assert.equal(risk.level, "High");
  assert.equal(risk.score, 57);
  assert.match(risk.reasons.join(" "), /failed checks/);
  assert.equal(calculateOrganizationScore(repositories), 77);
});

test("assessRepository respects optional dashboards and blocks license violations", () => {
  const optionalDashboard = {
    dashboardRequired: false,
    failedUpdatePulls: 0,
    governance: {},
    inspectionError: null,
    openUpdatePulls: 0,
    pendingUpdatePulls: 0,
    sbom: { blockedLicenses: 0 },
    securityAlerts: 0,
    securityBreakdown: {},
    staleUpdatePulls: 0
  };
  assert.equal(assessRepository(optionalDashboard).score, 100);
  const blocked = assessRepository({
    ...optionalDashboard,
    sbom: { blockedLicenses: 1 }
  });
  assert.equal(blocked.level, "High");
  assert.match(blocked.reasons[0], /license policy violation/);
});

test("HTML and CSV reports include portable repository health data", () => {
  const input = {
    generatedAt: "2026-07-17T12:00:00.000Z",
    mode: "health-check",
    organization: "Cybrense-IT-Services",
    outcome: "success",
    repositories,
    runUrl: "https://github.com/example/run"
  };
  const html = buildHtmlReport(input);
  const csv = buildCsv(repositories);

  assert.match(html, /<meta name="viewport"/);
  assert.match(html, /Priority queue/);
  assert.match(html, /Governance/);
  assert.match(csv, /"Governance score"/);
  assert.match(csv, /"SBOM packages"/);
  assert.match(csv, /"alpha","High","57","80"/);
});

test("Slack notifications are quiet unless action is required", () => {
  assert.equal(
    shouldNotifySlack({
      criticalSecurityAlerts: 0,
      failedUpdatePulls: 0,
      highRiskRepositories: 0,
      highSecurityAlerts: 0,
      inspectionErrors: 0,
      overdueSecurityAlerts: 0
    }),
    false
  );
  assert.equal(
    shouldNotifySlack({
      criticalSecurityAlerts: 0,
      failedUpdatePulls: 1,
      highRiskRepositories: 0,
      highSecurityAlerts: 0,
      inspectionErrors: 0,
      overdueSecurityAlerts: 0
    }),
    true
  );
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
