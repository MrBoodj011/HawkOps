import crypto from "node:crypto";

function canonicalize(value) {
  if (Array.isArray(value)) {
    return value.map(canonicalize);
  }
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((key) => [key, canonicalize(value[key])])
    );
  }
  return value;
}

export function canonicalAuditPayload(value) {
  return JSON.stringify(canonicalize(value));
}

function publicKeyFingerprint(publicKey) {
  return `SHA256:${crypto
    .createHash("sha256")
    .update(publicKey.export({ format: "der", type: "spki" }))
    .digest("hex")}`;
}

export function createSignedAuditRecord({
  action,
  actor,
  decision,
  deliveryId = "unknown",
  evidence = {},
  privateKey,
  target,
  timestamp = new Date().toISOString()
}) {
  if (!privateKey || !action || !actor || !decision || !target) {
    throw new Error("A complete HawkOps audit record and private key are required.");
  }
  const privateObject =
    privateKey?.type === "private"
      ? privateKey
      : crypto.createPrivateKey(privateKey);
  const publicObject = crypto.createPublicKey(privateObject);
  const record = {
    action,
    actor,
    decision,
    deliveryId,
    evidenceHash: crypto
      .createHash("sha256")
      .update(canonicalAuditPayload(evidence))
      .digest("hex"),
    target,
    timestamp,
    version: 1
  };
  const payload = canonicalAuditPayload(record);
  return {
    algorithm: "RS256",
    publicKey: publicObject.export({ format: "pem", type: "spki" }),
    publicKeyFingerprint: publicKeyFingerprint(publicObject),
    record,
    signature: crypto
      .sign("RSA-SHA256", Buffer.from(payload), privateObject)
      .toString("base64url")
  };
}

export function verifySignedAuditRecord(envelope) {
  try {
    if (
      envelope?.algorithm !== "RS256" ||
      envelope?.record?.version !== 1 ||
      !envelope.publicKey ||
      !envelope.signature
    ) {
      return false;
    }
    const publicObject = crypto.createPublicKey(envelope.publicKey);
    if (publicKeyFingerprint(publicObject) !== envelope.publicKeyFingerprint) {
      return false;
    }
    return crypto.verify(
      "RSA-SHA256",
      Buffer.from(canonicalAuditPayload(envelope.record)),
      publicObject,
      Buffer.from(envelope.signature, "base64url")
    );
  } catch {
    return false;
  }
}

export function encodeAuditMarker(envelope) {
  return `<!-- hawk-audit:${Buffer.from(JSON.stringify(envelope)).toString("base64url")} -->`;
}

export function decodeAuditMarker(body = "") {
  const match = String(body).match(
    /<!--\s*hawk-audit:([A-Za-z0-9_-]+)\s*-->/
  );
  if (!match) {
    return null;
  }
  try {
    return JSON.parse(Buffer.from(match[1], "base64url").toString("utf8"));
  } catch {
    return null;
  }
}
