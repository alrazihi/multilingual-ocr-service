/**
 * @fileoverview Automatic routing based on confidence.
 * High-confidence -> auto-accept, Medium -> human verify, Low -> priority review.
 * @module modules/review-workstation/routing
 */
const { ThresholdConfig, DEFAULT_THRESHOLDS } = require("./models");

let config = DEFAULT_THRESHOLDS;

/**
 * Set the global threshold configuration.
 * @param {Object|ThresholdConfig} newConfig
 */
function setThresholdConfig(newConfig) {
  if (newConfig instanceof ThresholdConfig) {
    config = newConfig;
  } else if (newConfig && typeof newConfig === "object") {
    config = new ThresholdConfig(newConfig);
  }
}

/**
 * Get current threshold configuration.
 * @returns {ThresholdConfig}
 */
function getThresholdConfig() {
  return config;
}

/**
 * Route a document based on confidence, document type, and language.
 * @param {number} confidence - [0,1]
 * @param {string} documentType
 * @param {string} language
 * @returns {{route: string, priority: string, thresholds: Object}}
 */
function routeByConfidence(confidence, documentType, language) {
  const thresholds = config.getThresholds(documentType, language);
  let route;
  let priority;

  if (confidence >= thresholds.high) {
    route = "accept";
    priority = "low";
  } else if (confidence >= thresholds.medium) {
    route = "verify";
    priority = "medium";
  } else {
    route = "review";
    priority = "high";
  }

  return { route, priority, thresholds };
}

/**
 * Auto-route a result document (from document intelligence).
 * @param {Object} result - DocumentIntelligenceResult
 * @returns {{route: string, priority: string, confidence: number, documentType: string, language: string}}
 */
function routeDocument(result) {
  const confidence = result.classification ? result.classification.confidence : 0;
  const documentType = result.classification ? result.classification.documentType : "unknown";
  const language = result.classification ? result.classification.language : null;
  const routing = routeByConfidence(confidence, documentType, language);
  return {
    ...routing,
    confidence,
    documentType,
    language,
  };
}

/**
 * Check if a document qualifies for auto-acceptance.
 * @param {number} confidence
 * @returns {boolean}
 */
function isAutoAcceptable(confidence, documentType, language) {
  return confidence >= config.getThresholds(documentType, language).high;
}

/**
 * Check if human verification is required.
 * @param {number} confidence
 * @returns {boolean}
 */
function requiresReview(confidence, documentType, language) {
  return confidence < config.getThresholds(documentType, language).high;
}

/**
 * Set thresholds for a specific document type.
 * @param {string} type
 * @param {Object} thresholds - { high, medium }
 */
function setTypeThreshold(type, thresholds) {
  config.byType[type] = thresholds;
}

/**
 * Set thresholds for a specific language.
 * @param {string} lang
 * @param {Object} thresholds
 */
function setLanguageThreshold(lang, thresholds) {
  config.byLanguage[lang] = thresholds;
}

module.exports = {
  setThresholdConfig,
  getThresholdConfig,
  routeByConfidence,
  routeDocument,
  isAutoAcceptable,
  requiresReview,
  setTypeThreshold,
  setLanguageThreshold,
  ThresholdConfig,
};
