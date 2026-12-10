/**
 * @fileoverview Review Workstation orchestration.
 * Ties together corrections, workflow, routing, audit, and viewer.
 * @module modules/review-workstation/workstation
 */
const { CorrectionStore, store } = require("./corrections");
const { workflow } = require("./workflow");
const { audit } = require("./audit");
const { routeDocument, routeByConfidence } = require("./routing");
const { buildSideBySide, compareTexts, buildTextViewer } = require("./viewer");
const { Correction } = require("./models");

/**
 * ReviewWorkstation — single entry point for review actions.
 */
class ReviewWorkstation {
  constructor(opts = {}) {
    this.correctionStore = opts.correctionStore || store;
    this.workflow = opts.workflow || workflow;
    this.audit = opts.audit || audit;
  }

  /**
   * Review a document intelligence result.
   * Creates a review task if routing says so, logs audit.
   * @param {Object} result - DocumentIntelligenceResult
   * @param {Object} context - { userId, documentId, originalOcrVersion }
   * @returns {Object}
   */
  reviewDocument(result, context = {}) {
    const routing = routeDocument(result);
    const { documentId, originalOcrVersion } = context;

    let taskId = null;
    if (routing.route === "accept") {
      // Auto-accept — log but no human task
      this.audit.log({
        documentId: result.documentId,
        userId: context.userId,
        action: "auto_accept",
        details: { confidence: routing.confidence, documentType: routing.documentType, route: routing.route },
      });
    } else {
      const task = this.workflow.createTask({
        documentId: result.documentId || context.documentId,
        reviewer: context.userId,
        assignedTo: context.userId,
      });
      taskId = task.id;
      this.workflow.assign(taskId, context.userId, "initial");
      this.workflow.start(taskId, context.userId);
      this.audit.log({
        documentId: result.documentId || context.documentId,
        taskId,
        userId: context.userId,
        action: "review_started",
        details: { confidence: routing.confidence, route: routing.route, priority: routing.priority },
      });
    }

    return {
      documentId: result.documentId || context.documentId,
      taskId,
      route: routing.route,
      priority: routing.priority,
      confidence: routing.confidence,
      thresholds: routing.thresholds,
      autoAccepted: routing.route === "accept",
    };
  }

  /**
   * Correct an extracted field (text, table, form, or classification).
   * Creates a versioned correction linked to original document and OCR version.
   * Never overwrites original OCR.
   * @param {Object} data - { documentId, type, targetId, fieldName, originalValue, correctedValue, reason, userId }
   * @returns {Correction}
   */
  correctField(data) {
    const correction = this.correctionStore.create({
      documentId: data.documentId,
      originalOcrVersion: data.originalOcrVersion || null,
      type: data.type,
      targetId: data.targetId,
      fieldName: data.fieldName,
      originalValue: data.originalValue,
      correctedValue: data.correctedValue,
      reason: data.reason || "",
      correctedBy: data.userId,
    });

    this.audit.log({
      documentId: data.documentId,
      userId: data.userId,
      action: "correction_created",
      details: {
        type: data.type,
        targetId: data.targetId,
        fieldName: data.fieldName,
        originalValue: data.originalValue,
        correctedValue: data.correctedValue,
        version: correction.version,
      },
      correctionId: correction.id,
    });
    return correction;
  }

  /**
   * Approve a task.
   * @param {string} taskId
   * @param {string} userId
   * @param {Object} options - { documentId }
   * @returns {Object}
   */
  approveTask(taskId, userId, options = {}) {
    this.workflow.approve(taskId, userId);
    this.audit.log({
      documentId: options.documentId || null,
      taskId,
      userId,
      action: "task_approved",
      details: {},
    });
    return { taskId, action: "approved", userId };
  }

  /**
   * Reject a task.
   * @param {string} taskId
   * @param {string} userId
   * @param {string} reason
   * @param {Object} options - { documentId }
   * @returns {Object}
   */
  rejectTask(taskId, userId, reason, options = {}) {
    this.workflow.reject(taskId, userId, reason);
    this.audit.log({
      documentId: options.documentId || null,
      taskId,
      userId,
      action: "task_rejected",
      details: { reason },
    });
    return { taskId, action: "rejected", userId, reason };
  }

  /**
   * Add a review note.
   * @param {string} taskId
   * @param {string} userId
   * @param {string} note
   * @param {Object} options - { documentId }
   * @returns {Object}
   */
  addNote(taskId, userId, note, options = {}) {
    this.workflow.addNote(taskId, userId, note);
    this.audit.log({
      documentId: options.documentId || null,
      taskId,
      userId,
      action: "note_added",
      details: { note },
    });
    return { taskId, action: "note_added", userId, note };
  }

  /**
   * Get full review state for a document: task, corrections, audit trail.
   * @param {string} docId
   * @returns {Object}
   */
  getDocumentReviewState(docId) {
    const tasks = this.workflow.getTasksByDocument(docId);
    const corrections = this.correctionStore.getAll(docId);
    const auditTrail = this.audit.getDocumentTrail(docId);
    const history = this.workflow.getDocumentHistory(docId);

    return {
      documentId: docId,
      tasks,
      corrections,
      correctionsByType: this._groupByType(corrections),
      auditTrail,
      history,
    };
  }

  /**
   * Get the latest corrected value for a target (for before/after).
   * @param {string} docId
   * @param {string} targetId
   * @returns {Object|null} { original, corrected, version }
   */
  getCorrectionForTarget(docId, targetId) {
    const latest = this.correctionStore.getLatest(docId, targetId);
    if (!latest) return null;
    return {
      targetId,
      original: latest.originalValue,
      corrected: latest.correctedValue,
      version: latest.version,
      status: latest.status,
    };
  }

  /**
   * Before/after comparison for a document.
   * @param {string} docId
   * @param {string} originalText
   * @param {string} correctedText
   * @returns {Object}
   */
  compareDocument(docId, originalText, correctedText) {
    return {
      documentId: docId,
      comparison: compareTexts(originalText, correctedText),
    };
  }

  /**
   * Build side-by-side view for document pages.
   * @param {Array} pages - [{pageNumber, lines}]
   * @param {Object} options
   * @returns {Array}
   */
  buildSideBySide(pages, options = {}) {
    return buildSideBySide(pages, options);
  }

  /**
   * Get text viewer for lines.
   * @param {Array} lines
   * @returns {Array}
   */
  buildTextViewer(lines) {
    return buildTextViewer(lines);
  }

  _groupByType(corrections) {
    const grouped = {};
    corrections.forEach((c) => {
      if (!grouped[c.type]) grouped[c.type] = [];
      grouped[c.type].push(c);
    });
    return grouped;
  }
}

const workstation = new ReviewWorkstation();

module.exports = { ReviewWorkstation, workstation };
