import assert from "node:assert/strict";
import test from "node:test";

import {
  buildTestPlan,
  detectEcosystems,
  summarizeSpdxGraph
} from "./dependency-graph.mjs";

test("detectEcosystems finds every supported dependency family", () => {
  const ecosystems = detectEcosystems([
    "package-lock.json",
    "composer.lock",
    "Dockerfile",
    ".github/workflows/ci.yml",
    "requirements.txt",
    "pom.xml",
    "src/App.csproj"
  ]);
  assert.deepEqual(
    ecosystems.map((ecosystem) => ecosystem.id),
    [
      "npm",
      "composer",
      "docker",
      "github-actions",
      "python",
      "maven",
      "nuget"
    ]
  );
  assert.equal(buildTestPlan(["README.md"]).supported, false);
});

test("summarizeSpdxGraph separates direct and transitive dependencies", () => {
  const graph = summarizeSpdxGraph({
    documentDescribes: ["SPDXRef-Root"],
    packages: [
      { name: "app", SPDXID: "SPDXRef-Root" },
      { name: "direct", SPDXID: "SPDXRef-Direct" },
      { name: "transitive", SPDXID: "SPDXRef-Transitive" },
      { name: "unclassified", SPDXID: "SPDXRef-Unknown" }
    ],
    relationships: [
      {
        relatedSpdxElement: "SPDXRef-Direct",
        relationshipType: "DEPENDS_ON",
        spdxElementId: "SPDXRef-Root"
      },
      {
        relatedSpdxElement: "SPDXRef-Transitive",
        relationshipType: "DEPENDS_ON",
        spdxElementId: "SPDXRef-Direct"
      }
    ]
  });

  assert.deepEqual(graph.direct, ["direct"]);
  assert.deepEqual(graph.transitive, ["transitive"]);
  assert.deepEqual(graph.unknown, ["unclassified"]);
  assert.equal(graph.total, 3);
  assert.equal(graph.edges, 2);
});
