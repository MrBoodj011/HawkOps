import assert from "node:assert/strict";
import test from "node:test";

import { executeIncidentResponse } from "./incident-response.mjs";

test("incident response closes only trusted matching PRs and freezes the dashboard", async () => {
  const calls = [];
  const fetchImplementation = async (url, options = {}) => {
    calls.push({ options, url });
    let value = {};
    if (url.includes("/pulls?")) {
      value = [
        {
          body: "Update unsafe-package from 1 to 2",
          head: { ref: "renovate/unsafe-package-2.x" },
          number: 7,
          title: "Update unsafe-package",
          user: { login: "hawkops-maintainer[bot]" }
        },
        {
          body: "Unrelated work",
          head: { ref: "feature" },
          number: 8,
          title: "Feature",
          user: { login: "developer" }
        }
      ];
    } else if (url.includes("/issues?")) {
      value = [
        {
          number: 4,
          title: "HawkOps Dependency Dashboard"
        }
      ];
    }
    return {
      ok: true,
      status: 200,
      text: async () => JSON.stringify(value)
    };
  };
  const value = await executeIncidentResponse({
    affectedPackages: ["unsafe-package"],
    fetchImplementation,
    repositories: ["Example/app"],
    token: "token",
    vulnerability: "CVE-2026-12345"
  });
  assert.deepEqual(value.results[0].closedPulls, [7]);
  assert.equal(value.results[0].dashboardNotified, true);
  assert.equal(
    calls.filter((call) => call.options.method === "PATCH").length,
    1
  );
  const comment = calls.find((call) => call.url.endsWith("/comments"));
  assert.match(JSON.parse(comment.options.body).body, /hawk-freeze:/);
});

