/**
 * @fileoverview Correction Management System.
 * Versioned corrections with full traceability — never overwrites original OCR.
 * @module modules/review-workstation/corrections
 */
const { Correction } = require("./models");

class CorrectionStore {
  constructor() {
    this.corrections = new Map(); // docId -> Map<correctionId, Correction>
    this.versionMap = new Map(); // docId -> Map<targetId, [Correction]> sorted by version
    this.byType = new Map(); // docId -> type -> [Correction]
  }

  _getDocMap(docId) {
    if (!this.corrections.has(docId)) {
      this.corrections.set(docId, new Map());
      this.versionMap.set(docId, new Map());
      this.byType.set(docId, new Map());
    }
    return this.corrections.get(docId);
  }

  /**
   * Create a new correction for a document.
   * @param {Object} data - { documentId, originalOcrVersion, type, targetId, fieldName, originalValue, correctedValue, reason, correctedBy }
   * @returns {Correction}
   */
  create(data) {
    const docMap = this._getDocMap(data.documentId);
    const corr = new Correction(data);

    // Set version based on existing corrections for this target
    const targetCorrs = this.versionMap.get(data.documentId).get(data.targetId) || [];
    corr.version = targetCorrs.length + 1;

    docMap.set(corr.id, corr);

    // Update version map
    const targetArr = this.versionMap.get(data.documentId).get(data.targetId) || [];
    targetArr.push(corr);
    this.versionMap.get(data.documentId).set(data.targetId, targetArr);

    // Update type index
    const typeArr = this.byType.get(data.documentId).get(data.type) || [];
    typeArr.push(corr);
    this.byType.get(data.documentId).set(data.type, typeArr);

    return corr;
  }

  /**
   * Get a correction by ID.
   * @param {string} docId
   * @param {string} corrId
   * @returns {Correction|null}
   */
  get(docId, corrId) {
    const docMap = this.corrections.get(docId);
    return docMap ? docMap.get(corrId) || null : null;
  }

  /**
   * Get all corrections for a document.
   * @param {string} docId
   * @returns {Correction[]}
   */
  getAll(docId) {
    const docMap = this.corrections.get(docId);
    return docMap ? Array.from(docMap.values()) : [];
  }

  /**
   * Get corrections for a specific target (field, cell, etc.).
   * @param {string} docId
   * @param {string} targetId
   * @returns {Correction[]} sorted by version
   */
  getByTarget(docId, targetId) {
    return this.versionMap.get(docId)?.get(targetId) || [];
  }

  /**
   * Get the latest correction for a target.
   * @param {string} docId
   * @param {string} targetId
   * @returns {Correction|null}
   */
  getLatest(docId, targetId) {
    const arr = this.getByTarget(docId, targetId);
    return arr.length > 0 ? arr[arr.length - 1] : null;
  }

  /**
   * Get corrections by type.
   * @param {string} docId
   * @param {string} type - text | table | form | classification
   * @returns {Correction[]}
   */
  getByType(docId, type) {
    return this.byType.get(docId)?.get(type) || [];
  }

  /**
   * Update a correction (creates new version).
   * @param {string} docId
   * @param {string} corrId
   * @param {Object} updates
   * @returns {Correction}
   */
  update(docId, corrId, updates) {
    const existing = this.get(docId, corrId);
    if (!existing) throw new Error("Correction not found");

    const newCorr = this.create({
      ...updates,
      documentId: docId,
      originalOcrVersion: existing.originalOcrVersion,
      type: existing.type,
      targetId: existing.targetId,
      fieldName: existing.fieldName,
      originalValue: existing.originalValue,
      correctedBy: updates.correctedBy || existing.correctedBy,
    });
    newCorr.version = existing.version + 1;

    // Mark old as superseded
    existing.status = "superseded";
    existing.resolved = true;

    return newCorr;
  }

  /**
   * Apply a correction (mark as applied).
   * @param {string} docId
   * @param {string} corrId
   * @param {string} appliedTo - e.g., "export_v2"
   * @returns {Correction}
   */
  apply(docId, corrId, appliedTo) {
    const corr = this.get(docId, corrId);
    if (!corr) throw new Error("Correction not found");
    corr.status = "applied";
    corr.appliedTo = appliedTo;
    corr.resolved = true;
    return corr;
  }

  /**
   * Reject a correction.
   * @param {string} docId
   * @param {string} corrId
   * @param {string} reason
   * @returns {Correction}
   */
  reject(docId, corrId, reason) {
    const corr = this.get(docId, corrId);
    if (!corr) throw new Error("Correction not found");
    corr.status = "rejected";
    corr.reason = reason;
    corr.resolved = true;
    return corr;
  }

  /**
   * Get audit trail for a document.
   * @param {string} docId
   * @returns {Object}
   */
  getAuditTrail(docId) {
    const corrections = this.getAll(docId);
    return corrections.map((c) => ({
      id: c.id,
      type: c.type,
      targetId: c.targetId,
      fieldName: c.fieldName,
      originalValue: c.originalValue,
      correctedValue: c.correctedValue,
      version: c.version,
      status: c.status,
      correctedBy: c.correctedBy,
      createdAt: c.createdAt,
      resolved: c.resolved,
      appliedTo: c.appliedTo,
    }));
  }
}

const store = new CorrectionStore();

module.exports = { CorrectionStore, store };
