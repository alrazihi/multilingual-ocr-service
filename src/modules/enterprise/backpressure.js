/**
 * @fileoverview Backpressure / admission control.
 * Limits max concurrent running jobs, max pending jobs, and resource usage (CPU/memory).
 * @module enterprise/backpressure
 */

const os = require("os");

class BackpressureController {
  constructor(options = {}) {
    this.maxConcurrentJobs =
      options.maxConcurrentJobs !== undefined ? options.maxConcurrentJobs : 4;
    this.maxPendingJobs =
      options.maxPendingJobs !== undefined ? options.maxPendingJobs : 100;
    this.memoryLimitPercent =
      options.memoryLimitPercent !== undefined ? options.memoryLimitPercent : 95;
    this.cpuLimitPercent =
      options.cpuLimitPercent !== undefined ? options.cpuLimitPercent : 95;
    this._running = 0;
    this._pending = 0;
    this._suspended = false;
  }

  running() {
    return this._running;
  }

  pending() {
    return this._pending;
  }

  suspended() {
    return this._suspended;
  }

  canAccept() {
    if (this._suspended) return false;
    if (this._running >= this.maxConcurrentJobs) return false;
    if (this._pending >= this.maxPendingJobs) return false;

    const totalMem = os.totalmem();
    const freeMem = os.freemem();
    const usedPercent = (1 - freeMem / totalMem) * 100;
    if (usedPercent > this.memoryLimitPercent) return false;

    const cpus = os.cpus().length;
    const usage = process.cpuUsage();
    const cpuPercent = ((usage.user + usage.system) / (cpus * 1e6)) * 100;
    if (!Number.isFinite(cpuPercent)) return false;
    if (cpuPercent > this.cpuLimitPercent) {
      this._suspended = true;
      return false;
    }
    return true;
  }

  incrementRunning() {
    this._running += 1;
  }

  decrementRunning() {
    this._running = Math.max(0, this._running - 1);
  }

  incrementPending() {
    this._pending += 1;
  }

  decrementPending() {
    this._pending = Math.max(0, this._pending - 1);
  }

  metrics() {
    const totalMem = os.totalmem();
    const freeMem = os.freemem();
    return {
      running: this._running,
      pending: this._pending,
      suspended: this._suspended,
      maxConcurrentJobs: this.maxConcurrentJobs,
      maxPendingJobs: this.maxPendingJobs,
      memoryUsedPercent: Math.round(((1 - freeMem / totalMem) * 100) * 100) / 100,
    };
  }
}

module.exports = { BackpressureController };
