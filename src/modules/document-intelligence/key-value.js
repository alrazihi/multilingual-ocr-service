/**
 * @fileoverview Key-value extraction from OCR lines.
 * Extracts "Key: Value" style pairs plus common document-specific fields.
 * @module modules/document-intelligence/key-value
 */

const COMMON_KEYS = {
  invoice: ["invoice_number", "invoice_date", "invoice_total", "date", "total", "due_date", "customer", "vendor"],
  contract: ["contract_number", "effective_date", "parties", "amount", "term", "signature_date"],
  identity: ["full_name", "date_of_birth", "id_number", "issue_date", "expiration_date", "nationality"],
  bank_statement: ["account_number", "iban", "opening_balance", "closing_balance", "period", "currency"],
  correspondence: ["sender", "recipient", "date", "subject"],
  administrative: ["form_number", "respondent", "submission_date"],
};

/**
 * Detect key-value pairs in text.
 * Patterns: "Key: value", "Key = value", "Key — value", "Key - value", "Key (value)"
 * @param {Array<{text: string}>} lines
 * @returns {Array<{key: string, value: string, lineIdx: number}>}
 */
function extractKeyValuePairs(lines) {
  const pairs = [];
  const seen = new Set();
  lines.forEach((line, idx) => {
    if (!line || !line.text) return;
    // "Key: value"
    let m = line.text.match(/^([^:]+):\s*(.+)$/);
    if (!m) m = line.text.match(/([A-Za-z\u0600-\u06FF\u0750-\u077F\u00C0-\u024F][\w\u0600-\u06FF\u0750-\u077F\u00C0-\u024F .\-()\/]+?)\s*[:\-=]\s*(.+)$/);
    if (m) {
      const key = m[1].trim();
      const value = m[2].trim();
      if (key && value && !seen.has(key.toLowerCase())) {
        seen.add(key.toLowerCase());
        pairs.push({ key, value, lineIdx: idx });
      }
    }
  });
  return pairs;
}

/**
 * Common document-specific field extraction based on detected document type
 * and known key-value patterns from line content.
 * @param {string} documentType
 * @param {Array<{text: string}>} lines
 * @returns {Array<{name: string, value: string, lineIdx: number, method: string}>}
 */
function extractDocumentFields(documentType, lines) {
  const fields = [];
  const text = lines.map((l) => l.text || "").join("\n");
  const lower = text.toLowerCase();

  if (documentType === "invoice") {
    if (/invoice[:#\s]*(\S+)/.test(text)) {
      const m = text.match(/(invoice[:#\s]*)(\S+)/i);
      if (m) fields.push({ name: "invoice_number", value: m[2], lineIdx: 0, method: "rule" });
    }
    if (/\btotal[:\s]*\$\s?([\d,]+)/i.test(text) || /\btotal[:\s]*([\d,]+)/i.test(text)) {
      const m = text.match(/(?:total|grand total)[:\s]*([\d,.]+)/i);
      if (m) fields.push({ name: "total", value: m[1].replace(/,/g, ""), lineIdx: 0, method: "rule" });
    }
  }
  if (documentType === "identity") {
    const nameM = text.match(/(?:full name|name)[:\s]*(.+)/i);
    if (nameM) fields.push({ name: "full_name", value: nameM[1].trim(), lineIdx: 0, method: "rule" });
    const idM = text.match(/(?:id number|id_number|identification)[:\s]*(\S+)/i);
    if (idM) fields.push({ name: "id_number", value: idM[1], lineIdx: 0, method: "rule" });
  }
  if (documentType === "bank_statement") {
    const ibm = text.match(/(?:iban)[:\s]*(\S+)/i);
    if (ibm) fields.push({ name: "iban", value: ibm[1], lineIdx: 0, method: "rule" });
  }

  // All common keys found in line patterns
  for (const pair of extractKeyValuePairs(lines)) {
    const name = pair.key.toLowerCase().replace(/[^a-z0-9_]/g, "_");
    if (!fields.some((f) => f.name === name)) {
      fields.push({ name, value: pair.value, lineIdx: pair.lineIdx, method: "rule" });
    }
  }

  return fields;
}

module.exports = { extractKeyValuePairs, extractDocumentFields, COMMON_KEYS };
