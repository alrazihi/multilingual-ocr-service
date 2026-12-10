/**
 * @fileoverview Review Workstation data models and contracts.
 * Every correction keeps linkage to the original document and OCR version.
 * @module modules/review-workstation/models
 */

/**
 * Review role constants.
 */
const ROLES = {
  READER: "reader",
  REVIEWER: "reviewer",
  APPROVER: "approver",
};

/**
 * Review states.
 */
const REVIEW_STATES = {
  PENDING: "pending",
  IN_PROGRESS: "in_progress",
  APPROVED: "approved",
  REJECTED: "rejected",
  COMPLETED: "completed",
};

/**
 * Threshold configuration for automatic routing by document type and language.
 */
class ThresholdConfig {
  constructor(data = {}) {
    // Defaults
    this.high = data.high || 0.9;
    this.medium = data.medium || 0.5;
    this.byType = data.byType || {}; // { "invoice": { high: 0.9, medium: 0.5 }, ... }
    this.byLanguage = data.byLanguage || {}; // { "eng": { high: 0.9, medium: 0.5 } }
  }

  getThresholds(documentType, language) {
    let cfg = this.byType[documentType];
    if (!cfg) {
      if (this.byLanguage && this.byLanguage[language]) {
        cfg = this.byLanguage[language];
      } else {
        cfg = { high: this.high, medium: this.medium };
      }
    }
    return { high: cfg.high || this.high, medium: cfg.medium || this.medium };
  }

  route(confidence) {
    if (confidence >= this.high) return "accept";
    if (confidence >= this.medium) return "verify";
    return "review";
  }

  routeFor(confidence, documentType, language) {
    const { high, medium } = this.getThresholds(documentType, language);
    if (confidence >= high) return "accept";
    if (confidence >= medium) return "verify";
    return "review";
  }
}

/**
 * QualityThresholdConfig — default thresholds.
 */
const DEFAULT_THRESHOLDS = new ThresholdConfig();

/**
 * Correction record — versioned, linked to original document and OCR version.
 */
class Correction {
  constructor(data = {}) {
    this.id = data.id || `corr_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    this.documentId = data.documentId || null;
    this.originalOcrVersion = data.originalOcrVersion || null; // link to original OCR version
    this.type = data.type || "text"; // text | table | form | classification
    this.targetId = data.targetId || null;
    this.fieldName = data.fieldName || null;
    this.originalValue = data.originalValue !== undefined ? data.originalValue : data.originalValue;
    this.correctedValue = data.correctedValue !== null ? data.correctedValue : null;
    this.reason = data.reason || "";
    this.correctedBy = data.correctedBy || null;
    this.createdAt = data.createdAt || new Date().toISOString();
    this.status = data.status || "active";
    this.version = data.version || 1;
    this.resolved = data.resolved || false;
    this.appliedTo = data.appliedTo || null;
    this.change = data.change || null;
  }
}

/**
 * ReviewTask
 */
class ReviewTask {
  constructor(data = {}) {
    this.id = data.id || `task_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    this.documentId = data.documentId || null;
    this.reviewer = data.reviewer || null; // user id
    this.assignedTo = data.assignedTo || data.reviewer || null;
    this.state = data.state || REVIEW_STATES.PENDING;
    this.createdAt = data.createdAt || new Date().toISOString();
    this.completedAt = data.completedAt || null;
    this.approvals = []; // user ids
    this.rejections = [];
    this.reviewNotes = [];
  }
}

/**
 * ReviewRecord — audit of the review lifecycle.
 */
class ReviewRecord {
  constructor(data = {}) {
    this.taskId = data.taskId || null;
    this.documentId = data.documentId || null;
    this.reviewer = data.reviewer || null;
    this.action = data.action || null; // assigned | started | completed | approved | rejected | note
    this.timestamp = data.timestamp || new Date().toISOString();
    this.details = data.details || {};
    this.correctionId = data.correctionId || null;
  }
}

/**
 * ReviewAssignment — who was assigned and to what.
 */
class ReviewAssignment {
  constructor(data = {}) {
    this.taskId = data.taskId || null;
    this.documentId = data.documentId || null;
    this.assignee = data.assignee || null;
    this.assignedAt = data.assignedAt || new Date().toISOString();
    this.assignmentType = data.assignmentType || "initial";
  }
}

module.exports = {
  ROLES,
  REVIEW_STATES,
  ThresholdConfig,
  DEFAULT_THRESHOLDS,
  Correction,
  ReviewTask,
  ReviewRecord,
  ReviewAssignment,
};
