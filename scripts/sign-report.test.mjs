import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { signComplianceBundle } from "./sign-report.mjs";

test("signComplianceBundle creates a verifiable Ed25519 manifest", async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "hawk-report-"));
  const { privateKey, publicKey } = crypto.generateKeyPairSync("ed25519");
  await fs.writeFile(path.join(directory, "health.json"), '{"healthy":true}\n');
  await fs.writeFile(path.join(directory, "health.md"), "# Healthy\n");

  try {
    const manifest = await signComplianceBundle({
      directory,
      generatedAt: "2026-07-17T00:00:00.000Z",
      privateKey,
      publicKey
    });
    assert.equal(manifest.algorithm, "Ed25519");
    assert.equal(manifest.files.length, 2);
    assert.match(manifest.publicKeyFingerprint, /^SHA256:[a-f0-9]{64}$/);
    const signature = await fs.readFile(
      path.join(directory, "compliance-manifest.sig"),
      "utf8"
    );
    assert.ok(Buffer.from(signature.trim(), "base64").length > 32);
  } finally {
    await fs.rm(directory, { force: true, recursive: true });
  }
});
