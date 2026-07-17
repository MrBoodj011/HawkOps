import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { signComplianceBundle } from "./sign-report.mjs";
import { verifyComplianceBundle } from "./verify-report.mjs";

async function signedFixture() {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "hawk-verify-"));
  const { privateKey, publicKey } = crypto.generateKeyPairSync("ed25519");
  await fs.writeFile(path.join(directory, "health.json"), '{"healthy":true}\n');
  await fs.writeFile(path.join(directory, "health.md"), "# Healthy\n");
  await signComplianceBundle({
    directory,
    generatedAt: "2026-07-17T00:00:00.000Z",
    privateKey,
    publicKey
  });
  return { directory, publicKey };
}

test("verifyComplianceBundle validates the signature, hashes, and file set", async () => {
  const fixture = await signedFixture();
  try {
    const manifest = await verifyComplianceBundle(fixture);
    assert.equal(manifest.algorithm, "Ed25519");
    assert.deepEqual(
      manifest.files.map((file) => file.name),
      ["health.json", "health.md"]
    );
  } finally {
    await fs.rm(fixture.directory, { force: true, recursive: true });
  }
});

test("verifyComplianceBundle rejects modified report content", async () => {
  const fixture = await signedFixture();
  try {
    await fs.writeFile(
      path.join(fixture.directory, "health.json"),
      '{"healthy":false}\n'
    );
    await assert.rejects(
      verifyComplianceBundle(fixture),
      /file verification failed/
    );
  } finally {
    await fs.rm(fixture.directory, { force: true, recursive: true });
  }
});

test("verifyComplianceBundle rejects unsigned extra files", async () => {
  const fixture = await signedFixture();
  try {
    await fs.writeFile(path.join(fixture.directory, "extra.json"), "{}\n");
    await assert.rejects(
      verifyComplianceBundle(fixture),
      /missing or unlisted files/
    );
  } finally {
    await fs.rm(fixture.directory, { force: true, recursive: true });
  }
});

test("verifyComplianceBundle rejects cross-platform traversal entries", async () => {
  const fixture = await signedFixture();
  try {
    const manifestPath = path.join(
      fixture.directory,
      "compliance-manifest.json"
    );
    const manifest = JSON.parse(await fs.readFile(manifestPath, "utf8"));
    manifest.files[0].name = "..\\health.json";
    await fs.writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
    await assert.rejects(
      verifyComplianceBundle(fixture),
      /invalid file entry/
    );
  } finally {
    await fs.rm(fixture.directory, { force: true, recursive: true });
  }
});
