/**
 * @fileoverview Pipeline execution engine.
 * Runs a PipelineDefinition end-to-end: ingest → classify → OCR → extract →
 * conditional routing → human review → approval → file to repository.
 * Emits webhook events at each transition; supports idempotency, retries, DLQ.
 * @module modules/automation/engine
 */
const {
  STEP_TYPES, STEP_STATUS, PIPELINE_STATUS, EXECUTION_STATUS,
} = require("./pipeline-def");
const { createEngine } = require("../engines/factory");
const { runDocumentIntelligence } = require("../document-intelligence/pipeline");
const { DocumentLifecycleService } = require("../document-repository/lifecycle");
const { DocumentRepository } = require("../document-repository/repository");
const { ReviewWorkstation } = require("../review-workstation/workstation");
const { webhookEmitter } = require("./webhooks");
const { EventEmitter } = require("events");

class PipelineEngine extends EventEmitter {
  constructor(opts = {}) {
    super();
    this.pipelines = new Map(); // pipelineId -> PipelineDefinition
    this.executions = new Map(); // execId -> PipelineExecution
    this.lifecycleService = opts.lifecycleService || new DocumentLifecycleService();
    this.reviewWorkstation = opts.reviewWorkstation || new ReviewWorkstation();
    this.defaultEngine = opts.defaultEngine || "tesseract.js";
    this.webhookEmitter = webhookEmitter;
  }

  registerPipeline(def) {
    if (!def || typeof def.id !== "string" || !def.steps) {
      const { PipelineDefinition } = require("./pipeline-def");
      def = new PipelineDefinition(def);
    }
    if (this.pipelines.has(def.id)) throw new Error(`Pipeline ${def.id} already exists`);
    this.pipelines.set(def.id, def);
    return def;
  }

  getPipeline(id) {
    return this.pipelines.get(id) || null;
  }

  listPipelines(tenantId, status = null) {
    return Array.from(this.pipelines.values())
      .filter((p) => !tenantId || p.tenantId === tenantId)
      .filter((p) => !status || p.status === status);
  }

  /**
   * Execute a pipeline against input.
   * @param {string} pipelineId
   * @param {Object} input - document ingestion data
   * @param {Object} opts - { tenantId, createdBy, idempotencyKey, engine }
   * @returns {Promise<PipelineExecution>}
   */
  async execute(pipelineId, input, opts = {}) {
    const pipeline = this.getPipeline(pipelineId);
    if (!pipeline) throw new Error(`Pipeline ${pipelineId} not found`);
    if (pipeline.status !== PIPELINE_STATUS.ACTIVE) throw new Error(`Pipeline ${pipelineId} is not active`);

    // Idempotency: if idempotencyKey provided, return existing execution
    if (opts.idempotencyKey) {
      for (const exec of this.executions.values()) {
        if (exec.idempotencyKey === opts.idempotencyKey) {
          return exec;
        }
      }
    }

    const execId = `exec_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const execution = new PipelineExecution({
      id: execId,
      pipelineId,
      pipelineVersion: pipeline.version,
      tenantId: pipeline.tenantId || (opts.tenantId || "default"),
      input,
      status: EXECUTION_STATUS.QUEUED,
      context: {},
      stepResults: new Map(),
      currentStepId: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      createdBy: opts.createdBy || null,
      idempotencyKey: opts.idempotencyKey || null,
      webhookEvents: [],
    });

    this.executions.set(execId, execution);

    // Run asynchronously
    this._runExecution(execution, pipeline).catch((err) => {
      console.error(`Pipeline execution ${execId} failed:`, err);
    });

    return execution;
  }

  /**
   * Internal execution loop: walks the step chain following next/onSuccess.
   */
  async _runExecution(execution, pipeline) {
    execution.status = EXECUTION_STATUS.RUNNING;
    execution.startedAt = new Date().toISOString();
    this._emitEvent(execution, "pipeline.started");

    let currentStepId = pipeline.entryStepId;
    let guard = 0;
    const maxSteps = 1000;

    while (currentStepId && guard++ < maxSteps) {
      const step = pipeline.getStep(currentStepId);
      if (!step) break;

      // Condition handling
      if (step.type === STEP_TYPES.CONDITION) {
        const { expression, trueStep, falseStep } = step.config;
        let shouldRun;
        try {
          const fn = new Function("ctx", `return (${expression});`);
          shouldRun = !!fn(execution.context);
        } catch {
          shouldRun = false;
        }
        currentStepId = shouldRun ? trueStep : falseStep;
        continue;
      }

      if (!step.enabled) {
        currentStepId = step.next;
        continue;
      }

      execution.currentStepId = currentStepId;
      execution._setStepStatus(currentStepId, STEP_STATUS.RUNNING);
      this._emitEvent(execution, `step.started`, { stepId: currentStepId });

      try {
        const handler = this._getStepHandler(step.type);
        if (!handler) throw new Error(`No handler for step type: ${step.type}`);
        const result = await this._runStepHandler(handler, step, execution);

        // Store result
        execution.stepResults.set(currentStepId, result);
        execution.context[`step.${currentStepId}`] = result;

        execution._setStepStatus(currentStepId, STEP_STATUS.SUCCEEDED);
        this._emitEvent(execution, `step.succeeded`, { stepId: currentStepId, result });

        // Determine next
        if (step.onSuccess) currentStepId = step.onSuccess;
        else if (step.next) currentStepId = step.next;
        else currentStepId = null;
      } catch (err) {
        // Retry logic
        if (step.retry && execution._getAttempt(currentStepId) < step.retry.maxAttempts) {
          execution._incrementAttempt(currentStepId);
          execution._setStepStatus(currentStepId, STEP_STATUS.RETRYING);
          const delay = Math.min(
            step.retry.baseDelayMs * Math.pow(2, execution._getAttempt(currentStepId) - 1),
            step.retry.maxDelayMs
          );
          await new Promise((r) => setTimeout(r, delay));
          continue; // retry same step
        }

        execution._setStepStatus(currentStepId, STEP_STATUS.FAILED);
        this._emitEvent(execution, `step.failed`, { stepId: currentStepId, error: err.message });

        // On failure: route via onFailure or stop
        if (step.onFailure) {
          currentStepId = step.onFailure;
          continue;
        } else {
          execution.status = EXECUTION_STATUS.FAILED;
          execution.error = { step: currentStepId, message: err.message, stack: err.stack };
          execution.finishedAt = new Date().toISOString();
          this._emitEvent(execution, "pipeline.failed", { error: execution.error });
          return;
        }
      }
    }

    execution.status = EXECUTION_STATUS.SUCCEEDED;
    execution.finishedAt = new Date().toISOString();
    this._emitEvent(execution, "pipeline.succeeded");
  }

  _getStepHandler(type) {
    switch (type) {
      case STEP_TYPES.INGEST: return (step, exec) => this._runIngest(step, exec);
      case STEP_TYPES.CLASSIFY: return (step, exec) => this._runClassify(step, exec);
      case STEP_TYPES.OCR: return (step, exec) => this._runOcr(step, exec);
      case STEP_TYPES.EXTRACT: return (step, exec) => this._runExtract(step, exec);
      case STEP_TYPES.CONDITION: return (step, exec) => this._runCondition(step, exec);
      case STEP_TYPES.HUMAN_REVIEW: return (step, exec) => this._runHumanReview(step, exec);
      case STEP_TYPES.APPROVAL: return (step, exec) => this._runApproval(step, exec);
      case STEP_TYPES.EXCEPTION: return (step, exec) => this._runException(step, exec);
      case STEP_TYPES.FILE: return (step, exec) => this._runFile(step, exec);
      case STEP_TYPES.NOTIFY: return (step, exec) => this._runNotify(step, exec);
      case STEP_TYPES.EXTERNAL: return (step, exec) => this._runExternal(step, exec);
      default: return null;
    }
  }

  async _runStepHandler(handler, step, execution) {
    // Timeout support
    if (step.timeoutMs && step.timeoutMs > 0) {
      return Promise.race([
        handler(step, execution),
        new Promise((_, reject) => setTimeout(() => reject(new Error("Step timeout")), step.timeoutMs)),
      ]);
    }
    return handler(step, execution);
  }

  // ---- Step Handlers ----

  async _runIngest(step, execution) {
    const { tenantId, title, content, metadata, docType, folderId, parentId } = {
      ...execution.input,
      ...step.config,
    };
    const result = await this.lifecycleService.ingestAndProcess({
      tenantId: tenantId || execution.tenantId,
      title: title || "Untitled",
      content: content || execution.input.content,
      metadata: metadata || execution.input.metadata || {},
      docType: docType || "document",
      folderId,
      parentId,
      userId: execution.createdBy,
    }, { engine: step.config.engine || execution.input.engine || this.defaultEngine });
    return { document: result.document, ocrResult: result.ocrResult };
  }

  async _runClassify(step, execution) {
    const ingestResult = execution.stepResults.get("ingest") || execution.context["step.ingest"];
    if (!ingestResult || !ingestResult.document) throw new Error("No document from ingest step");
    const doc = ingestResult.document;
    const docIntel = runDocumentIntelligence({
      pages: [{ text: doc.extractedText || "", bboxes: [] }],
    });
    return { classification: docIntel.classification, document: doc };
  }

  async _runOcr(step, execution) {
    const ocrStep = execution.stepResults.get("ingest");
    const classifyStep = execution.stepResults.get("classify");
    const doc = (classifyStep && classifyStep.document) || (ocrStep && ocrStep.document);
    if (!doc) throw new Error("No document for OCR");

    const engineName = step.config.engine || this.defaultEngine;
    const lang = step.config.language || doc.metadata?.ocrLanguage || "eng";

    // If document already has OCR text (from ingest), reuse; otherwise create engine
    if (doc.ocrIndexed) {
      return { ocrResult: { text: doc.extractedText, confidence: 1.0, engine: engineName, success: true } };
    }

    const engine = createEngine(engineName);
    if (!engine) throw new Error(`Engine ${engineName} not available`);

    // Try to process content
    let result;
    if (typeof engine.process === "function") {
      try {
        result = await engine.process(doc.content, { language: lang });
      } catch (err) {
        result = { success: false, error: err.message, engine: engineName };
      }
    } else {
      result = { success: true, text: doc.extractedText || "", engine: engineName };
    }

    if (result && result.success !== false) {
      await this.lifecycleService.repository.updateOcrResult(execution.tenantId, doc.id, {
        text: result.text || doc.extractedText || "",
        success: true,
        confidence: result.confidence || 1.0,
        engine: result.engine || engineName,
      });
    }
    return { ocrResult: result };
  }

  async _runExtract(step, execution) {
    const ocrStep = execution.stepResults.get("ocr") || execution.context["step.ocr"];
    const text = (ocrStep && ocrStep.ocrResult && ocrStep.ocrResult.text) || "";
    if (!text) throw new Error("No text to extract from");
    const result = runDocumentIntelligence({ pages: [{ text, bboxes: [] }] });
    return { extraction: result };
  }

  async _runCondition(step, execution) {
    const { expression, trueStep, falseStep } = step.config;
    let shouldRun;
    try {
      const fn = new Function("ctx", `return (${expression});`);
      shouldRun = !!fn(execution.context);
    } catch {
      shouldRun = false;
    }
    return { shouldRun, nextStepId: shouldRun ? trueStep : falseStep };
  }

  async _runHumanReview(step, execution) {
    const extractStep = execution.stepResults.get("extract") || execution.context["step.extract"];
    const doc = extractStep && extractStep.extraction && extractStep.extraction.document;
    if (!doc) throw new Error("No document for review");
    const task = await this.reviewWorkstation.reviewDocument({
      documentId: doc.id,
      tenantId: execution.tenantId,
      originalText: doc.extractedText || "",
      extractedData: extractStep.extraction.extraction || {},
      confidence: extractStep.extraction.extraction?.confidence || 0,
      documentType: extractStep.extraction.extraction?.classification?.documentType,
      language: doc.metadata?.ocrLanguage,
      assignedTo: step.config.assignedTo || null,
    });
    return { reviewTaskId: task.id, status: "awaiting" };
  }

  async _runApproval(step, execution) {
    const stages = step.config.stages || [];
    return { approvalStages: stages, status: "awaiting" };
  }

  async _runException(step, execution) {
    return { action: "exception", handled: true };
  }

  async _runFile(step, execution) {
    const ingestStep = execution.stepResults.get("ingest");
    if (!ingestStep || !ingestStep.document) throw new Error("No document to file");
    const doc = ingestStep.document;

    // Apply extraction results as metadata if available
    const extractStep = execution.stepResults.get("extract");
    const finalMetadata = { ...doc.metadata };
    if (extractStep && extractStep.extraction && extractStep.extraction.extraction) {
      for (const [k, v] of Object.entries(extractStep.extraction.extraction)) {
        if (typeof v === "string" || typeof v === "number" || typeof v === "boolean") {
          finalMetadata[k] = v;
        }
      }
    }

    // Update document metadata and mark as filed (versioned)
    const docId = doc.id;
    await this.lifecycleService.createVersion(execution.tenantId, docId, { metadata: finalMetadata });
    return { documentId: docId, filed: true };
  }

  async _runNotify(step, execution) {
    const { webhookUrl } = step.config;
    if (!webhookUrl) return { notified: false };
    // Send event via webhook emitter
    webhookEmitter.emit("pipeline.step_completed", {
      executionId: execution.id,
      stepId: execution.currentStepId,
      payload: { executionId: execution.id, stepId: execution.currentStepId, document: execution.input },
    });
    return { notified: true };
  }

  async _runExternal(step, execution) {
    const { adapter, method, params } = step.config;
    if (!adapter || !method) throw new Error("External step requires adapter and method");
    const adapterInstance = this._getExternalAdapter(adapter);
    if (!adapterInstance) throw new Error(`Adapter ${adapter} not found`);
    const result = await adapterInstance[method](params || {});
    return { adapter, method, result };
  }

  registerExternalAdapter(name, instance) {
    if (!this._externalAdapters) this._externalAdapters = new Map();
    this._externalAdapters.set(name, instance);
  }

  _getExternalAdapter(name) {
    if (!this._externalAdapters) return null;
    return this._externalAdapters.get(name) || null;
  }

  // ---- Event emission ----

  _emitEvent(execution, event, data = {}) {
    const eventObj = {
      id: `evt_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      executionId: execution.id,
      pipelineId: execution.pipelineId,
      type: event,
      data,
      timestamp: new Date().toISOString(),
    };
    execution.webhookEvents.push(eventObj);
    webhookEmitter.emit(event, eventObj);
    this.emit(event, eventObj);
  }
}

/**
 * PipelineExecution
 */
class PipelineExecution {
  constructor(data) {
    this.id = data.id;
    this.pipelineId = data.pipelineId;
    this.pipelineVersion = data.pipelineVersion;
    this.tenantId = data.tenantId;
    this.input = data.input;
    this.status = data.status;
    this.context = data.context;
    this.stepResults = data.stepResults;
    this.currentStepId = data.currentStepId;
    this.createdAt = data.createdAt;
    this.updatedAt = data.updatedAt;
    this.finishedAt = data.finishedAt;
    this.startedAt = data.startedAt;
    this.createdBy = data.createdBy;
    this.idempotencyKey = data.idempotencyKey;
    this.error = data.error || null;
    this.webhookEvents = data.webhookEvents || [];
    this._stepStatus = new Map();
    this._attempts = new Map();
  }

  _setStepStatus(stepId, status) {
    this._stepStatus.set(stepId, status);
    this.updatedAt = new Date().toISOString();
  }

  _getStepStatus(stepId) {
    return this._stepStatus.get(stepId) || "pending";
  }

  _getAttempt(stepId) {
    return this._attempts.get(stepId) || 1;
  }

  _incrementAttempt(stepId) {
    const next = this._getAttempt(stepId) + 1;
    this._attempts.set(stepId, next);
  }

  toJSON() {
    return {
      id: this.id, pipelineId: this.pipelineId, pipelineVersion: this.pipelineVersion,
      tenantId: this.tenantId, input: this.input, status: this.status,
      context: this.context, currentStepId: this.currentStepId,
      createdAt: this.createdAt, updatedAt: this.updatedAt,
      startedAt: this.startedAt, finishedAt: this.finishedAt,
      createdBy: this.createdBy, idempotencyKey: this.idempotencyKey,
      error: this.error, webhookEvents: this.webhookEvents,
      stepResults: Object.fromEntries(this.stepResults),
      stepStatuses: Object.fromEntries(this._stepStatus),
    };
  }
}

module.exports = { PipelineEngine, PipelineExecution };
