import assert from "node:assert/strict";
import crypto from "node:crypto";
import test from "node:test";

import {
  createSignedAuditRecord,
  decodeAuditMarker,
  encodeAuditMarker,
  verifySignedAuditRecord
} from "./audit-trail.mjs";

test("signed audit records are verifiable and tamper evident", () => {
  const { privateKey } = crypto.generateKeyPairSync("rsa", {
    modulusLength: 2048
  });
  const envelope = createSignedAuditRecord({
    action: "pr-check",
    actor: "hawkops-maintainer[bot]",
    decision: "Safe",
    deliveryId: "delivery-1",
    evidence: { riskScore: 20 },
    privateKey,
    target: "Cybrense-IT-Services/example#4",
    timestamp: "2026-07-18T10:00:00.000Z"
  });
  assert.equal(verifySignedAuditRecord(envelope), true);
  assert.deepEqual(decodeAuditMarker(encodeAuditMarker(envelope)), envelope);

  envelope.record.decision = "Blocked";
  assert.equal(verifySignedAuditRecord(envelope), false);
});
