import assert from "node:assert/strict";
import test from "node:test";

import { buildMarkdown, parseNextLink, summarize } from "./report.mjs";

const repositories = [
  {
    dashboardState: "open",
    dashboardUrl: "https://github.com/Cybrense-IT-Services/alpha/issues/1",
    inspectionError: null,
    name: "alpha",
    openUpdatePulls: 2,
    securityAlerts: 1,
    url: "https://github.com/Cybrense-IT-Services/alpha"
  },
  {
    dashboardState: "closed",
    dashboardUrl: "https://github.com/Cybrense-IT-Services/beta/issues/1",
    inspectionError: null,
    name: "beta",
    openUpdatePulls: 0,
    securityAlerts: null,
    url: "https://github.com/Cybrense-IT-Services/beta"
  }
];

test("summarize counts repository health data", () => {
  assert.deepEqual(summarize(repositories), {
    closedDashboards: 1,
    dashboards: 2,
    inspectionErrors: 0,
    openDashboards: 1,
    openUpdatePulls: 2,
    repositories: 2,
    securityAlerts: 1,
    securityUnknown: 1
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
  assert.match(markdown, /Security attention/);
  assert.match(markdown, /Up to date/);
  assert.match(markdown, /Closed \/ up to date/);
  assert.match(markdown, /New package releases must pass a three-day stability window/);
  assert.match(markdown, /Open workflow run/);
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
