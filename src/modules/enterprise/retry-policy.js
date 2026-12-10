/**
 * @fileoverview Exponential backoff retry policy.
 * @module enterprise/retry-policy
 */

class RetryPolicy {
  constructor(options = {}) {
    this.baseDelay = Number.isFinite(options.baseDelay) && options.baseDelay > 0 ? options.baseDelay : 1000;
    this.maxDelay = Number.isFinite(options.maxDelay) && options.maxDelay > 0 ? options.maxDelay : 60000;
    this.multiplier = Number.isFinite(options.multiplier) && options.multiplier > 0 ? options.multiplier : 2;
    this.jitter = Boolean(options.jitter !== undefined ? options.jitter : true);
  }

  computeDelay(attempt) {
    if (attempt <= 1) return 0;
    const delay = this.baseDelay * Math.pow(this.multiplier, attempt - 2);
    const capped = Math.min(delay, this.maxDelay);
    if (this.jitter) {
      const jitter = Math.random() * capped * 0.2;
      return Math.round(capped - jitter + (jitter * 2));
    }
    return Math.round(capped);
  }

  shouldRetry(error, attempt, maxAttempts) {
    if (attempt >= maxAttempts) return false;
    const transientErrors = [
      "ETIMEOUT",
      "ECONNRESET",
      "EPIPE",
      "ESOCKET",
      "ESRCH",
      "ENOENT",
      "ENOTDIR",
      "ENOTEMPTY",
      "EBUSY",
      "EAGAIN",
    ];
    if (error && typeof error === "object") {
      const msg = (error.message || "").toUpperCase();
      if (transientErrors.some((e) => msg.includes(e))) return true;
    }
    return true;
  }
}

module.exports = { RetryPolicy };
