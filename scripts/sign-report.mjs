import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

const excludedFiles = new Set([
  "compliance-manifest.json",
  "compliance-manifest.sig"
]);

function canonicalManifest(manifest) {
  return `${JSON.stringify(manifest, null, 2)}\n`;
}

export async function signComplianceBundle({
  directory,
  generatedAt = new Date().toISOString(),
  privateKey,
  publicKey
}) {
  if (!privateKey || !publicKey) {
    throw new Error("A signing key and verification key are required.");
  }
  const names = (await fs.readdir(directory))
    .filter((name) => !excludedFiles.has(name))
    .sort();
  if (!names.length) {
    throw new Error("The compliance report directory is empty.");
  }
  const files = [];
  for (const name of names) {
    const filePath = path.join(directory, name);
    const handle = await fs.open(filePath, "r");
    try {
      const stat = await handle.stat();
      if (!stat.isFile()) {
        continue;
      }
      const content = await handle.readFile();
      files.push({
        name,
        sha256: crypto.createHash("sha256").update(content).digest("hex"),
        size: content.length
      });
    } finally {
      await handle.close();
    }
  }
  const publicObject =
    publicKey?.type === "public" ? publicKey : crypto.createPublicKey(publicKey);
  const privateObject =
    privateKey?.type === "private"
      ? privateKey
      : crypto.createPrivateKey(privateKey);
  if (
    publicObject.asymmetricKeyType !== "ed25519" ||
    privateObject.asymmetricKeyType !== "ed25519"
  ) {
    throw new Error("Compliance reports require an Ed25519 key pair.");
  }
  const fingerprint = crypto
    .createHash("sha256")
    .update(publicObject.export({ format: "der", type: "spki" }))
    .digest("hex");
  const manifest = {
    algorithm: "Ed25519",
    files,
    generatedAt,
    publicKeyFingerprint: `SHA256:${fingerprint}`,
    version: 1
  };
  const manifestContent = canonicalManifest(manifest);
  const signature = crypto.sign(
    null,
    Buffer.from(manifestContent),
    privateObject
  );
  if (
    !crypto.verify(
      null,
      Buffer.from(manifestContent),
      publicObject,
      signature
    )
  ) {
    throw new Error("Compliance report signature verification failed.");
  }
  await fs.writeFile(
    path.join(directory, "compliance-manifest.json"),
    manifestContent
  );
  await fs.writeFile(
    path.join(directory, "compliance-manifest.sig"),
    `${signature.toString("base64")}\n`
  );
  return manifest;
}

export async function main() {
  const directory = path.resolve(process.env.REPORT_DIRECTORY || "reports");
  const privateKey = (process.env.HAWK_REPORT_SIGNING_KEY || "").replaceAll(
    "\\n",
    "\n"
  );
  const publicKeyPath = path.resolve(
    process.env.HAWK_REPORT_VERIFY_KEY_PATH ||
      "security/hawk-report-signing-public-key.pub"
  );
  const publicKey = await fs.readFile(publicKeyPath, "utf8");
  const manifest = await signComplianceBundle({
    directory,
    privateKey,
    publicKey
  });
  console.log(
    `Signed and verified ${manifest.files.length} compliance report file(s).`
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}
