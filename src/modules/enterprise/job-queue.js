/**
 * @fileoverview Priority job queue with admission control (backpressure).
 * @module enterprise/job-queue
 */

const { PRIORITIES } = require("./job");

const PRIORITY_RANK = { high: 0, normal: 1, low: 2 };

class AdmissionControlError extends Error {
  constructor(message) {
    super(message);
    this.name = "AdmissionControlError";
  }
}

class JobQueue {
  constructor(options = {}) {
    this.maxPending = options.maxPending !== undefined ? options.maxPending : Infinity;
    this.jobs = new Map();
    this.pending = [];
  }

  enqueue(job) {
    if (this.jobs.has(job.id)) {
      throw new Error(`Job already exists: ${job.id}`);
    }
    if (this.pending.length >= this.maxPending) {
      throw new AdmissionControlError(
        `Job queue admission rejected: pending=${this.pending.length} max=${this.maxPending}`
      );
    }
    this.jobs.set(job.id, job);
    job.state = "queued";
    this.pending.push(job);
    this._sortPending();
    return job;
  }

  dequeue() {
    while (this.pending.length > 0) {
      this._sortPending();
      return this.pending.shift();
    }
    return null;
  }

  peek() {
    this._sortPending();
    return this.pending.length > 0 ? this.pending[0] : null;
  }

  _sortPending() {
    this.pending.sort((a, b) => {
      const ra = PRIORITY_RANK[a.priority];
      const rb = PRIORITY_RANK[b.priority];
      if (ra !== rb) return ra - rb;
      return a.createdAt - b.createdAt;
    });
  }

  has(jobId) {
    return this.jobs.has(jobId);
  }

  get(jobId) {
    return this.jobs.get(jobId) || null;
  }

  get size() {
    return this.pending.length;
  }
}

module.exports = { JobQueue, AdmissionControlError, PRIORITY_RANK };
