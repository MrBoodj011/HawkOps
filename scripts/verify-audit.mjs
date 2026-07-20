import fs from "node:fs/promises";
import { pathToFileURL } from "node:url";

import {
  decodeAuditMarker,
  verifySignedAuditRecord
} from "./audit-trail.mjs";

async function readInput(filePath) {
  if (filePath) {
    return fs.readFile(filePath, "utf8");
  }
  const chunks = [];
  for await (const chunk of process.stdin) {
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}

export async function verifyAuditText(text) {
  const envelope = decodeAuditMarker(text);
  if (!envelope) {
    throw new Error("No HawkOps signed audit marker was found.");
  }
  if (!verifySignedAuditRecord(envelope)) {
    throw new Error("HawkOps audit signature verification failed.");
  }
  return envelope.record;
}

async function main() {
  const record = await verifyAuditText(await readInput(process.argv[2]));
  console.log(
    `Verified HawkOps audit record: ${record.action} -> ${record.decision} (${record.target})`
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}
