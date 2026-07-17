import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

const manifestName = "compliance-manifest.json";
const signatureName = "compliance-manifest.sig";
const excludedFiles = new Set([manifestName, signatureName]);
const sha256Pattern = /^[a-f0-9]{64}$/;
const base64Pattern = /^[A-Za-z0-9+/]+={0,2}$/;

function publicKeyFingerprint(publicKey) {
  return `SHA256:${crypto
    .createHash("sha256")
    .update(publicKey.export({ format: "der", type: "spki" }))
    .digest("hex")}`;
}

function validateManifest(manifest) {
  if (
    manifest?.version !== 1 ||
    manifest.algorithm !== "Ed25519" ||
    !Array.isArray(manifest.files) ||
    manifest.files.length === 0
  ) {
    throw new Error("Unsupported or malformed compliance manifest.");
  }
  const names = new Set();
  for (const file of manifest.files) {
    if (
      typeof file?.name !== "string" ||
      file.name.length === 0 ||
      file.name.includes("/") ||
      file.name.includes("\\") ||
      file.name !== path.basename(file.name) ||
      file.name === "." ||
      file.name === ".." ||
      excludedFiles.has(file.name) ||
      names.has(file.name) ||
      !Number.isSafeInteger(file.size) ||
      file.size < 0 ||
      !sha256Pattern.test(file.sha256 || "")
    ) {
      throw new Error("Compliance manifest contains an invalid file entry.");
    }
    names.add(file.name);
  }
}

export async function verifyComplianceBundle({ directory, publicKey }) {
  if (!publicKey) {
    throw new Error("A verification key is required.");
  }
  const publicObject =
    publicKey?.type === "public" ? publicKey : crypto.createPublicKey(publicKey);
  if (publicObject.asymmetricKeyType !== "ed25519") {
    throw new Error("Compliance reports require an Ed25519 verification key.");
  }
  const manifestContent = await fs.readFile(
    path.join(directory, manifestName)
  );
  const signatureText = (
    await fs.readFile(path.join(directory, signatureName), "utf8")
  ).trim();
  if (
    signatureText.length % 4 !== 0 ||
    !base64Pattern.test(signatureText)
  ) {
    throw new Error("Compliance report signature is not valid base64.");
  }
  const manifest = JSON.parse(manifestContent.toString("utf8"));
  validateManifest(manifest);
  if (manifest.publicKeyFingerprint !== publicKeyFingerprint(publicObject)) {
    throw new Error("Compliance report signing key fingerprint does not match.");
  }
  if (
    !crypto.verify(
      null,
      manifestContent,
      publicObject,
      Buffer.from(signatureText, "base64")
    )
  ) {
    throw new Error("Compliance report signature verification failed.");
  }

  const actualNames = (
    await fs.readdir(directory, { withFileTypes: true })
  )
    .filter((entry) => entry.isFile() && !excludedFiles.has(entry.name))
    .map((entry) => entry.name)
    .sort();
  const expectedNames = manifest.files.map((file) => file.name).sort();
  if (JSON.stringify(actualNames) !== JSON.stringify(expectedNames)) {
    throw new Error("Compliance bundle contains missing or unlisted files.");
  }

  for (const file of manifest.files) {
    const content = await fs.readFile(path.join(directory, file.name));
    const digest = crypto
      .createHash("sha256")
      .update(content)
      .digest("hex");
    if (content.length !== file.size || digest !== file.sha256) {
      throw new Error(`Compliance file verification failed: ${file.name}`);
    }
  }
  return manifest;
}

export async function main() {
  const directory = path.resolve(process.env.REPORT_DIRECTORY || "reports");
  const publicKeyPath = path.resolve(
    process.env.HAWK_REPORT_VERIFY_KEY_PATH ||
      "security/hawk-report-signing-public-key.pub"
  );
  const publicKey = await fs.readFile(publicKeyPath, "utf8");
  const manifest = await verifyComplianceBundle({ directory, publicKey });
  console.log(
    `Verified ${manifest.files.length} signed compliance report file(s).`
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}
