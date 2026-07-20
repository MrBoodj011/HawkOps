function delayForAttempt(attempt, baseDelayMs, maximumDelayMs) {
  return Math.min(maximumDelayMs, baseDelayMs * 2 ** Math.max(0, attempt - 1));
}

export class CircuitBreaker {
  constructor({
    failureThreshold = 5,
    openDurationMs = 30_000,
    now = () => Date.now()
  } = {}) {
    this.failureThreshold = failureThreshold;
    this.failures = 0;
    this.now = now;
    this.openDurationMs = openDurationMs;
    this.openedAt = null;
    this.state = "closed";
  }

  canExecute() {
    if (
      this.state === "open" &&
      this.now() - this.openedAt >= this.openDurationMs
    ) {
      this.state = "half-open";
    }
    return this.state !== "open";
  }

  success() {
    this.failures = 0;
    this.openedAt = null;
    this.state = "closed";
  }

  failure() {
    this.failures += 1;
    if (this.failures >= this.failureThreshold) {
      this.openedAt = this.now();
      this.state = "open";
    }
  }

  async execute(operation) {
    if (!this.canExecute()) {
      throw new Error("HawkOps GitHub API circuit breaker is open.");
    }
    try {
      const value = await operation();
      this.success();
      return value;
    } catch (error) {
      this.failure();
      throw error;
    }
  }
}

export class TokenBucket {
  constructor({
    capacity = 100,
    now = () => Date.now(),
    refillPerSecond = 10
  } = {}) {
    this.capacity = capacity;
    this.lastRefill = now();
    this.now = now;
    this.refillPerSecond = refillPerSecond;
    this.tokens = capacity;
  }

  refill() {
    const current = this.now();
    const elapsed = Math.max(0, current - this.lastRefill) / 1_000;
    this.tokens = Math.min(
      this.capacity,
      this.tokens + elapsed * this.refillPerSecond
    );
    this.lastRefill = current;
  }

  take(count = 1) {
    this.refill();
    if (this.tokens < count) {
      return false;
    }
    this.tokens -= count;
    return true;
  }
}

export async function withRetry(
  operation,
  {
    baseDelayMs = 100,
    maximumAttempts = 4,
    maximumDelayMs = 5_000,
    retryable = (error) =>
      [408, 409, 429, 500, 502, 503, 504].includes(error?.status),
    sleep = (milliseconds) =>
      new Promise((resolve) => setTimeout(resolve, milliseconds))
  } = {}
) {
  let lastError;
  for (let attempt = 1; attempt <= maximumAttempts; attempt += 1) {
    try {
      return await operation(attempt);
    } catch (error) {
      lastError = error;
      if (attempt === maximumAttempts || !retryable(error)) {
        throw error;
      }
      await sleep(delayForAttempt(attempt, baseDelayMs, maximumDelayMs));
    }
  }
  throw lastError;
}
