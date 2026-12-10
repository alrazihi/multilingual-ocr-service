/**
 * @fileoverview Enterprise OCR service — wires job queue, worker pool,
 * retry policy, dead-letter queue, idempotency, backpressure, and
 * graceful draining into a single production entry point.
 * @module enterprise/enterprise-service
 */

const { JobQueue, AdmissionControlError } = require("./job-queue");
const { Job } = require("./job");
const { RetryPolicy } = require("./retry-policy");
const { DeadLetterQueue } = require("./dead-letter-queue");
const { IdempotencyRegistry } = require("./idempotency");
const { WorkerPool } = require("./worker-pool");
const { BackpressureController } = require("./backpressure");
const { MemoryAwarePdfProcessor } = require("./memory-aware-pdf");

class TimeoutError extends Error {
  constructor(message) {
    super(message);
    this.name = "TimeoutError";
  }
}

class CancellationError extends Error {
  constructor(message) {
    super(message);
    this.name = "CancellationError";
  }
}

function runWithTimeout(promise, ms) {
  if (!ms || ms <= 0) return promise;
  let timer;
  const timeoutPromise = new Promise((_resolve, reject) => {
    timer = setTimeout(() => reject(new TimeoutError("Job exceeded deadline")), ms);
  });
  return Promise.race([promise, timeoutPromise]).finally(() => clearTimeout(timer));
}

class EnterpriseService {
  constructor(options = {}) {
    this.options = options;

    const queueOpts = {};
    if (options.maxPendingJobs !== undefined) queueOpts.maxPending = options.maxPendingJobs;
    this.queue = new JobQueue(queueOpts);

    this.retryPolicy = new RetryPolicy({
      baseDelay: options.retryBaseDelayMs !== undefined ? options.retryBaseDelayMs : 1000,
      maxDelay: options.retryMaxDelayMs !== undefined ? options.retryMaxDelayMs : 60000,
      multiplier: options.retryMultiplier !== undefined ? options.retryMultiplier : 2,
      jitter: options.retryJitter !== undefined ? options.retryJitter : true,
    });

    this.dlq = new DeadLetterQueue({ maxRetained: options.maxDlqRetained !== undefined ? options.maxDlqRetained : Infinity });
    this.idempotency = new IdempotencyRegistry();

    const poolOpts = {};
    if (options.maxWorkersPerLang !== undefined) poolOpts.maxWorkersPerLang = options.maxWorkersPerLang;
    this.workerPool = new WorkerPool(poolOpts);

    this.backpressure = new BackpressureController({
      maxConcurrentJobs: options.maxConcurrentJobs !== undefined ? options.maxConcurrentJobs : 4,
      maxPendingJobs: options.maxPendingJobs !== undefined ? options.maxPendingJobs : 100,
    });

    this._activeJobs = new Map();
    this._shutdown = false;
    this._engine = null;
  }

  setEngine(engine) {
    this._engine = engine;
  }

  /**
   * Submit a job (single document or batch item). Returns the Job.
   * Idempotent: same idempotencyKey returns the existing job instead of creating a duplicate.
   */
  enqueueJob(options) {
    const lang = options.lang || "eng";
    const type = options.type || "ocr";
    const idempotencyKey = options.idempotencyKey || null;

    if (idempotencyKey && this.idempotency.has(idempotencyKey)) {
      const existing = this.idempotency._keys.get(idempotencyKey);
      return existing;
    }

    const job = new Job({
      id: options.id,
      type,
      lang,
      priority: options.priority || "normal",
      payload: {
        lang,
        buffer: options.buffer || (options.payload && options.payload.buffer),
        filePath: options.filePath || (options.payload && options.payload.filePath),
        text: options.text || (options.payload && options.payload.text),
      },
      maxAttempts: options.maxAttempts !== undefined ? options.maxAttempts : 3,
      timeout: options.timeoutMs !== undefined ? options.timeoutMs : 120000,
      idempotencyKey,
    });

    this.idempotency.acquire(idempotencyKey, job);

    this.backpressure.incrementPending();
    try {
      this.queue.enqueue(job);
    } catch (err) {
      this.backpressure.decrementPending();
      throw err;
    }

    this._startConsumer();
    return job;
  }

  _startConsumer() {
    if (this._consumerRunning) return;
    this._consumerRunning = true;
    this._consumeLoop();
  }

  async _consumeLoop() {
    while (!this._shutdown) {
      if (this._shutdown) break;
      const job = this.queue.dequeue();
      if (!job) {
        if (this.queue.size === 0 && this.backpressure.pending() === 0 && this.backpressure.running() === 0) {
          break;
        }
        await new Promise((r) => setTimeout(r, 50));
        continue;
      }

      if (!this.backpressure.canAccept()) {
        this.queue.pending.unshift(job);
        await new Promise((r) => setTimeout(r, 100));
        continue;
      }

      this.backpressure.incrementRunning();
      this.backpressure.decrementPending();

      this._processJob(job).catch((e) => console.error("[EnterpriseService] job error:", e.message));
    }
    this._consumerRunning = false;
  }

  async _processJob(job) {
    job.state = "running";
    job.updatedAt = Date.now();
    const { buffer, filePath, lang, text } = job.payload;

    const deadline = job.deadline ? job.deadline - Date.now() : job.payload.timeoutMs || 120000;

    try {
      if (job.canceled) throw new CancellationError("Job canceled");
      const start = Date.now();
      let result;

      if (text) {
        result = await this._recognize(Buffer.from(text), lang, deadline);
      } else if (filePath && String(filePath).toLowerCase().endsWith(".pdf")) {
        result = await this._processPdfFile(filePath, lang);
      } else {
        const buf = buffer || require("fs").readFileSync(filePath);
        result = await this._recognize(buf, lang, deadline);
      }

      job.result = result;
      job.state = "succeeded";
      job.updatedAt = Date.now();
      this.idempotency.release(job.idempotencyKey);
      return result;
    } catch (err) {
      const attempted = job.attempts + 1;
      const shouldRetry = this.retryPolicy.shouldRetry(err, attempted, job.maxAttempts);
      if (shouldRetry && attempted <= job.maxAttempts) {
        job.attempts = attempted;
        job.state = "retrying";
        const delay = this.retryPolicy.computeDelay(attempted);
        setTimeout(() => {
          job.state = "queued";
          this.queue.pending.push(job);
          this._sortPendingIfNeeded();
          this._startConsumer();
        }, delay);
        return { retried: true, delay, attempt: attempted };
      }

      job.attempts = attempted;
      job.state = "failed";
      job.error = err;
      job.updatedAt = Date.now();
      this.idempotency.release(job.idempotencyKey);
      this.dlq.push(job, err);
      throw err;
    } finally {
      this.backpressure.decrementRunning();
    }
  }

  _sortPendingIfNeeded() {
    if (this.queue.pending.length > 1) {
      this.queue._sortPending();
    }
  }

  async _recognize(buffer, lang, deadline) {
    // Prefer injected engine (mockable in tests)
    if (this._engine && typeof this._engine.recognizeBuffer === "function") {
      return this._engine.recognizeBuffer(buffer, lang, { timeoutMs: deadline });
    }
    if (this._engine && typeof this._engine.recognize === "function") {
      const res = await this._engine.recognize(buffer, lang, { timeoutMs: deadline });
      return { text: res.rawText || res.text, confidence: res.confidence, words: res.words || [] };
    }
    // Default: use worker pool tesseract path
    const worker = await this.workerPool.acquire(lang, 30000);
    try {
      return await runWithTimeout(worker.recognizeBuffer(buffer, { timeoutMs: deadline }), deadline);
    } finally {
      try { await this.workerPool.release(worker); } catch {}
    }
  }

  async _processText(text) {
    return { text, confidence: 0, words: [], source: "text" };
  }

  async _processPdfFile(filePath, lang) {
    const pages = [];
    for await (const page of new MemoryAwarePdfProcessor().process(filePath, { maxPages: 50 })) {
      pages.push({ page: page.page, text: page.text });
    }
    return { pages, source: "pdf", lang };
  }

  async processPdfPages(filePath, lang, handler) {
    for await (const page of new MemoryAwarePdfProcessor().process(filePath)) {
      await handler({ page: page.page, text: page.text });
    }
    return;
  }

  async status() {
    return this.health();
  }

  async health() {
    return {
      queue: { size: this.queue.size },
      running: this.backpressure.running(),
      pending: this.backpressure.pending(),
      backpressure: this.backpressure.metrics(),
      workers: this.workerPool.getStats(),
      dlq: this.dlq.list(),
      dlqSize: this.dlq.size,
      idempotencyKeys: this.idempotency._keys.size,
      _shutdown: this._shutdown,
      healthy: !this._shutdown && this.backpressure.canAccept(),
    };
  }

  async drain() {
    while (this.queue.size > 0 || this.backpressure.running() > 0) {
      await new Promise((r) => setTimeout(r, 50));
    }
  }

  async shutdown() {
    this._shutdown = true;
    await this.drain();
    await this.workerPool.shutdown();
  }
}

module.exports = { EnterpriseService, TimeoutError, CancellationError };
