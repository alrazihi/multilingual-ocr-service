/**
 * @fileoverview Enterprise job model.
 * @module enterprise/job
 */

const { randomUUID } = require("crypto");

const PRIORITIES = ["high", "normal", "low"];

class Job {
  constructor(options = {}) {
    if (!options || typeof options.type !== "string") {
      throw new TypeError("Job requires a string type");
    }
    this.id = options.id || randomUUID();
    this.type = options.type;
    this.payload = options.payload !== undefined ? options.payload : null;
    this.priority = PRIORITIES.includes(options.priority) ? options.priority : "normal";
    this.maxAttempts = Number.isInteger(options.maxAttempts) && options.maxAttempts > 0 ? options.maxAttempts : 3;
    this.attempts = 0;
    this.state = "queued";
    this.createdAt = Date.now();
    this.updatedAt = this.createdAt;
    this.idempotencyKey = options.idempotencyKey || null;
    this.deadline = Number.isFinite(options.timeout) && options.timeout > 0 ? Date.now() + options.timeout : null;
    this.result = null;
    this.error = null;
    this.canceled = false;
  }

  toJSON() {
    return {
      id: this.id,
      type: this.type,
      priority: this.priority,
      state: this.state,
      attempts: this.attempts,
      idempotencyKey: this.idempotencyKey,
      createdAt: this.createdAt,
      updatedAt: this.updatedAt,
    };
  }
}

module.exports = { Job, PRIORITIES };
