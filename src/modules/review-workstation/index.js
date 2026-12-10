/**
 * @fileoverview Review Workstation module — unified exports.
 * Provides models, corrections (versioned), workflow (assignments/approvals),
 * routing (confidence-based auto-accept/verify/review), audit trail,
 * and viewer utilities (highlighting, side-by-side, comparison).
 * @module modules/review-workstation
 */
const models = require("./models");
const corrections = require("./corrections");
const workflow = require("./workflow");
const routing = require("./routing");
const audit = require("./audit");
const viewer = require("./viewer");
const workstation = require("./workstation");

module.exports = {
  // Models
  ROLES: models.ROLES,
  REVIEW_STATES: models.REVIEW_STATES,
  ThresholdConfig: models.ThresholdConfig,
  DEFAULT_THRESHOLDS: models.DEFAULT_THRESHOLDS,
  Correction: models.Correction,
  ReviewTask: models.ReviewTask,
  ReviewRecord: models.ReviewRecord,
  ReviewAssignment: models.ReviewAssignment,

  // Corrections
  CorrectionStore: corrections.CorrectionStore,
  store: corrections.store,

  // Workflow
  WorkflowEngine: workflow.WorkflowEngine,
  workflow: workflow.workflow,

  // Routing
  setThresholdConfig: routing.setThresholdConfig,
  getThresholdConfig: routing.getThresholdConfig,
  routeByConfidence: routing.routeByConfidence,
  routeDocument: routing.routeDocument,
  isAutoAcceptable: routing.isAutoAcceptable,
  requiresReview: routing.requiresReview,
  setTypeThreshold: routing.setTypeThreshold,
  setLanguageThreshold: routing.setLanguageThreshold,

  // Audit
  AuditTrail: audit.AuditTrail,
  audit: audit.audit,

  // Viewer
  buildPageView: viewer.buildPageView,
  buildSideBySide: viewer.buildSideBySide,
  buildTextViewer: viewer.buildTextViewer,
  compareTexts: viewer.compareTexts,
  getHighlightedItems: viewer.getHighlightedItems,

  // Workstation
  ReviewWorkstation: workstation.ReviewWorkstation,
  workstation: workstation.workstation,
};
