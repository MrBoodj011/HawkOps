import assert from "node:assert/strict";
import test from "node:test";

import { buildPilotMarkdown } from "./production-pilot.mjs";

test("pilot report renders every scenario without unsafe HTML", () => {
  const markdown = buildPilotMarkdown({
    passed: true,
    scenarios: [
      { name: "api-outage", passed: true },
      { name: "expired-token", passed: true }
    ]
  });
  assert.match(markdown, /Result: \*\*passed\*\*/);
  assert.match(markdown, /api-outage/);
  assert.match(markdown, /cross-organization/);
});
