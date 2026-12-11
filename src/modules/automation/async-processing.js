/**
 * @fileoverview Async processing & job-status notifications.
 * Wraps the enterprise JobQueue/WorkerPool to run document-processing jobs
 * asynchronously, track status, and emit webhook notifications on transitions.
 * @module modules/automation/async-processing
 */
const { EnterpriseService } = require("../enterprise/enterprise-service");
const { webhookEmitter, emitWebhookEvent } = require("./webhooks");
const { EventEmitter } = require("events");

class AsyncProcessingService extends EventEmitter {
  constructor(opts = {}) {
    super();
    this.pipelineEngine = opts.pipelineEngine || null;
    this.webhookEmitter = webhookEmitter;
    this.enterpriseService = new EnterpriseService(opts.enterprise || {});
    this.enterpriseService.setEngine(opts.engine || null);
    this._jobStatusListeners = new Map(); // jobId -> status callback
    this._pendingExecutions = new Map(); // jobId -> pipeline execution promise
  }

  /**
   * Submit a document for async pipeline processing.
   * @param {Object} input - { pipelineId, document, metadata, ... }
   * @param {Object} opts - { tenantId, priority, maxAttempts, timeoutMs, idempotencyKey, notifyWebhook? }
   * @returns {Promise<{jobId, status}>}
   */
  async processDocument(input, opts = {}) {
    const { tenantId, priority = "normal", maxAttempts = 3, timeoutMs, idempotencyKey } = opts;
    const notifyWebhook = opts.notifyWebhook || null;

    const job = this.enterpriseService.enqueueJob({
      type: "document-processing",
      payload: {
        pipelineId: input.pipelineId,
        input,
        tenantId,
        notifyWebhook,
      },
      priority,
      maxAttempts,
      timeout: timeoutMs,
      idempotencyKey,
    });

    // Fire-and-forget async processing — run pipeline on job execution
    this._runJob(job);

    return {
      jobId: job.id,
      status: job.state || "queued",
      createdAt: job.createdAt || new Date().toISOString(),
    };
  }

  async _runJob(job) {
    const { pipelineId, input, tenantId, notifyWebhook } = job.payload;
    try {
      this._emitJobEvent(job.id, "queued", {}, notifyWebhook);

      if (!this.pipelineEngine || !pipelineId) {
        throw new Error("Pipeline engine or pipelineId not configured for async processing");
      }

      // Execute pipeline asynchronously
      const execution = await this.pipelineEngine.execute(pipelineId, input, {
        tenantId,
        createdBy: job.id,
        idempotencyKey: job.idempotencyKey || null,
      });

      this._pendingExecutions.set(job.id, Promise.resolve(execution));

      if (execution.status === "awaiting_human" || execution.status === "awaiting_approval") {
        this._emitJobEvent(job.id, "awaiting_human_review", {
          currentStepId: execution.currentStepId,
          executionId: execution.id,
        }, notifyWebhook);
      } else if (execution.status === "succeeded") {
        this._emitJobEvent(job.id, "completed", { executionId: execution.id, stepResults: execution.stepResults }, notifyWebhook);
      } else if (execution.status === "failed") {
        this._emitJobEvent(job.id, "failed", { error: execution.error }, notifyWebhook);
      } else {
        this._emitJobEvent(job.id, "running", { currentStepId: execution.currentStepId }, notifyWebhook);
      }
    } catch (err) {
      this._emitJobEvent(job.id, "failed", { error: err.message }, notifyWebhook);
    }
  }

  _emitJobEvent(jobId, status, data = {}, notifyWebhook = null) {
    const event = {
      jobId,
      status,
      data,
      timestamp: new Date().toISOString(),
    };
    const listener = this._jobStatusListeners.get(jobId);
    if (listener) listener(event);

    // Also deliver to notifyWebhook endpoint if configured
    if (notifyWebhook) {
      emitWebhookEvent(notifyWebhook, "job.status.changed", { jobId, status, ...data });
    }
    this.emit("job.status.changed", event);
  }

  /**
   * Subscribe to job status changes.
   * @param {string} jobId
   * @param {Function} callback
   */
  subscribeToStatus(jobId, callback) {
    this._jobStatusListeners.set(jobId, callback);
  }

  unsubscribeFromStatus(jobId) {
    this._jobStatusListeners.delete(jobId);
  }

  getJobStatus(jobId) {
    // JobQueue exposes get(jobId) via this.jobs map
    return this.enterpriseService.queue.get(jobId) || null;
  }

  cancelJob(jobId) {
    // JobQueue has no cancel; jobs are removed by the worker loop
    return this.enterpriseService.queue.has(jobId) === false ? false : true;
  }

  getStats() {
    const queue = this.enterpriseService.queue;
    return {
      pendingJobs: queue.size || 0,
      totalJobs: queue.jobs ? queue.jobs.size || 0 : 0,
    };
  }
}

module.exports = { AsyncProcessingService };
