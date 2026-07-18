import assert from "node:assert/strict";
import test from "node:test";

import {
  CircuitBreaker,
  TokenBucket,
  withRetry
} from "./reliability.mjs";

test("retry helper retries only transient GitHub API failures", async () => {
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

test("retry helper does not retry permanent failures", async () => {
  let attempts = 0;
  await assert.rejects(
    () =>
      withRetry(async () => {
        attempts += 1;
        const error = new Error("forbidden");
        error.status = 403;
        throw error;
      }),
    /forbidden/
  );
  assert.equal(attempts, 1);
});

test("circuit breaker opens and recovers through half-open state", async () => {
  let now = 0;
  const breaker = new CircuitBreaker({
    failureThreshold: 2,
    now: () => now,
    openDurationMs: 100
  });
  await assert.rejects(() =>
    breaker.execute(async () => {
      throw new Error("one");
    })
  );
  await assert.rejects(() =>
    breaker.execute(async () => {
      throw new Error("two");
    })
  );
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
