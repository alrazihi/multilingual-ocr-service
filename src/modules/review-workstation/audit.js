/**
 * @fileoverview Audit Trail System.
 * Immutable log of all review actions for traceability.
 * @module modules/review-workstation/audit
 */
const fs = require("fs");
const path = require("path");

class AuditTrail {
  constructor(opts = {}) {
    this.entries = new Map(); // docId -> entry[]
    this.globalEntries = []; // all entries
    this.logDir = opts.logDir || path.resolve(process.cwd(), "audit-logs");
  }

  /**
   * Log an entry.
   * @param {Object} entry - { documentId, taskId, userId, action, timestamp, details, correctionId }
   */
  log(entry) {
    const record = {
      id: `audit_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      timestamp: entry.timestamp || new Date().toISOString(),
      documentId: entry.documentId || null,
      taskId: entry.taskId || null,
      userId: entry.userId || null,
      action: entry.action,
      details: entry.details || {},
      correctionId: entry.correctionId || null,
    };

    if (record.documentId) {
      if (!this.entries.has(record.documentId)) this.entries.set(record.documentId, []);
      this.entries.get(record.documentId).push(record);
    }
    this.globalEntries.push(record);
    return record;
  }

  /**
   * Get audit entries for a document.
   * @param {string} docId
   * @returns {Array}
   */
  getForDocument(docId) {
    return this.entries.get(docId) || [];
  }

  /**
   * Get all audit entries (filtered optionally).
   * @param {Object} filter - { documentId, userId, action, fromDate, toDate }
   * @returns {Array}
   */
  getAll(filter = {}) {
    return this.globalEntries.filter((e) => {
      if (filter.documentId && e.documentId !== filter.documentId) return false;
      if (filter.userId && e.userId !== filter.userId) return false;
      if (filter.action && e.action !== filter.action) return false;
      if (filter.fromDate && new Date(e.timestamp) < new Date(filter.fromDate)) return false;
      if (filter.toDate && new Date(e.timestamp) > new Date(filter.toDate)) return false;
      return true;
    });
  }

  /**
   * Get full audit trail for a document (sorted).
   * @param {string} docId
   * @returns {Array}
   */
  getDocumentTrail(docId) {
    return (this.entries.get(docId) || []).slice().sort((a, b) => new Date(a.timestamp) - new Date(b.timestamp));
  }

  /**
   * Export audit trail to JSON string.
   * @param {string} docId
   */
  exportJSON(docId) {
    return JSON.stringify({ documentId: docId, entries: this.getDocumentTrail(docId) }, null, 2);
  }
}

const audit = new AuditTrail();

module.exports = { AuditTrail, audit };
