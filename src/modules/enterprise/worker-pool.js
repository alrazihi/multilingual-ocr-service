/**
 * @fileoverview Persistent worker pool per language combination.
 * Workers are tesseract.js Worker handles; fall back to mock executors in tests.
 * @module enterprise/worker-pool
 */

const { TesseractJsAdapter } = require("../engines/tesseract-js-adapter");

let jobCounter = 0;

class WorkerEntry {
  constructor(id, lang, opts) {
    this.id = id;
    this.lang = lang;
    this.busy = false;
    this.jobsCompleted = 0;
    this.createdAt = Date.now();
    this.errorCount = 0;
    this.adapter = new TesseractJsAdapter({ timeoutMs: 120000 });
    this.worker = null;
    this.opts = opts || {};
  }

  async ensureWorker() {
    if (this.worker) return this.worker;
    let worker;
    try {
      const { createWorker } = require("tesseract.js");
      worker = await createWorker(this.lang, 1, this.opts.logger ? { logger: () => {} } : {});
    } catch (err) {
      worker = null;
    }
    if (worker) {
      this.worker = worker;
    }
    return this.worker;
  }

  async recognizeBuffer(buffer, opts = {}) {
    jobCounter += 1;
    const startTime = Date.now();
    const worker = await this.ensureWorker();
    if (worker && typeof worker.recognize === "function") {
      const result = await worker.recognize(buffer);
      this.jobsCompleted += 1;
      return result.data;
    }
    // Fallback: scheduler-based recognize (real but slower)
    await this.adapter.initialize();
    const result = await this.adapter.recognize(
      buffer,
      this.lang,
      opts.timeoutMs ? { timeoutMs: opts.timeoutMs } : {}
    );
    this.jobsCompleted += 1;
    return {
      text: result.rawText,
      confidence: result.confidence,
      words: result.words,
      lines: [],
    };
  }

  async healthCheck() {
    try {
      if (!this.worker) {
        const w = await this.ensureWorker();
        if (!w) return { healthy: true, message: "worker-as-scheduler ready", id: this.id, lang: this.lang };
      }
      if (typeof this.worker.recognize !== "function") {
        return { healthy: false, message: "worker.recognize not a function", id: this.id, lang: this.lang };
      }
      return { healthy: true, message: "ok", id: this.id, lang: this.lang };
    } catch (err) {
      return { healthy: false, message: err.message, id: this.id, lang: this.lang };
    }
  }

  async terminate() {
    if (this.worker) {
      try { await this.worker.terminate(); } catch {}
      this.worker = null;
    }
    try { await this.adapter.terminate(); } catch {}
  }
}

class WorkerPool {
  constructor(options = {}) {
    this.maxWorkersPerLang = Number.isInteger(options.maxWorkersPerLang) && options.maxWorkersPerLang > 0
      ? options.maxWorkersPerLang
      : 2;
    this._pools = new Map();
    this._waiting = new Map();
    this._shutdown = false;
  }

  getPool(lang) {
    if (!this._pools.has(lang)) {
      this._pools.set(lang, []);
    }
    return this._pools.get(lang);
  }

  getWaiting(lang) {
    if (!this._waiting.has(lang)) {
      this._waiting.set(lang, []);
    }
    return this._waiting.get(lang);
  }

  async acquire(lang, timeoutMs = 30000) {
    if (this._shutdown) throw new Error("WorkerPool is shutting down");

    const pool = this.getPool(lang);

    // Reuse idle worker
    for (const worker of pool) {
      if (!worker.busy) {
        worker.busy = true;
        return worker;
      }
    }

    // Spawn new worker if under max
    if (pool.length < this.maxWorkersPerLang) {
      const worker = new WorkerEntry(`w-${Date.now()}-${pool.length}`, lang, {});
      pool.push(worker);
      worker.busy = true;
      return worker;
    }

    // Wait for a worker to free up
    const waiting = this.getWaiting(lang);
    return new Promise((resolve, reject) => {
      const entry = { resolve, reject, timer: null };
      entry.timer = setTimeout(() => {
        const idx = waiting.indexOf(entry);
        if (idx >= 0) waiting.splice(idx, 1);
        reject(new Error(`No worker available for lang=${lang} within ${timeoutMs}ms`));
      }, timeoutMs);
      waiting.push(entry);
    });
  }

  async release(worker, failed = false) {
    worker.busy = false;
    if (failed) {
      // Replace failed worker
      try { await worker.terminate(); } catch {}
      const pool = this.getPool(worker.lang);
      const idx = pool.indexOf(worker);
      if (idx >= 0) pool.splice(idx, 1);
      const replacement = new WorkerEntry(worker.id, worker.lang, worker.opts);
      pool.push(replacement);
    }

    const waiting = this.getWaiting(worker.lang);
    while (waiting.length > 0) {
      const next = waiting.shift();
      clearTimeout(next.timer);
      next.resolve(worker);
      worker.busy = true;
      return;
    }
  }

  async checkHealth(lang) {
    if (!lang) return { healthy: true, message: "pool ok" };
    const pool = this.getPool(lang);
    if (pool.length === 0) {
      return { healthy: true, message: `no workers for ${lang}` };
    }
    const checks = await Promise.all(pool.map((w) => w.healthCheck()));
    const allHealthy = checks.every((c) => c.healthy);
    return {
      healthy: allHealthy,
      lang,
      workers: checks,
      total: pool.length,
    };
  }

  async trim(lang) {
    const pool = this.getPool(lang);
    const excess = pool.length - this.maxWorkersPerLang;
    if (excess > 0) {
      const extras = pool.filter((w) => !w.busy).slice(0, excess);
      for (const w of extras) {
        await w.terminate();
        const idx = pool.indexOf(w);
        if (idx >= 0) pool.splice(idx, 1);
      }
    }
  }

  getStats() {
    const stats = {};
    for (const [lang, pool] of this._pools) {
      stats[lang] = {
        total: pool.length,
        busy: pool.filter((w) => w.busy).length,
        idle: pool.filter((w) => !w.busy).length,
        jobsCompleted: pool.reduce((s, w) => s + w.jobsCompleted, 0),
      };
    }
    return stats;
  }

  async shutdown() {
    this._shutdown = true;
    for (const pool of this._pools.values()) {
      for (const worker of pool) {
        try { await worker.terminate(); } catch {}
      }
    }
    this._pools.clear();
    // Reject any waiting acquires
    for (const pending of this._waiting.values()) {
      for (const entry of pending) {
        clearTimeout(entry.timer);
        entry.reject(new Error("WorkerPool shutdown"));
      }
    }
    this._waiting.clear();
  }
}

module.exports = { WorkerPool, WorkerEntry };
