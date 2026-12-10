/**
 * @fileoverview Configurable document templates and schema-based extraction.
 * Supports rules-based extraction without requiring AI.
 * @module modules/document-intelligence/templates
 */

const fs = require("fs");
const path = require("path");

/**
 * Template schema definition.
 * @typedef {Object} TemplateSchema
 * @property {string} name - Template name
 * @property {string} documentType - Target document type
 * @property {Object} fields - Field definitions
 * @property {Object} tables - Table definitions
 * @property {Object} rules - Custom extraction rules
 */

/**
 * Template manager. Loads and applies configured schemas.
 */
class TemplateManager {
  constructor(templatesDir) {
    this.templatesDir = templatesDir || path.resolve(__dirname, "../../config/templates");
    this.templates = new Map();
    this.loadTemplates();
  }

  loadTemplates() {
    try {
      if (!fs.existsSync(this.templatesDir)) {
        fs.mkdirSync(this.templatesDir, { recursive: true });
        return;
      }
      const files = fs.readdirSync(this.templatesDir).filter((f) => f.endsWith(".json"));
      for (const f of files) {
        try {
          const data = JSON.parse(fs.readFileSync(path.join(this.templatesDir, f), "utf8"));
          this.templates.set(data.name, data);
        } catch (e) { /* ignore malformed */ }
      }
    } catch (e) { /* ignore */ }
  }

  /**
   * Get a template by name.
   * @param {string} name
   * @returns {Object|null}
   */
  getTemplate(name) {
    return this.templates.get(name) || null;
  }

  /**
   * List all template names.
   * @returns {Array<string>}
   */
  listTemplates() {
    return Array.from(this.templates.keys());
  }

  /**
   * Apply a template to OCR results.
   * @param {string} templateName
   * @param {Array<{text, bbox}>} lines
   * @param {string} documentType
   * @returns {ExtractedField[]}
   */
  applyTemplate(templateName, lines, documentType) {
    const template = this.getTemplate(templateName);
    if (!template) return [];

    const fields = [];
    const fieldsDef = template.fields || {};
    const tablesDef = template.tables || {};
    const text = lines.map((l) => l.text || "").join("\n");
    const lower = text.toLowerCase();

    // Extract defined fields
    for (const [fieldName, def] of Object.entries(fieldsDef)) {
      const { type, pattern, required } = def;
      let value = null;
      let foundMethod = "rule";

      if (pattern) {
        const m = text.match(pattern);
        if (m) value = m[type === "capture" ? 1 : 0];
      } else {
        // Default field-specific patterns
        const patterns = {
          invoice_number: /invoice\s*[:#]*\s*([A-Z0-9\-]+)/i,
          invoice_date: /\b(?:invoice date|date)[:\s]+(\d{1,2}[\/\-]\d{1,2}[\/\-]\d{2,4})/i,
          total: /\b(total|grand total)[:\s]*([\d,.]+)/i,
          contract_number: /\b(contract number|number)[:\s]+(\S+)/i,
          account_number: /\b(account number|account)[:\s]+(\S+)/i,
        };
        const patt = patterns[fieldName];
        if (patt) {
          const m = text.match(patt);
          if (m) value = m[m.length - 1];
        }
      }

      if (value !== null && value !== undefined) {
        fields.push({
          name: fieldName,
          value: String(value).trim(),
          extractionMethod: "template",
          validationStatus: required && !fields.some((f) => f.name === fieldName) ? "valid" : "unvalidated",
        });
      }
    }

    // Table extraction from template
    if (tablesDef) {
      // ... table extraction from template rows
    }

    return fields;
  }
}

module.exports = { TemplateManager };
