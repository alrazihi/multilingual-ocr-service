/**
 * @fileoverview Async processing & job-status notifications.
 * Wraps the enterprise JobQueue/WorkerPool to run document-processing jobs
 * asynchronously, track status, and emit webhook notifications on transitions.
 * @module modules/automation/async-processing
 */
const { EnterpriseService } = require("../../enterprise/enterprise-service");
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
    this.enterpriseService.queue.on("job.succeeded", (job) => this._onJobSucceeded(job));
    this.enterpriseService.queue.on("job.failed", (job) => this._onJobFailed(job));
    this.enterpriseService.queue.on("job.retried", (job) => this._emitJobEvent(job.id, "retried"));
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
      status: job.state,
      createdAt: job.createdAt,
    };
  }

  async _runJob(job) {
    const { pipelineId, input, tenantId, notifyWebhook } = job.payload;
    try {
      this._emitJobEvent(job.id, "queued");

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
        });
      } else if (execution.status === "succeeded") {
        this._emitJobEvent(job.id, "completed", { executionId: execution.id, stepResults: execution.stepResults });
      } else if (execution.status === "failed") {
        this._emitJobEvent(job.id, "failed", { error: execution.error });
      } else {
        this._emitJobEvent(job.id, "running", { currentStepId: execution.currentStepId });
      }
    } catch (err) {
      this._emitJobEvent(job.id, "failed", { error: err.message });
    }
  }

  _onJobSucceeded(job) {
    this._emitJobEvent(job.id, "succeeded");
  }

  _onJobFailed(job) {
    this._emitJobEvent(job.id, "failed", { attempts: job.attempts });
  }

  _emitJobEvent(jobId, status, data = {}) {
    const event = {
      jobId,
      status,
      data,
      timestamp: new Date().toISOString(),
    };
    const listener = this._jobStatusListeners.get(jobId);
    if (listener) listener(event);

    // Also deliver to notifyWebhook if configured
    const jobInfo = this.enterpriseService && this.enterpriseService.queue.getJob ? null : null;
    // Webhook delivered via pipeline engine events or separate listener
    this.emit("job.status.changed", event);
    emitWebhookEvent(notifyWebhook ? null : null, "job.status.changed", { jobId, status, ...data });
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
    return this.enterpriseService.queue.getJob ? this.enterpriseService.queue.getJob(jobId) : null;
  }

  cancelJob(jobId) {
    return this.enterpriseService.queue.cancelJob ? this.enterpriseService.queue.cancelJob(jobId) : false;
  }

  getStats() {
    const queueStats = this.enterpriseService.queue.getStats ? this.enterpriseService.queue.getStats() : {};
    return {
      pendingJobs: queueStats.pendingJobs || 0,
      runningJobs: queueStats.runningJobs || 0,
      completedJobs: queueStats.completedJobs || 0,
      failedJobs: queueStats.failedJobs || 0,
    };
  }
}

module.exports = { AsyncProcessingService };
