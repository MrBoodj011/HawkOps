import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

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

export function canonicalJson(value) {
  return JSON.stringify(canonicalize(value));
}

function digest(value) {
  return crypto.createHash("sha256").update(value).digest("hex");
}

function subject(name, content) {
  return {
    digest: { sha256: digest(content) },
    name: String(name)
  };
}

export function createSlsaProvenance({
  artifacts = [],
  build = {},
  generatedAt = new Date().toISOString(),
  materials = [],
  repository,
  revision
}) {
  if (!repository || !revision || !Array.isArray(artifacts) || !artifacts.length) {
    throw new Error("SLSA provenance requires repository, revision, and artifacts.");
  }
  const startedOn = build.startedOn || generatedAt;
  const finishedOn = build.finishedOn || generatedAt;
  return {
    _type: "https://in-toto.io/Statement/v1",
    predicate: {
      buildDefinition: {
        buildType:
          build.buildType ||
          "https://slsa-framework.github.io/github-actions-buildtypes/workflow/v1",
        externalParameters: {
          eventName: build.eventName || "workflow_dispatch",
          ref: build.ref || revision,
          repository
        },
        internalParameters: {
          runnerEnvironment: build.runnerEnvironment || "github-hosted"
        },
        resolvedDependencies: [
          {
            digest: { sha1: revision },
            uri: `git+https://github.com/${repository}@${revision}`
          },
          ...materials.map((entry) => ({
            digest: entry.digest || {},
            uri: String(entry.uri)
          }))
        ]
      },
      runDetails: {
        builder: {
          id:
            build.builderId ||
            "https://github.com/MrBoodj011/HawkOps/.github/workflows/provenance.yml"
        },
        byproducts: build.byproducts || [],
        metadata: {
          finishedOn,
          invocationId:
            build.invocationId ||
            `https://github.com/${repository}/actions/runs/${build.runId || "local"}`,
          startedOn
        }
      }
    },
    predicateType: "https://slsa.dev/provenance/v1",
    subject: artifacts.map((artifact) =>
      subject(artifact.name, artifact.content)
    )
  };
}

function normalizedVexStatus(status) {
  const allowed = new Set([
    "affected",
    "fixed",
    "not_affected",
    "under_investigation"
  ]);
  return allowed.has(status) ? status : "under_investigation";
}

export function createOpenVex({
  author = "https://github.com/apps/hawkops-maintainer",
  generatedAt = new Date().toISOString(),
  product,
  statements = []
}) {
  if (!product) {
    throw new Error("OpenVEX requires a product identifier.");
  }
  return {
    "@context": "https://openvex.dev/ns/v0.2.0",
    "@id": `https://github.com/MrBoodj011/HawkOps/vex/${digest(
      `${product}:${generatedAt}`
    )}`,
    author,
    role: "Document Creator",
    statements: statements.map((statement) => {
      const status = normalizedVexStatus(statement.status);
      const value = {
        products: [{ "@id": statement.product || product }],
        status,
        vulnerability: {
          "@id": String(statement.vulnerability)
        }
      };
      if (statement.justification) {
        value.justification = String(statement.justification);
      }
      if (statement.impactStatement) {
        value.impact_statement = String(statement.impactStatement);
      }
      if (statement.actionStatement) {
        value.action_statement = String(statement.actionStatement);
      }
      return value;
    }),
    timestamp: generatedAt,
    version: 1
  };
}

function pae(payloadType, payload) {
  const type = Buffer.from(payloadType);
  const body = Buffer.from(payload);
  return Buffer.concat([
    Buffer.from(`DSSEv1 ${type.length} `),
    type,
    Buffer.from(` ${body.length} `),
    body
  ]);
}

function keyId(publicKey) {
  return `SHA256:${crypto
    .createHash("sha256")
    .update(publicKey.export({ format: "der", type: "spki" }))
    .digest("hex")}`;
}

export function createDsseEnvelope({
  payload,
  payloadType = "application/vnd.in-toto+json",
  privateKey
}) {
  const privateObject =
    privateKey?.type === "private"
      ? privateKey
      : crypto.createPrivateKey(privateKey);
  if (privateObject.asymmetricKeyType !== "ed25519") {
    throw new Error("HawkOps DSSE attestations require an Ed25519 private key.");
  }
  const publicObject = crypto.createPublicKey(privateObject);
  const body = Buffer.from(canonicalJson(payload));
  return {
    payload: body.toString("base64"),
    payloadType,
    signatures: [
      {
        keyid: keyId(publicObject),
        sig: crypto
          .sign(null, pae(payloadType, body), privateObject)
          .toString("base64")
      }
    ]
  };
}

export function verifyDsseEnvelope({ envelope, publicKey }) {
  try {
    if (
      !envelope?.payload ||
      !envelope.payloadType ||
      envelope.signatures?.length !== 1
    ) {
      return false;
    }
    const publicObject =
      publicKey?.type === "public"
        ? publicKey
        : crypto.createPublicKey(publicKey);
    if (
      publicObject.asymmetricKeyType !== "ed25519" ||
      envelope.signatures[0].keyid !== keyId(publicObject)
    ) {
      return false;
    }
    const body = Buffer.from(envelope.payload, "base64");
    return crypto.verify(
      null,
      pae(envelope.payloadType, body),
      publicObject,
      Buffer.from(envelope.signatures[0].sig, "base64")
    );
  } catch {
    return false;
  }
}

export async function generateSupplyChainAttestations({
  outputDirectory,
  privateKey,
  publicKey,
  repository,
  revision,
  sbom,
  vexStatements = [],
  build = {}
}) {
  if (Boolean(privateKey) !== Boolean(publicKey)) {
    throw new Error(
      "Legacy DSSE signing requires both signing and verification keys."
    );
  }
  await fs.mkdir(outputDirectory, { recursive: true });
  const sbomContent = `${JSON.stringify(sbom, null, 2)}\n`;
  const vex = createOpenVex({
    product: `pkg:github/${repository}@${revision}`,
    statements: vexStatements
  });
  const vexContent = `${JSON.stringify(vex, null, 2)}\n`;
  const provenance = createSlsaProvenance({
    artifacts: [
      { content: sbomContent, name: "hawk-sbom.spdx.json" },
      { content: vexContent, name: "hawk-vex.openvex.json" }
    ],
    build,
    repository,
    revision
  });
  const envelope = privateKey
    ? createDsseEnvelope({
        payload: provenance,
        privateKey
      })
    : null;
  if (envelope && !verifyDsseEnvelope({ envelope, publicKey })) {
    throw new Error("Generated legacy SLSA DSSE envelope did not verify.");
  }
  const writes = [
    fs.writeFile(
      path.join(outputDirectory, "hawk-sbom.spdx.json"),
      sbomContent
    ),
    fs.writeFile(
      path.join(outputDirectory, "hawk-vex.openvex.json"),
      vexContent
    ),
    fs.writeFile(
      path.join(outputDirectory, "hawk-provenance.intoto.json"),
      `${JSON.stringify(provenance, null, 2)}\n`
    )
  ];
  if (envelope) {
    writes.push(
      fs.writeFile(
        path.join(outputDirectory, "hawk-provenance.dsse.json"),
        `${JSON.stringify(envelope, null, 2)}\n`
      )
    );
  }
  await Promise.all(writes);
  return { envelope, provenance, vex };
}

async function main() {
  const repository = process.env.GITHUB_REPOSITORY;
  const revision = process.env.GITHUB_SHA;
  const input = path.resolve(
    process.env.HAWK_SBOM_PATH || "hawk-sbom.spdx.json"
  );
  const outputDirectory = path.resolve(
    process.env.HAWK_ATTESTATION_DIRECTORY || "reports/attestations"
  );
  const privateKey = (process.env.HAWK_REPORT_SIGNING_KEY || "")
    .replaceAll("\\n", "\n")
    .trim();
  const publicKey = privateKey
    ? await fs.readFile(
        path.resolve(
          process.env.HAWK_REPORT_VERIFY_KEY_PATH ||
            "security/hawk-report-signing-public-key.pub"
        ),
        "utf8"
      )
    : null;
  const sbom = JSON.parse(await fs.readFile(input, "utf8"));
  await generateSupplyChainAttestations({
    build: {
      eventName: process.env.GITHUB_EVENT_NAME,
      ref: process.env.GITHUB_REF,
      runId: process.env.GITHUB_RUN_ID
    },
    outputDirectory,
    privateKey,
    publicKey,
    repository,
    revision,
    sbom
  });
  console.log(
    privateKey
      ? "HawkOps SLSA provenance, legacy DSSE, SBOM, and OpenVEX generated."
      : "HawkOps SLSA predicate, SBOM, and OpenVEX generated for keyless GitHub OIDC attestation."
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}
