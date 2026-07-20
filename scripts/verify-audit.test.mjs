import assert from "node:assert/strict";
import crypto from "node:crypto";
import test from "node:test";

import {
  createSignedAuditRecord,
  encodeAuditMarker
} from "./audit-trail.mjs";
import { verifyAuditText } from "./verify-audit.mjs";

test("verifyAuditText validates an exported HawkOps comment marker", async () => {
  const { privateKey } = crypto.generateKeyPairSync("rsa", {
    modulusLength: 2048
  });
  const envelope = createSignedAuditRecord({
    action: "preview",
    actor: "maintainer",
    decision: "Dry-run only",
    evidence: {},
    privateKey,
    target: "Example/app"
  });
  const record = await verifyAuditText(
    `HawkOps report\n\n${encodeAuditMarker(envelope)}`
  );
  assert.equal(record.action, "preview");
});
