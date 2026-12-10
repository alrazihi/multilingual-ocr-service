/**
 * @fileoverview Dead-letter queue for permanently failed jobs.
 * @module enterprise/dead-letter-queue
 */

class DeadLetterQueue {
  constructor(options = {}) {
    this.maxRetained = Number.isInteger(options.maxRetained) && options.maxRetained > 0 ? options.maxRetained : Infinity;
    this.items = new Map();
  }

  push(job, error) {
    const entry = {
      id: job.id,
      job,
      error: error ? String(error.message || error) : "Unknown error",
      deadLetteredAt: Date.now(),
      attempts: job.attempts,
    };
    if (this.items.size >= this.maxRetained) {
      this._pruneOldest();
    }
    this.items.set(job.id, entry);
    return entry;
  }

  _pruneOldest() {
    const oldest = Array.from(this.items.keys())[0];
    if (oldest) this.items.delete(oldest);
  }

  get(jobId) {
    return this.items.get(jobId) || null;
  }

  has(jobId) {
    return this.items.has(jobId);
  }

  list() {
    return Array.from(this.items.values());
  }

  clear() {
    this.items.clear();
  }

  get size() {
    return this.items.size;
  }
}

module.exports = { DeadLetterQueue };
