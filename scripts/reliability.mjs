import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";

function safeSegment(value = "") {
  const normalized = String(value).replace(/[^A-Za-z0-9_.-]+/g, "-");
  if (!normalized || normalized === "." || normalized === "..") {
    throw new Error("Invalid Hawk reliability identifier.");
  }
  return normalized.slice(0, 180);
}

function encryptionKey(value) {
  if (Buffer.isBuffer(value) && value.length === 32) {
    return value;
  }
  const text = String(value || "");
  if (/^[A-Fa-f0-9]{64}$/.test(text)) {
    return Buffer.from(text, "hex");
  }
  if (/^[A-Za-z0-9+/]{43}=$/.test(text)) {
    const decoded = Buffer.from(text, "base64");
    if (decoded.length === 32) {
      return decoded;
    }
  }
  if (!text) {
    throw new Error("HAWK_JOURNAL_KEY is required for durable delivery storage.");
  }
  return crypto.createHash("sha256").update(text).digest();
}

function tenantEncryptionKey(masterKey, tenant) {
  return Buffer.from(
    crypto.hkdfSync(
      "sha256",
      masterKey,
      Buffer.from("cybrense-hawk-journal-v1"),
      Buffer.from(String(tenant)),
      32
    )
  );
}

function delayForAttempt(attempt, baseDelayMs, maximumDelayMs) {
  return Math.min(maximumDelayMs, baseDelayMs * 2 ** Math.max(0, attempt - 1));
}

export class EncryptedDeliveryJournal {
  constructor({
    baseDelayMs = 5_000,
    completedRetentionMs = 30 * 24 * 60 * 60_000,
    deadLetterRetentionMs = 90 * 24 * 60 * 60_000,
    directory,
    key,
    maximumAttempts = 5,
    maximumDelayMs = 15 * 60_000
  }) {
    if (!directory) {
      throw new Error("Hawk delivery journal requires a directory.");
    }
    if (
      !Number.isFinite(completedRetentionMs) ||
      completedRetentionMs < 0 ||
      !Number.isFinite(deadLetterRetentionMs) ||
      deadLetterRetentionMs < 0
    ) {
      throw new Error("Hawk delivery retention periods must be non-negative.");
    }
    this.baseDelayMs = baseDelayMs;
    this.completedRetentionMs = completedRetentionMs;
    this.deadLetterRetentionMs = deadLetterRetentionMs;
    this.directory = path.resolve(directory);
    this.key = encryptionKey(key);
    this.maximumAttempts = maximumAttempts;
    this.maximumDelayMs = maximumDelayMs;
  }

  directoryFor(state, tenant) {
    return path.join(this.directory, state, safeSegment(tenant));
  }

  fileFor(state, tenant, deliveryId) {
    return path.join(
      this.directoryFor(state, tenant),
      `${safeSegment(deliveryId)}.json`
    );
  }

  async initialize() {
    await Promise.all(
      ["pending", "completed", "dead-letter", "receipts"].flatMap((state) =>
        ["shared"].map((tenant) =>
          fs.mkdir(this.directoryFor(state, tenant), { recursive: true })
        )
      )
    );
  }

  encrypt(value, tenant) {
    const iv = crypto.randomBytes(12);
    const key = tenantEncryptionKey(this.key, tenant);
    const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
    cipher.setAAD(Buffer.from(`hawk:${tenant}:v1`));
    const encrypted = Buffer.concat([
      cipher.update(JSON.stringify(value)),
      cipher.final()
    ]);
    const envelope = {
      algorithm: "A256GCM",
      ciphertext: encrypted.toString("base64"),
      iv: iv.toString("base64"),
      tag: cipher.getAuthTag().toString("base64"),
      tenant,
      version: 2
    };
    envelope.signature = crypto
      .createHmac("sha256", key)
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

  decrypt(envelope) {
    if (
      ![1, 2].includes(envelope?.version) ||
      envelope.algorithm !== "A256GCM" ||
      !envelope.tenant
    ) {
      throw new Error("Invalid Hawk encrypted delivery envelope.");
    }
    const key =
      envelope.version === 2
        ? tenantEncryptionKey(this.key, envelope.tenant)
        : this.key;
    const expectedSignature = crypto
      .createHmac("sha256", key)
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
      .digest();
    const receivedSignature = Buffer.from(
      String(envelope.signature || ""),
      "base64"
    );
    if (
      expectedSignature.length !== receivedSignature.length ||
      !crypto.timingSafeEqual(expectedSignature, receivedSignature)
    ) {
      throw new Error("Hawk delivery journal signature is invalid.");
    }
    const decipher = crypto.createDecipheriv(
      "aes-256-gcm",
      key,
      Buffer.from(envelope.iv, "base64")
    );
    decipher.setAAD(Buffer.from(`hawk:${envelope.tenant}:v1`));
    decipher.setAuthTag(Buffer.from(envelope.tag, "base64"));
    const content = Buffer.concat([
      decipher.update(Buffer.from(envelope.ciphertext, "base64")),
      decipher.final()
    ]);
    return JSON.parse(content.toString("utf8"));
  }

  async atomicWrite(filePath, value) {
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    const temporary = `${filePath}.${crypto.randomUUID()}.tmp`;
    await fs.writeFile(temporary, `${JSON.stringify(value)}\n`, {
      flag: "wx",
      mode: 0o600
    });
    await fs.rename(temporary, filePath);
  }

  async exclusiveWrite(filePath, value) {
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    try {
      await fs.writeFile(filePath, `${JSON.stringify(value)}\n`, {
        flag: "wx",
        mode: 0o600
      });
      return true;
    } catch (error) {
      if (error.code === "EEXIST") {
        return false;
      }
      throw error;
    }
  }

  async read(filePath) {
    return this.decrypt(JSON.parse(await fs.readFile(filePath, "utf8")));
  }

  async exists(tenant, deliveryId) {
    for (const state of ["pending", "completed", "dead-letter"]) {
      try {
        await fs.access(this.fileFor(state, tenant, deliveryId));
        return true;
      } catch {
        // Continue looking in the other state directories.
      }
    }
    return false;
  }

  async accept({
    deliveryId,
    eventName,
    payload,
    receivedAt = new Date().toISOString(),
    tenant = "shared"
  }) {
    if (await this.exists(tenant, deliveryId)) {
      return { accepted: false, duplicate: true };
    }
    const receiptPath = this.fileFor("receipts", tenant, deliveryId);
    const receiptCreated = await this.exclusiveWrite(
      receiptPath,
      this.encrypt(
        {
          deliveryId,
          receivedAt,
          tenant,
          version: 1
        },
        tenant
      )
    );
    if (!receiptCreated) {
      return { accepted: false, duplicate: true };
    }
    const record = {
      attempts: 0,
      deliveryId,
      eventName,
      lastError: null,
      nextAttemptAt: receivedAt,
      payload,
      receivedAt,
      tenant,
      version: 1
    };
    try {
      await this.atomicWrite(
        this.fileFor("pending", tenant, deliveryId),
        this.encrypt(record, tenant)
      );
    } catch (error) {
      await fs.unlink(receiptPath).catch(() => {});
      throw error;
    }
    return { accepted: true, duplicate: false, record };
  }

  async complete(tenant, deliveryId, result = {}, now = new Date()) {
    const pending = this.fileFor("pending", tenant, deliveryId);
    const record = await this.read(pending);
    const completed = {
      ...record,
      completedAt: now.toISOString(),
      result
    };
    await this.atomicWrite(
      this.fileFor("completed", tenant, deliveryId),
      this.encrypt(completed, tenant)
    );
    await fs.unlink(pending);
    return completed;
  }

  async fail(
    tenant,
    deliveryId,
    error,
    now = new Date()
  ) {
    const pendingPath = this.fileFor("pending", tenant, deliveryId);
    const record = await this.read(pendingPath);
    const attempts = record.attempts + 1;
    const failed = {
      ...record,
      attempts,
      lastError: String(error?.message || error).slice(0, 2_000),
      nextAttemptAt: new Date(
        now.getTime() +
          delayForAttempt(attempts, this.baseDelayMs, this.maximumDelayMs)
      ).toISOString()
    };
    if (attempts >= this.maximumAttempts) {
      await this.atomicWrite(
        this.fileFor("dead-letter", tenant, deliveryId),
        this.encrypt(
          {
            ...failed,
            deadLetteredAt: now.toISOString()
          },
          tenant
        )
      );
      await fs.unlink(pendingPath);
      return { deadLettered: true, record: failed };
    }
    await this.atomicWrite(pendingPath, this.encrypt(failed, tenant));
    return { deadLettered: false, record: failed };
  }

  async list(state, tenant = "shared") {
    const directory = this.directoryFor(state, tenant);
    let names = [];
    try {
      names = await fs.readdir(directory);
    } catch (error) {
      if (error.code === "ENOENT") {
        return [];
      }
      throw error;
    }
    const records = [];
    for (const name of names.filter((entry) => entry.endsWith(".json")).sort()) {
      records.push(await this.read(path.join(directory, name)));
    }
    return records;
  }

  async retryable(tenant = "shared", now = Date.now()) {
    return (await this.list("pending", tenant)).filter(
      (record) => Date.parse(record.nextAttemptAt) <= now
    );
  }

  async revive(tenant, deliveryId) {
    const deadPath = this.fileFor("dead-letter", tenant, deliveryId);
    const record = await this.read(deadPath);
    const revived = {
      ...record,
      attempts: 0,
      lastError: null,
      nextAttemptAt: new Date().toISOString()
    };
    delete revived.deadLetteredAt;
    await this.atomicWrite(
      this.fileFor("pending", tenant, deliveryId),
      this.encrypt(revived, tenant)
    );
    await fs.unlink(deadPath);
    return revived;
  }

  async stats(tenant = "shared") {
    const [pending, completed, deadLetter] = await Promise.all([
      this.list("pending", tenant),
      this.list("completed", tenant),
      this.list("dead-letter", tenant)
    ]);
    return {
      completed: completed.length,
      deadLetter: deadLetter.length,
      pending: pending.length,
      tenant
    };
  }

  async prune(tenant = "shared", now = Date.now()) {
    const states = [
      {
        dateField: "completedAt",
        retentionMs: this.completedRetentionMs,
        state: "completed"
      },
      {
        dateField: "deadLetteredAt",
        retentionMs: this.deadLetterRetentionMs,
        state: "dead-letter"
      }
    ];
    const removed = [];
    for (const { dateField, retentionMs, state } of states) {
      if (!Number.isFinite(retentionMs) || retentionMs < 0) {
        continue;
      }
      for (const record of await this.list(state, tenant)) {
        const recordedAt = Date.parse(record[dateField] || record.receivedAt);
        if (!Number.isFinite(recordedAt) || now - recordedAt < retentionMs) {
          continue;
        }
        await Promise.all([
          fs.unlink(this.fileFor(state, tenant, record.deliveryId)).catch(
            (error) => {
              if (error.code !== "ENOENT") {
                throw error;
              }
            }
          ),
          fs
            .unlink(this.fileFor("receipts", tenant, record.deliveryId))
            .catch((error) => {
              if (error.code !== "ENOENT") {
                throw error;
              }
            })
        ]);
        removed.push({ deliveryId: record.deliveryId, state });
      }
    }
    return removed;
  }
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
      throw new Error("Hawk circuit breaker is open.");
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

export async function replayDeliveries({
  handler,
  journal,
  maximum = 25,
  tenant = "shared"
}) {
  const records = (await journal.retryable(tenant)).slice(0, maximum);
  const results = [];
  for (const record of records) {
    try {
      const result = await handler(record);
      await journal.complete(tenant, record.deliveryId, result);
      results.push({ deliveryId: record.deliveryId, status: "completed" });
    } catch (error) {
      const failure = await journal.fail(
        tenant,
        record.deliveryId,
        error
      );
      results.push({
        deliveryId: record.deliveryId,
        status: failure.deadLettered ? "dead-letter" : "retry"
      });
    }
  }
  return results;
}
