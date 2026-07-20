import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import {
  createDsseEnvelope,
  createOpenVex,
  createSlsaProvenance,
  generateSupplyChainAttestations,
  verifyDsseEnvelope
} from "./provenance.mjs";

test("SLSA provenance links artifacts to source and builder", () => {
  const provenance = createSlsaProvenance({
    artifacts: [{ content: "artifact", name: "sbom.json" }],
    build: { runId: "42" },
    repository: "Example/app",
    revision: "a".repeat(40)
  });
  assert.equal(provenance.predicateType, "https://slsa.dev/provenance/v1");
  assert.equal(provenance.subject[0].name, "sbom.json");
  assert.match(
    provenance.predicate.buildDefinition.resolvedDependencies[0].uri,
    /Example\/app/
  );
});

test("OpenVEX records affected and not-affected decisions", () => {
  const vex = createOpenVex({
    generatedAt: "2026-07-18T00:00:00.000Z",
    product: "pkg:npm/example@1.0.0",
    statements: [
      {
        justification: "vulnerable_code_not_in_execute_path",
        status: "not_affected",
        vulnerability: "CVE-2026-12345"
      }
    ]
  });
  assert.equal(vex.statements[0].status, "not_affected");
  assert.equal(
    vex.statements[0].justification,
    "vulnerable_code_not_in_execute_path"
  );
});

test("DSSE Ed25519 envelopes are tamper evident", () => {
  const { privateKey, publicKey } = crypto.generateKeyPairSync("ed25519");
  const envelope = createDsseEnvelope({
    payload: { statement: "trusted" },
    privateKey
  });
  assert.equal(verifyDsseEnvelope({ envelope, publicKey }), true);
  const tampered = {
    ...envelope,
    payload: Buffer.from('{"statement":"tampered"}').toString("base64")
  };
  assert.equal(verifyDsseEnvelope({ envelope: tampered, publicKey }), false);
});

test("attestation generator writes a verified SLSA, SBOM, and VEX bundle", async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "hawk-attestation-"));
  const { privateKey, publicKey } = crypto.generateKeyPairSync("ed25519");
  const result = await generateSupplyChainAttestations({
    outputDirectory: directory,
    privateKey,
    publicKey,
    repository: "Example/app",
    revision: "b".repeat(40),
    sbom: { packages: [] },
    vexStatements: []
  });
  assert.equal(
    verifyDsseEnvelope({ envelope: result.envelope, publicKey }),
    true
  );
  const files = await fs.readdir(directory);
  assert.deepEqual(files.sort(), [
    "hawk-provenance.dsse.json",
    "hawk-provenance.intoto.json",
    "hawk-sbom.spdx.json",
    "hawk-vex.openvex.json"
  ]);
});

test("keyless release evidence does not require or write a long-lived signature", async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "hawk-keyless-"));
  const result = await generateSupplyChainAttestations({
    outputDirectory: directory,
    repository: "Example/app",
    revision: "c".repeat(40),
    sbom: { packages: [] }
  });
  assert.equal(result.envelope, null);
  assert.deepEqual((await fs.readdir(directory)).sort(), [
    "hawk-provenance.intoto.json",
    "hawk-sbom.spdx.json",
    "hawk-vex.openvex.json"
  ]);
});

test("legacy signing cannot silently accept a partial key configuration", async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "hawk-partial-key-"));
  const { privateKey } = crypto.generateKeyPairSync("ed25519");
  await assert.rejects(
    generateSupplyChainAttestations({
      outputDirectory: directory,
      privateKey,
      repository: "Example/app",
      revision: "d".repeat(40),
      sbom: { packages: [] }
    }),
    /requires both/
  );
});
