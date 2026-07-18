import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import {
  CircuitBreaker,
  EncryptedDeliveryJournal,
  TokenBucket,
  replayDeliveries,
  withRetry
} from "./reliability.mjs";

async function journal(options = {}) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "hawk-journal-"));
  const value = new EncryptedDeliveryJournal({
    baseDelayMs: 0,
    directory,
    key: "test-key",
    ...options
  });
  await value.initialize();
  return value;
}

function legacyEnvelope(key, tenant, value) {
  const encryptionKey = crypto.createHash("sha256").update(key).digest();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", encryptionKey, iv);
  cipher.setAAD(Buffer.from(`hawk:${tenant}:v1`));
  const ciphertext = Buffer.concat([
    cipher.update(JSON.stringify(value)),
    cipher.final()
  ]).toString("base64");
  const envelope = {
    algorithm: "A256GCM",
    ciphertext,
    iv: iv.toString("base64"),
    tag: cipher.getAuthTag().toString("base64"),
    tenant,
    version: 1
  };
  envelope.signature = crypto
    .createHmac("sha256", encryptionKey)
    .update(
      [
        envelope.algorithm,
        envelope.ciphertext,
        envelope.iv,
        envelope.tag,
        envelope.tenant,
        envelope.version
      ].join("\n")
    )
    .digest("base64");
  return envelope;
}

test("encrypted journal provides durable idempotency and tenant isolation", async () => {
  const value = await journal();
  const first = await value.accept({
    deliveryId: "delivery-1",
    eventName: "pull_request",
    payload: { secret: "payload" },
    tenant: "Organization-A"
  });
  const duplicate = await value.accept({
    deliveryId: "delivery-1",
    eventName: "pull_request",
    payload: {},
    tenant: "Organization-A"
  });
  const otherTenant = await value.accept({
    deliveryId: "delivery-1",
    eventName: "pull_request",
    payload: {},
    tenant: "Organization-B"
  });
  assert.equal(first.accepted, true);
  assert.equal(duplicate.duplicate, true);
  assert.equal(otherTenant.accepted, true);
  const raw = await fs.readFile(
    value.fileFor("pending", "Organization-A", "delivery-1"),
    "utf8"
  );
  assert.doesNotMatch(raw, /payload/);
  const envelope = JSON.parse(raw);
  const crossTenant = {
    ...envelope,
    tenant: "Organization-B"
  };
  assert.throws(() => value.decrypt(crossTenant), /signature is invalid/);
  envelope.ciphertext = `${envelope.ciphertext.slice(0, -2)}AA`;
  await fs.writeFile(
    value.fileFor("pending", "Organization-A", "delivery-1"),
    JSON.stringify(envelope)
  );
  await assert.rejects(
    () => value.list("pending", "Organization-A"),
    /signature is invalid/
  );
});

test("tenant encryption remains compatible with legacy journal envelopes", async () => {
  const value = await journal();
  const record = {
    deliveryId: "legacy-delivery",
    tenant: "Example"
  };
  assert.deepEqual(
    value.decrypt(legacyEnvelope("test-key", "Example", record)),
    record
  );
  assert.equal(value.encrypt(record, "Example").version, 2);
});

test("concurrent delivery acceptance creates exactly one durable receipt", async () => {
  const value = await journal();
  const attempts = await Promise.all(
    Array.from({ length: 8 }, () =>
      value.accept({
        deliveryId: "delivery-race",
        eventName: "issue_comment",
        payload: { action: "created" },
        tenant: "Example"
      })
    )
  );
  assert.equal(attempts.filter((entry) => entry.accepted).length, 1);
  assert.equal(attempts.filter((entry) => entry.duplicate).length, 7);
  assert.equal((await value.list("pending", "Example")).length, 1);
});

test("failed deliveries back off, dead-letter, revive, and replay", async () => {
  const value = await journal({ maximumAttempts: 2 });
  await value.accept({
    deliveryId: "delivery-2",
    eventName: "issue_comment",
    payload: { action: "created" },
    tenant: "Example"
  });
  const first = await value.fail("Example", "delivery-2", new Error("temporary"));
  assert.equal(first.deadLettered, false);
  const second = await value.fail("Example", "delivery-2", new Error("persistent"));
  assert.equal(second.deadLettered, true);
  assert.equal((await value.stats("Example")).deadLetter, 1);
  await value.revive("Example", "delivery-2");
  const replay = await replayDeliveries({
    handler: async (record) => ({ event: record.eventName }),
    journal: value,
    tenant: "Example"
  });
  assert.deepEqual(replay, [
    { deliveryId: "delivery-2", status: "completed" }
  ]);
  assert.equal((await value.stats("Example")).completed, 1);
});

test("journal retention removes expired state and idempotency receipts", async () => {
  const value = await journal({
    completedRetentionMs: 1_000,
    deadLetterRetentionMs: 1_000,
    maximumAttempts: 1
  });
  const old = new Date("2026-01-01T00:00:00.000Z");
  await value.accept({
    deliveryId: "completed-old",
    eventName: "issue_comment",
    payload: {},
    receivedAt: old.toISOString(),
    tenant: "Example"
  });
  await value.complete("Example", "completed-old", {}, old);
  await value.accept({
    deliveryId: "dead-old",
    eventName: "issue_comment",
    payload: {},
    receivedAt: old.toISOString(),
    tenant: "Example"
  });
  await value.fail("Example", "dead-old", new Error("failed"), old);
  const removed = await value.prune(
    "Example",
    Date.parse("2026-01-01T00:00:02.000Z")
  );
  assert.deepEqual(
    removed.map((entry) => entry.deliveryId).sort(),
    ["completed-old", "dead-old"]
  );
  assert.equal(await value.exists("Example", "completed-old"), false);
  assert.equal(await value.exists("Example", "dead-old"), false);
  assert.equal(
    (
      await value.accept({
        deliveryId: "completed-old",
        eventName: "issue_comment",
        payload: {},
        tenant: "Example"
      })
    ).accepted,
    true
  );
});

test("retry helper retries only transient failures", async () => {
  let attempts = 0;
  const value = await withRetry(
    async () => {
      attempts += 1;
      if (attempts < 3) {
        const error = new Error("rate limited");
        error.status = 429;
        throw error;
      }
      return "ok";
    },
    { sleep: async () => {} }
  );
  assert.equal(value, "ok");
  assert.equal(attempts, 3);
});

test("circuit breaker opens and recovers through half-open state", async () => {
  let now = 0;
  const breaker = new CircuitBreaker({
    failureThreshold: 2,
    now: () => now,
    openDurationMs: 100
  });
  await assert.rejects(() => breaker.execute(async () => {
    throw new Error("one");
  }));
  await assert.rejects(() => breaker.execute(async () => {
    throw new Error("two");
  }));
  await assert.rejects(
    () => breaker.execute(async () => "blocked"),
    /circuit breaker is open/
  );
  now = 101;
  assert.equal(await breaker.execute(async () => "recovered"), "recovered");
  assert.equal(breaker.state, "closed");
});

test("token bucket enforces capacity and refills over time", () => {
  let now = 0;
  const bucket = new TokenBucket({
    capacity: 2,
    now: () => now,
    refillPerSecond: 1
  });
  assert.equal(bucket.take(), true);
  assert.equal(bucket.take(), true);
  assert.equal(bucket.take(), false);
  now = 1_000;
  assert.equal(bucket.take(), true);
});
