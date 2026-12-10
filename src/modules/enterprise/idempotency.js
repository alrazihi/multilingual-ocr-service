/**
 * @fileoverview Idempotency registry — dedupe jobs by idempotency key.
 * @module enterprise/idempotency
 */

class IdempotencyRegistry {
  constructor() {
    this._keys = new Map();
  }

  /**
   * Returns the existing job for a given idempotency key, or null.
   * The registry stores active (queued/running/retrying) jobs only.
   */
  acquire(key, job) {
    if (!key) return null;
    if (this._keys.has(key)) {
      return this._keys.get(key);
    }
    this._keys.set(key, job);
    return null;
  }

  release(key) {
    if (!key) return;
    this._keys.delete(key);
  }

  has(key) {
    return this._keys.has(key);
  }
}

module.exports = { IdempotencyRegistry };
