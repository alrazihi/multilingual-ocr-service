/**
 * @fileoverview Pipeline definitions, step types, and validation.
 * A pipeline is a declarative, versioned DAG of processing steps driven entirely
 * by configuration (no code changes needed to add/modify workflows at runtime).
 * @module modules/automation/pipeline-def
 */

const STEP_TYPES = Object.freeze({
  INGEST: "ingest",
  CLASSIFY: "classify",
  OCR: "ocr",
  EXTRACT: "extract",
  CONDITION: "condition",
  HUMAN_REVIEW: "human_review",
  APPROVAL: "approval",
  EXCEPTION: "exception",
  FILE: "file",
  NOTIFY: "notify",
  EXTERNAL: "external",
});

const STEP_STATUS = Object.freeze({
  PENDING: "pending",
  RUNNING: "running",
  SUCCEEDED: "succeeded",
  SKIPPED: "skipped",
  FAILED: "failed",
  AWAITING_HUMAN: "awaiting_human",
  AWAITING_APPROVAL: "awaiting_approval",
  EXCEPTION: "exception",
  RETRYING: "retrying",
});

const PIPELINE_STATUS = Object.freeze({
  DRAFT: "draft",
  ACTIVE: "active",
  DISABLED: "disabled",
  ARCHIVED: "archived",
});

const EXECUTION_STATUS = Object.freeze({
  QUEUED: "queued",
  RUNNING: "running",
  AWAITING_HUMAN: "awaiting_human",
  AWAITING_APPROVAL: "awaiting_approval",
  SUCCEEDED: "succeeded",
  FAILED: "failed",
  FAILED_EXCEPTION: "failed_exception",
  CANCELLED: "cancelled",
});

const TRIGGER_TYPES = Object.freeze({
  MANUAL: "manual",
  API: "api",
  WATCH_FOLDER: "watch_folder",
  EMAIL: "email",
  WEBHOOK_IN: "webhook_in",
  SCHEDULE: "schedule",
  MESSAGE_QUEUE: "message_queue",
  BATCH_IMPORT: "batch_import",
});

const CONDITION_OPERATORS = Object.freeze([
  "eq", "neq", "gt", "gte", "lt", "lte", "contains", "not_contains",
  "in", "not_in", "exists", "not_exists", "matches", "is_true", "is_false",
]);

class PipelineDefinition {
  constructor(data = {}) {
    if (!data.name) throw new TypeError("PipelineDefinition requires a name");
    this.id = data.id || `pipeline_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    this.name = data.name;
    this.description = data.description || null;
    this.tenantId = data.tenantId || "default";
    this.version = data.version || 1;
    this.status = data.status || PIPELINE_STATUS.DRAFT;
    this.steps = Array.isArray(data.steps) ? data.steps.map((s) => normalizeStep(s)) : [];
    this.triggers = Array.isArray(data.triggers) ? data.triggers.map((t) => normalizeTrigger(t)) : [];
    this.routing = data.routing || null;
    this.tags = Array.isArray(data.tags) ? data.tags : [];
    this.createdAt = data.createdAt || new Date().toISOString();
    this.updatedAt = data.updatedAt || this.createdAt;
    this.createdBy = data.createdBy || null;
    this._validate();
  }

  _validate() {
    if (!this.steps || this.steps.length === 0) throw new TypeError(`Pipeline ${this.name} requires at least one step`);
    const ids = new Set();
    for (const step of this.steps) {
      if (ids.has(step.id)) throw new TypeError(`Duplicate step id: ${step.id}`);
      ids.add(step.id);
      if (!Object.values(STEP_TYPES).includes(step.type)) throw new TypeError(`Unknown step type: ${step.type} (step ${step.id})`);
      if (!step.next && step.next !== null) {
        // Last step has next = null by default; validate forward refs
      }
      if (step.next && !this.steps.some((s) => s.id === step.next)) {
        throw new TypeError(`Step ${step.id} references unknown next step: ${step.next}`);
      }
      if (step.onSuccess && !this.steps.some((s) => s.id === step.onSuccess)) {
        throw new TypeError(`Step ${step.id} references unknown onSuccess step: ${step.onSuccess}`);
      }
      if (step.onFailure && !this.steps.some((s) => s.id === step.onFailure)) {
        throw new TypeError(`Step ${step.id} references unknown onFailure step: ${step.onFailure}`);
      }
    }
    // Entry point must exist
    if (!this.steps.some((s) => s.id === this.entryStepId)) {
      throw new TypeError(`Pipeline entry step not found: ${this.entryStepId}`);
    }
  }

  get entryStepId() {
    return (this.steps.find((s) => s.entry) || this.steps[0]).id;
  }

  getStep(id) {
    return this.steps.find((s) => s.id === id) || null;
  }

  toJSON() {
    return {
      id: this.id, name: this.name, description: this.description,
      tenantId: this.tenantId, version: this.version, status: this.status,
      steps: this.steps, triggers: this.triggers, routing: this.routing,
      tags: this.tags, createdAt: this.createdAt, updatedAt: this.updatedAt, createdBy: this.createdBy,
    };
  }
}

function normalizeStep(step) {
  if (!step.id) throw new TypeError("Step requires an id");
  if (!step.type) throw new TypeError(`Step ${step.id} requires a type`);
  return {
    id: step.id,
    type: step.type,
    name: step.name || step.id,
    entry: step.entry === true,
    config: step.config || {},
    next: step.next !== undefined ? step.next : null,
    onSuccess: step.onSuccess || null,
    onFailure: step.onFailure || null,
    retry: step.retry ? {
      maxAttempts: step.retry.maxAttempts || 3,
      baseDelayMs: step.retry.baseDelayMs || 1000,
      maxDelayMs: step.retry.maxDelayMs || 60000,
    } : null,
    timeoutMs: step.timeoutMs || null,
    enabled: step.enabled !== false,
    condition: step.condition || null,
  };
}

function normalizeTrigger(trigger) {
  return {
    id: trigger.id || `trigger_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    type: trigger.type,
    enabled: trigger.enabled !== false,
    config: trigger.config || {},
  };
}

function validatePipelineDefinition(def) {
  const errors = [];
  if (!def) return { valid: false, errors: ["Pipeline definition is required"] };
  if (!def.name) errors.push("Pipeline name is required");
  if (!def.steps || def.steps.length === 0) errors.push("Pipeline requires at least one step");
  for (const step of def.steps || []) {
    if (!STEP_TYPES[step.type]) errors.push(`Step ${step.id}: unknown type ${step.type}`);
    if (step.type === STEP_TYPES.CONDITION) {
      if (!step.config || !step.config.expression) errors.push(`Condition step ${step.id} requires config.expression`);
      if (!step.config.trueStep) errors.push(`Condition step ${step.id} requires config.trueStep`);
      if (!step.config.falseStep) errors.push(`Condition step ${step.id} requires config.falseStep`);
    }
    if (step.type === STEP_TYPES.FILE) {
      if (!step.config || !step.config.tenantId) errors.push(`File step ${step.id} requires config.tenantId`);
    }
  }
  return { valid: errors.length === 0, errors };
}

module.exports = {
  STEP_TYPES, STEP_STATUS, PIPELINE_STATUS, EXECUTION_STATUS,
  TRIGGER_TYPES, CONDITION_OPERATORS,
  PipelineDefinition, normalizeStep, normalizeTrigger, validatePipelineDefinition,
};
