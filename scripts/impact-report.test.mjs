import assert from "node:assert/strict";
import test from "node:test";

import {
  collectOrganizationImpact,
  renderImpactReport
} from "./impact-report.mjs";

test("organization impact collector ranks repositories from live SBOM evidence", async () => {
  const fetchImplementation = async (url) => {
    const repositoryList = url.includes("/orgs/Example/repos");
    const impactEvidence = url.includes("/contents/.github/hawk-impact.json");
    const result = repositoryList
      ? [
          {
            archived: false,
            fork: false,
            full_name: "Example/api",
            name: "api",
            topics: ["payments"]
          }
        ]
      : impactEvidence
        ? {
            content: Buffer.from(
              JSON.stringify({
                apis: ["shared-api"],
                consumes: ["identity-contract"],
                dependsOnRepositories: ["Example/identity"],
                provides: ["checkout-api"],
                services: ["checkout"]
              })
            ).toString("base64")
          }
      : {
          sbom: {
            documentDescribes: ["SPDXRef-Root"],
            packages: [
              {
                name: "api",
                SPDXID: "SPDXRef-Root"
              },
              {
                externalRefs: [
                  {
                    referenceLocator: "pkg:docker/example/runtime@1"
                  }
                ],
                name: "shared-lib",
                SPDXID: "SPDXRef-Shared"
              }
            ]
          }
        };
    return {
      json: async () => result,
      ok: true,
      status: 200
    };
  };
  const value = await collectOrganizationImpact({
    changedPackages: ["shared-lib"],
    fetchImplementation,
    organization: "Example",
    token: "token"
  });
  assert.equal(value.impacted[0].repository, "Example/api");
  assert.equal(value.impacted[0].images.length, 1);
  assert.deepEqual(value.impacted[0].services, [
    "api",
    "payments",
    "checkout"
  ]);
  assert.deepEqual(value.inventory[0].consumes, [
    "shared-lib",
    "shared-api",
    "identity-contract"
  ]);
  assert.deepEqual(value.inventory[0].provides, ["api", "checkout-api"]);
  assert.deepEqual(value.inventory[0].dependsOnRepositories, [
    "Example/identity"
  ]);
  assert.match(renderImpactReport(value), /Example\/api/);
});
