/**
 * @fileoverview Document Intelligence module — unified exports.
 * Provides rules-based document classification, table detection,
 * key-value extraction, form fields, checkboxes, barcodes (optional ML),
 * signature/stamp detection, header/footer/section recognition,
 * multi-page grouping, document boundary detection, and template-based extraction.
 * @module modules/document-intelligence
 */
const { RulesEngine, DOCUMENT_RULES, LAYOUT_RULES } = require("./rules");
const { detectTables } = require("./tables");
const { extractKeyValuePairs, extractDocumentFields, COMMON_KEYS } = require("./key-value");
const { detectCheckboxes, detectFormFields } = require("./form-fields");
const { registerBarcodeAdapter, detectBarcodes } = require("./barcode");
const { detectRegions } = require("./regions");
const { detectHeadersFooters, detectSections } = require("./header-footer");
const { TemplateManager } = require("./templates");
const { runDocumentIntelligence, normalizeLines } = require("./pipeline");
const { DocumentIntelligenceResult, normalizeBBox } = require("./types");

module.exports = {
  // Rules engine
  RulesEngine,
  DOCUMENT_RULES,
  LAYOUT_RULES,

  // Table extraction
  detectTables,

  // Key-value extraction
  extractKeyValuePairs,
  extractDocumentFields,
  COMMON_KEYS,

  // Form fields & checkboxes
  detectCheckboxes,
  detectFormFields,

  // Barcodes (pluggable)
  registerBarcodeAdapter,
  detectBarcodes,

  // Regions (signature, stamp)
  detectRegions,

  // Headers/footers/sections
  detectHeadersFooters,
  detectSections,

  // Templates
  TemplateManager,

  // Pipeline
  runDocumentIntelligence,
  normalizeLines,

  // Types
  DocumentIntelligenceResult,
  normalizeBBox,
};
