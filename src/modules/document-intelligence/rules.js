/**
 * @fileoverview Configurable rules engine for document classification.
 * Rules are keyword/regex based and configurable per document type.
 * @module modules/document-intelligence/rules
 */

/**
 * Built-in rule definitions for known document types.
 * Each rule: { pattern (RegExp), type: "keyword"|"regex"|"heuristic"|"layout", weight }
 */
const DOCUMENT_RULES = [
  // Invoice
  { id: "invoice", type: "keyword", pattern: /\b(invoice|facture|فاتورة)\b/, confidence: 0.9, weight: 1.0 },
  { id: "invoice_total", type: "heuristic", pattern: null, confidence: 0.5, weight: 0.6, description: "contains total amount keywords" },
  // Contract
  { id: "contract", type: "keyword", pattern: /\b(contract|contrat|عقد)\b/, confidence: 0.9, weight: 1.0 },
  // Identity
  { id: "identity", type: "keyword", pattern: /\b(passport|national identity|id card|card number|رقم الهوية)\b/, confidence: 0.9, weight: 1.0 },
  // Bank statement
  { id: "bank_statement", type: "keyword", pattern: /\b(bank statement|statement of account|تقرير حساب)\b/, confidence: 0.9, weight: 1.0 },
  // Correspondence
  { id: "correspondence", type: "keyword", pattern: /\b(letter|email|memo|note|رسالة|خطاب)\b/, confidence: 0.8, weight: 1.0 },
  // Administrative
  { id: "administrative", type: "keyword", pattern: /\b(form|administrative form|استمارة)\b/, confidence: 0.85, weight: 1.0 },
  // Receipt
  { id: "receipt", type: "keyword", pattern: /\b(receipt|reçu)\b/, confidence: 0.9, weight: 1.0 },
  // Report
  { id: "report", type: "keyword", pattern: /\b(report|rapport|تقرير)\b/, confidence: 0.85, weight: 1.0 },
  // Form (generic)
  { id: "form", type: "keyword", pattern: /\b(form|استمارة)\b/, confidence: 0.85, weight: 0.5 },
];

/**
 * Heuristic layout rules (applied on OCR structure).
 */
const LAYOUT_RULES = [
  { id: "table_like", description: "multiple lines with same number of columns", test: (structure) => structure.lines.map((l) => l.wordCount).filter((c) => c >= 2).length >= 2 },
  { id: "key_value_pairs", description: "key-value pattern (label: value)", test: (structure) => structure.lines.some((l) => /[^:]+:\s/.test(l.text)) },
  { id: "checkboxes", description: "checkbox symbols", test: (structure) => structure.lines.some((l) => /[xX✓☑]/i.test(l.text)) },
  { id: "dates", description: "date patterns", test: (structure) => structure.lines.some((l) => /\d{1,2}[\/\-.]\d{1,2}/.test(l.text)) },
];

/**
 * RuleSet manager. Rules can be added/removed at runtime.
 */
class RulesEngine {
  constructor() {
    this.keywordRules = [...DOCUMENT_RULES.filter((r) => r.type === "keyword")];
    this.layoutRules = [...LAYOUT_RULES];
    this.customRules = [];
    this.weights = {};
  }

  addRule(rule) {
    this.keywordRules.push(rule);
    return this;
  }

  removeRule(id) {
    this.keywordRules = this.keywordRules.filter((r) => r.id !== id);
    return this;
  }

  addLayoutRule(rule) {
    this.layoutRules.push(rule);
    return this;
  }

  /**
   * Classify a document from text lines structure.
   * @param {Array<{text: string, wordCount: number, words: Array}>} lines
   * @param {Object} metadata - { language, hasArabic, hasFrench, ... }
   * @returns {DocumentClassificationResult}
   */
  classify(lines, metadata = {}) {
    const text = lines.map((l) => l.text || "").join("\n").toLowerCase();
    const features = {};

    // Keyword rules
    let best = null;
    let bestScore = 0;
    for (const rule of this.keywordRules) {
      if (rule.pattern && rule.pattern.test(text)) {
        const score = rule.confidence * rule.weight;
        if (score > bestScore) { bestScore = score; best = rule; }
      }
    }
    if (best) {
      features[best.id] = true;
      if (best.id === "form") best.id = "administrative"; // disambiguate form vs admin
    }

    // Layout rules
    for (const rule of this.layoutRules) {
      try {
        if (rule.test && rule.test({ lines })) {
          features[rule.id] = true;
        }
      } catch (e) { /* ignore */ }
    }

    // Determine document type
    let documentType = "unknown";
    let confidence = 0;
    if (best) {
      documentType = best.id;
      confidence = best.confidence;
    } else if (features["key_value_pairs"]) {
      // fall back: check known key-value hints
      documentType = "administrative";
      confidence = 0.4;
    }

    // Compute confidence from keyword hits
    if (best) {
      // count how many keyword rules matched
      let hits = this.keywordRules.filter((r) => r.pattern && r.pattern.test(text)).length;
      confidence = Math.min(1, hits / this.keywordRules.length * 0.9 + best.confidence * 0.1);
    }

    return {
      documentType,
      confidence: Math.round(confidence * 100) / 100,
      features,
      extractionMethod: "rule",
      language: metadata.language || null,
    };
  }

  /**
   * Get all custom rules.
   */
  getCustomRules() {
    return this.customRules;
  }
}

module.exports = { RulesEngine, DOCUMENT_RULES, LAYOUT_RULES };
