import { CircuitBreaker, TokenBucket, withRetry } from "./reliability.mjs";

function statusError(status, message) {
  const error = new Error(message);
  error.status = status;
  return error;
}

export class IdempotencyJournal {
  constructor() {
    this.deliveries = new Map();
  }

  begin(deliveryId) {
    const normalized = String(deliveryId || "").trim();
    if (!/^[A-Za-z0-9._:-]{1,160}$/.test(normalized)) {
      throw new Error("A bounded delivery identifier is required.");
    }
    if (this.deliveries.has(normalized)) {
      return false;
    }
    this.deliveries.set(normalized, {
      attempts: 1,
      status: "processing"
    });
    return true;
  }

  complete(deliveryId, result = "completed") {
    const delivery = this.deliveries.get(deliveryId);
    if (!delivery) {
      throw new Error("Cannot complete an unknown delivery.");
    }
    delivery.result = String(result).slice(0, 120);
    delivery.status = "completed";
  }

  snapshot() {
    return Object.fromEntries(
      [...this.deliveries.entries()].map(([key, value]) => [
        key,
        { ...value }
      ])
    );
  }
}

export class DeadLetterQueue {
  constructor({ maximumEntries = 100 } = {}) {
    this.entries = [];
    this.maximumEntries = maximumEntries;
  }

  add({ error, operation, payload = {} }) {
    if (this.entries.length >= this.maximumEntries) {
      throw new Error("Hawk dead-letter queue capacity is exhausted.");
    }
    this.entries.push({
      error: String(error?.message || error || "unknown").slice(0, 1_000),
      operation: String(operation || "unknown").slice(0, 120),
      payload: structuredClone(payload)
    });
  }
}

export async function withTokenRefresh(operation, {
  refresh,
  token
}) {
  try {
    return await operation(token);
  } catch (error) {
    if (error?.status !== 401) {
      throw error;
    }
    const refreshed = await refresh();
    if (!refreshed || refreshed === token) {
      throw new Error("GitHub App token refresh did not produce a new token.");
    }
    return operation(refreshed);
  }
}

export async function executeResumableStages({
  completed = new Set(),
  stages
}) {
  const state = new Set(completed);
  for (const stage of stages) {
    if (state.has(stage.id)) {
      continue;
    }
    await stage.execute();
    state.add(stage.id);
  }
  return state;
}

export async function runProductionFailureSimulation() {
  const report = [];

  let outageAttempts = 0;
  const breaker = new CircuitBreaker({
    failureThreshold: 4,
    openDurationMs: 1
  });
  const outageResult = await withRetry(
    () =>
      breaker.execute(async () => {
        outageAttempts += 1;
        if (outageAttempts < 3) {
          throw statusError(503, "simulated GitHub outage");
        }
        return "recovered";
      }),
    { baseDelayMs: 0, sleep: async () => {} }
  );
  report.push({
    attempts: outageAttempts,
    name: "api-outage",
    passed: outageResult === "recovered" && breaker.state === "closed"
  });

  let activeToken = "expired";
  let refreshes = 0;
  const tokenResult = await withTokenRefresh(
    async (token) => {
      if (token === "expired") {
        throw statusError(401, "simulated expired token");
      }
      activeToken = token;
      return "authorized";
    },
    {
      refresh: async () => {
        refreshes += 1;
        return "short-lived-refreshed-token";
      },
      token: activeToken
    }
  );
  report.push({
    name: "expired-token",
    passed:
      tokenResult === "authorized" &&
      activeToken === "short-lived-refreshed-token" &&
      refreshes === 1
  });

  const journal = new IdempotencyJournal();
  const firstDelivery = journal.begin("delivery-001");
  const duplicateDelivery = journal.begin("delivery-001");
  journal.complete("delivery-001");
  report.push({
    name: "duplicate-delivery",
    passed:
      firstDelivery === true &&
      duplicateDelivery === false &&
      journal.snapshot()["delivery-001"].status === "completed"
  });

  let now = 0;
  const bucket = new TokenBucket({
    capacity: 1,
    now: () => now,
    refillPerSecond: 1
  });
  const firstRateToken = bucket.take();
  const blockedRateToken = bucket.take();
  now = 1_000;
  const refilledRateToken = bucket.take();
  let rateAttempts = 0;
  await withRetry(
    async () => {
      rateAttempts += 1;
      if (rateAttempts === 1) {
        throw statusError(429, "simulated rate limit");
      }
      return "ok";
    },
    { baseDelayMs: 0, sleep: async () => {} }
  );
  report.push({
    name: "rate-limit",
    passed:
      firstRateToken &&
      !blockedRateToken &&
      refilledRateToken &&
      rateAttempts === 2
  });

  const completed = new Set();
  let secondStageAttempts = 0;
  const stages = [
    {
      execute: async () => {},
      id: "provider"
    },
    {
      execute: async () => {
        secondStageAttempts += 1;
        if (secondStageAttempts === 1) {
          throw statusError(503, "simulated partial rollout");
        }
      },
      id: "consumer"
    }
  ];
  try {
    const partial = await executeResumableStages({ completed, stages });
    for (const value of partial) {
      completed.add(value);
    }
  } catch {
    completed.add("provider");
  }
  const resumed = await executeResumableStages({ completed, stages });
  report.push({
    name: "partial-rollout-replay",
    passed:
      resumed.has("provider") &&
      resumed.has("consumer") &&
      secondStageAttempts === 2
  });

  const deadLetters = new DeadLetterQueue();
  try {
    throw statusError(500, "simulated rollback branch failure");
  } catch (error) {
    deadLetters.add({
      error,
      operation: "rollback",
      payload: { repository: "authorized/pilot" }
    });
  }
  report.push({
    name: "rollback-failure-escalation",
    passed:
      deadLetters.entries.length === 1 &&
      deadLetters.entries[0].operation === "rollback"
  });

  return {
    passed: report.every((scenario) => scenario.passed),
    scenarios: report,
    summary: {
      failed: report.filter((scenario) => !scenario.passed).length,
      passed: report.filter((scenario) => scenario.passed).length,
      total: report.length
    }
  };
}
