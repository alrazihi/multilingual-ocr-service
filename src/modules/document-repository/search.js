/**
 * @fileoverview Search engine for the document repository.
 * Full-text search over title, extractedText (OCR-indexed), metadata.
 * Metadata-based search by exact key/value matches.
 * @module modules/document-repository/search
 */
const { DocumentRecord } = require("./types");

/**
 * Full-text search: score documents by term matches.
 * @param {Array<DocumentRecord>} docs
 * @param {string} query - free text query
 * @param {Object} options - { fields: ["title", "extractedText", "metadata"] }
 * @returns {SearchResult[]}
 */
function fullTextSearch(docs, query, options = {}) {
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (terms.length === 0) return [];
  const results = [];

  for (const doc of docs) {
    let score = 0;
    const highlights = {};
    for (const term of terms) {
      // title match
      if ((doc.title || "").toLowerCase().includes(term)) {
        score += 2;
        (highlights.title = highlights.title || []).push(term);
      }
      // extracted text (OCR-indexed)
      if ((doc.extractedText || "").toLowerCase().includes(term)) {
        score += 3;
        (highlights.extractedText = highlights.extractedText || []).push(term);
      }
      // metadata search
      for (const [k, v] of Object.entries(doc.metadata || {})) {
        if (v !== null && String(v).toLowerCase().includes(term)) {
          score += 1;
          (highlights.metadata = highlights.metadata || []).push(`${k}=${v}`);
        }
      }
    }
    if (score > 0) {
      results.push({
        document: doc,
        score,
        highlights,
        matchType: "full_text",
      });
    }
  }
  return results.sort((a, b) => b.score - a.score);
}

/**
 * Metadata-based search: match exact key/value pairs.
 * @param {Array<DocumentRecord>} docs
 * @param {Object} filters - { "key": "value" }
 * @returns {Array<DocumentRecord>}
 */
function metadataSearch(docs, filters) {
  return docs.filter((doc) => {
    return Object.entries(filters).every(([k, v]) => {
      return doc.metadata && doc.metadata[k] === v;
    });
  });
}

/**
 * Search across the repository with query options.
 * @param {Array<DocumentRecord>} docs
 * @param {Object} options - { query?, filters? }
 * @returns {SearchResult[]}
 */
function search(docs, options = {}) {
  const results = [];
  if (options.query) {
    results.push(...fullTextSearch(docs, options.query));
  }
  if (options.filters) {
    const matched = metadataSearch(docs, options.filters);
    for (const doc of matched) {
      results.push({
        document: doc,
        score: 1,
        highlights: {},
        matchType: "metadata",
      });
    }
  }
  return results;
}

module.exports = { fullTextSearch, metadataSearch, search };
