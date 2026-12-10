/**
 * @fileoverview Enterprise Document Repository.
 * Hierarchical repositories, metadata schemas, versioning, retention, legal hold,
 * lifecycle management, access control, tenant isolation, audit history, export/archival.
 * @module modules/document-repository/repository
 */
const {
  DOCUMENT_STATUS,
  LEGAL_HOLD_STATUS,
  RETENTION_ACTION,
  ACCESS_ROLE,
  Tenant,
  Folder,
  DocumentVersion,
  DocumentRecord,
  RetentionPolicy,
  LegalHold,
  AccessControlEntry,
} = require("./types");

const { storageRegistry, StorageBackend } = require("./storage");
const { search, fullTextSearch, metadataSearch } = require("./search");
const { validateMetadata, getDocumentType, registerSchema, getSchema } = require("./metadata");

/**
 * Enterprise Document Repository.
 */
class DocumentRepository {
  constructor(opts = {}) {
    this.storage = opts.storage || storageRegistry.create("local", { root: opts.storageRoot });
    this.tenants = new Map(); // tenantId -> Tenant
    this.documents = new Map(); // docId -> DocumentRecord
    this.folders = new Map(); // folderId -> Folder (or path-based for hierarchy)
    this.policies = new Map(); // policyId -> RetentionPolicy
    this.legalHolds = new Map(); // holdId -> LegalHold
    this.auditLog = []; // global audit entries
    this.searchIndex = []; // array of DocumentRecord for search
    this.versionIndex = new Map(); // docId -> [DocumentVersion]
    this._defaultSchemaId = "default";
    registerSchema(new (require("./metadata").MetadataSchema)({ id: this._defaultSchemaId, name: "Default", fields: {} }));
  }

  // ========== TENANT MANAGEMENT ==========

  /**
   * Create a new tenant (isolated namespace).
   * @param {Object} data - { id?, name?, description?, rootPath?, storageRoot? }
   * @returns {Tenant}
   */
  async createTenant(data = {}) {
    const tenant = new Tenant(data);
    this.tenants.set(tenant.id, tenant);
    this._audit("tenant_created", { tenantId: tenant.id, name: tenant.name });
    return tenant;
  }

  /**
   * Get tenant by id.
   */
  getTenant(tenantId) {
    return this.tenants.get(tenantId) || null;
  }

  /**
   * List all tenants.
   */
  listTenants() {
    return Array.from(this.tenants.values());
  }

  // ========== DOCUMENT HIERARCHY ==========

  /**
   * Register a new document.
   * @param {Object} data - { tenantId, title, parentId?, folderId?, docType?, metadata?, content?, extractedText?, createdBy? }
   * @returns {DocumentRecord}
   */
  async registerDocument(data) {
    const tenant = this.getTenant(data.tenantId);
    if (!tenant) throw new Error(`Tenant ${data.tenantId} not found`);

    const doc = new DocumentRecord({
      tenantId: data.tenantId,
      title: data.title,
      parentId: data.parentId || null,
      folderId: data.folderId || null,
      docType: data.docType || "document",
      metadata: data.metadata || {},
      content: data.content || null,
      extractedText: data.extractedText || null,
      ocrStatus: data.ocrStatus || DOCUMENT_STATUS.PENDING_OCR,
      createdBy: data.createdBy || null,
    });

    // Validate metadata against doc type schema (if registered)
    if (doc.docType !== "document") {
      const docType = getDocumentType(doc.docType);
      if (docType && docType.schemaId) {
        const validation = validateMetadata(doc.metadata, docType.schemaId);
        if (!validation.valid) throw new Error(`Metadata validation failed: ${validation.errors.join(", ")}`);
      }
      // If no docType registered, allow (custom docTypes are permissive by default)
    }

    this.documents.set(doc.id, doc);
    this.searchIndex.push(doc);
    tenant.documentCount++;
    tenant.activeCount++;
    this._audit("document_registered", { tenantId: doc.tenantId, documentId: doc.id, title: doc.title, path: doc.path });
    return doc;
  }

  /**
   * Get document by ID (tenant-scoped).
   */
  getDocument(tenantId, docId) {
    const doc = this.documents.get(docId);
    if (!doc || doc.tenantId !== tenantId) return null;
    return doc;
  }

  /**
   * List documents in a tenant (with optional folder filter).
   */
  listDocuments(tenantId, options = {}) {
    const { folderId, status, docType, limit = 100, offset = 0 } = options;
    return Array.from(this.documents.values())
      .filter((d) => d.tenantId === tenantId)
      .filter((d) => !folderId || d.folderId === folderId)
      .filter((d) => !status || d.status === status)
      .filter((d) => !docType || d.docType === docType)
      .slice(offset, offset + limit);
  }

  // ========== VERSIONING ==========

  /**
   * Create a new version of a document.
   * Original version is immutable; new version increments.
   * @param {string} tenantId
   * @param {string} docId
   * @param {Object} data - { content?, metadata?, extractedText?, createdBy? }
   * @returns {DocumentRecord}
   */
  async createVersion(tenantId, docId, data) {
    const doc = this.getDocument(tenantId, docId);
    if (!doc) throw new Error(`Document ${docId} not found`);
    if (doc.legalHold) throw new Error("Cannot create version: document under legal hold");

    // Create version record from current state (immutable snapshot)
    const version = new DocumentVersion({
      version: doc.version,
      content: doc.content,
      extractedText: doc.extractedText,
      ocrVersion: doc.ocrVersion,
      metadata: { ...doc.metadata },
      createdBy: doc.createdBy,
    });

    this.versionIndex.set(doc.id, [...(this.versionIndex.get(doc.id) || []), version]);

    // Update document
    if (data.content !== undefined) doc.content = data.content;
    if (data.metadata !== undefined) doc.metadata = { ...doc.metadata, ...data.metadata };
    if (data.extractedText !== undefined) doc.extractedText = data.extractedText;
    if (data.ocrVersion !== undefined) doc.ocrVersion = data.ocrVersion;
    doc.version++;
    doc.updatedAt = new Date().toISOString();
    doc.addAuditEntry({ action: "version_created", version: doc.version, createdBy: data.createdBy });

    this._audit("version_created", { tenantId: doc.tenantId, documentId: doc.id, version: doc.version });
    return doc;
  }

  /**
   * Get all versions of a document.
   */
  getVersions(tenantId, docId) {
    const doc = this.getDocument(tenantId, docId);
    if (!doc) return [];
    return this.versionIndex.get(doc.id) || [];
  }

  /**
   * Restore a document to a previous version.
   * Creates a new version as a copy of the historical version.
   */
  async restoreVersion(tenantId, docId, targetVersion, createdBy) {
    const doc = this.getDocument(tenantId, docId);
    if (!doc) throw new Error(`Document ${docId} not found`);
    const versions = this.versionIndex.get(doc.id) || [];
    const target = versions.find((v) => v.version === targetVersion);
    if (!target) throw new Error(`Version ${targetVersion} not found`);

    // Create new version as restored copy
    return this.createVersion(tenantId, docId, {
      content: target.content,
      metadata: { ...target.metadata },
      extractedText: target.ocrText,
      ocrVersion: target.ocrVersion,
      createdBy,
    });
  }

  // ========== OCR INTEGRATION ==========

  /**
   * Update OCR results for a document.
   * Document remains accessible even if OCR fails.
   */
  async updateOcrResult(tenantId, docId, ocrResult) {
    const doc = this.getDocument(tenantId, docId);
    if (!doc) throw new Error(`Document ${docId} not found`);

    // Always store OCR text; status indicates completion
    doc.extractedText = ocrResult.text || "";
    doc.ocrVersion = ocrResult.version || doc.ocrVersion + 1;
    doc.ocrStatus = ocrResult.success ? DOCUMENT_STATUS.INDEXED : DOCUMENT_STATUS.ACTIVE;
    doc.ocrIndexed = ocrResult.success;
    doc.addAuditEntry({
      action: "ocr_updated",
      ocrVersion: doc.ocrVersion,
      success: ocrResult.success,
      confidence: ocrResult.confidence,
      engine: ocrResult.engine,
    });

    // Re-index for search
    this._reindex(doc);

    // Auto-transition to active if OCR succeeded
    if (doc.status === DOCUMENT_STATUS.PENDING_OCR && ocrResult.success) {
      doc.status = DOCUMENT_STATUS.ACTIVE;
    }

    this._audit("ocr_updated", { tenantId, documentId: docId, success: ocrResult.success });
    return doc;
  }

  _reindex(doc) {
    // rebuild search index entry
    const idx = this.searchIndex.findIndex((d) => d.id === doc.id);
    if (idx >= 0) this.searchIndex[idx] = doc;
    else this.searchIndex.push(doc);
  }

  // ========== SEARCH ==========

  /**
   * Search documents for a tenant.
   */
  async search(tenantId, options = {}) {
    const all = this.listDocuments(tenantId, {});
    const docs = options.includeArchived
      ? all
      : all.filter((d) => d.status !== DOCUMENT_STATUS.DELETED);
    return search(docs, options);
  }

  // ========== RETENTION POLICIES ==========

  /**
   * Create a retention policy.
   */
  createRetentionPolicy(data) {
    const policy = new RetentionPolicy(data);
    this.policies.set(policy.id, policy);
    this._audit("retention_policy_created", { policyId: policy.id, name: policy.name });
    return policy;
  }

  /**
   * Assign retention policy to document.
   */
  async assignRetentionPolicy(tenantId, docId, policyId) {
    const doc = this.getDocument(tenantId, docId);
    if (!doc) throw new Error(`Document ${docId} not found`);
    const policy = this.policies.get(policyId);
    if (!policy) throw new Error(`Policy ${policyId} not found`);

    doc.retentionPolicy = policyId;
    doc.addAuditEntry({ action: "retention_policy_assigned", policyId });
    this._audit("retention_policy_assigned", { tenantId, documentId: docId, policyId });
    return doc;
  }

  /**
   * Evaluate all retention policies (for scheduled job).
   */
  async evaluateRetention() {
    const actions = [];
    for (const doc of this.documents.values()) {
      if (!doc.retentionPolicy) continue;
      const policy = this.policies.get(doc.retentionPolicy);
      if (!policy) continue;
      if (policy.matches(doc)) {
        const action = policy.applyAction(doc);
        actions.push({ documentId: doc.id, action });
        if (action.status === DOCUMENT_STATUS.ARCHIVED) {
          doc.status = DOCUMENT_STATUS.ARCHIVED;
          doc.addAuditEntry({ action: "retention_action_applied", action: action.status });
          this._audit("retention_action_applied", { tenantId: doc.tenantId, documentId: doc.id, action: action.status });
        }
      }
    }
    return actions;
  }

  // ========== LEGAL HOLD ==========

  /**
   * Create a legal hold.
   */
  createLegalHold(data) {
    const hold = new LegalHold(data);
    this.legalHolds.set(hold.id, hold);
    this._audit("legal_hold_created", { holdId: hold.id, name: hold.name });
    return hold;
  }

  /**
   * Apply legal hold to a document.
   */
  async applyLegalHold(tenantId, docId, holdId) {
    const doc = this.getDocument(tenantId, docId);
    if (!doc) throw new Error(`Document ${docId} not found`);
    const hold = this.legalHolds.get(holdId);
    if (!hold) throw new Error(`Legal hold ${holdId} not found`);

    hold.applyTo(doc);
    doc.addAuditEntry({ action: "legal_hold_applied", holdId });
    this._audit("legal_hold_applied", { tenantId, documentId: docId, holdId });
    return doc;
  }

  /**
   * Release legal hold.
   */
  async releaseLegalHold(tenantId, docId, holdId) {
    const doc = this.getDocument(tenantId, docId);
    if (!doc) throw new Error(`Document ${docId} not found`);
    const hold = this.legalHolds.get(holdId);
    if (!hold) throw new Error(`Legal hold ${holdId} not found`);

    hold.release(doc);
    doc.addAuditEntry({ action: "legal_hold_released", holdId });
    this._audit("legal_hold_released", { tenantId, documentId: docId, holdId });
    return doc;
  }

  // ========== LIFECYCLE ==========

  /**
   * Transition document status.
   */
  async setStatus(tenantId, docId, status, userId) {
    const doc = this.getDocument(tenantId, docId);
    if (!doc) throw new Error(`Document ${docId} not found`);
    if (doc.legalHold && [DOCUMENT_STATUS.DELETED, DOCUMENT_STATUS.ARCHIVED].includes(status)) {
      throw new Error("Cannot change status: document under legal hold");
    }
    const oldStatus = doc.status;
    doc.status = status;
    doc.addAuditEntry({ action: "status_changed", from: oldStatus, to: status, changedBy: userId });
    this._audit("status_changed", { tenantId, documentId: docId, from: oldStatus, to: status });
    return doc;
  }

  /**
   * Archive a document.
   */
  async archive(tenantId, docId) {
    return this.setStatus(tenantId, docId, DOCUMENT_STATUS.ARCHIVED);
  }

  /**
   * Soft delete a document (marked deleted, content preserved).
   */
  async delete(tenantId, docId, userId) {
    const doc = this.getDocument(tenantId, docId);
    if (!doc) throw new Error(`Document ${docId} not found`);
    if (doc.legalHold) throw new Error("Cannot delete: document under legal hold");

    doc.status = DOCUMENT_STATUS.DELETED;
    doc.addAuditEntry({ action: "deleted", deletedBy: userId });
    this._audit("deleted", { tenantId, documentId: docId, deletedBy: userId });
    return doc;
  }

  // ========== ACCESS CONTROL ==========

  /**
   * Grant access to a document.
   */
  grantAccess(tenantId, docId, userId, role = ACCESS_ROLE.READER) {
    const doc = this.getDocument(tenantId, docId);
    if (!doc) throw new Error(`Document ${docId} not found`);
    if (!doc.accessControl.readers) doc.accessControl = { readers: [], writers: [] };
    if (role === ACCESS_ROLE.WRITER || role === ACCESS_ROLE.ADMIN) {
      if (!doc.accessControl.writers.includes(userId)) doc.accessControl.writers.push(userId);
    }
    if (!doc.accessControl.readers.includes(userId)) doc.accessControl.readers.push(userId);
    doc.addAuditEntry({ action: "access_granted", userId, role });
    this._audit("access_granted", { tenantId, documentId: docId, userId, role });
    return doc;
  }

  /**
   * Check if user has access to document.
   */
  hasAccess(tenantId, docId, userId) {
    const doc = this.getDocument(tenantId, docId);
    if (!doc) return false;
    if (doc.accessControl.readers?.includes(userId)) return true;
    if (doc.accessControl.writers?.includes(userId)) return true;
    return false;
  }

  // ========== AUDIT ==========

  _audit(action, details) {
    this.auditLog.push({
      id: `audit_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      timestamp: new Date().toISOString(),
      action,
      details,
    });
  }

  /**
   * Get audit trail for a document.
   */
  getAuditTrail(tenantId, docId) {
    const doc = this.getDocument(tenantId, docId);
    if (!doc) return [];
    return doc.auditTrail;
  }

  /**
   * Get global audit log (filtered).
   */
  getAuditLog(filter = {}) {
    return this.auditLog.filter((e) => {
      if (filter.tenantId && e.details.tenantId !== filter.tenantId) return false;
      if (filter.action && e.action !== filter.action) return false;
      if (filter.fromDate && e.timestamp < filter.fromDate) return false;
      if (filter.toDate && e.timestamp > filter.toDate) return false;
      return true;
    });
  }

  // ========== EXPORT & ARCHIVAL ==========

  /**
   * Export document as JSON (metadata + versions + audit).
   */
  exportDocument(tenantId, docId) {
    const doc = this.getDocument(tenantId, docId);
    if (!doc) throw new Error(`Document ${docId} not found`);
    const versions = this.getVersions(tenantId, docId);
    return {
      document: doc,
      versions,
      audit: doc.auditTrail,
      exportedAt: new Date().toISOString(),
    };
  }

  /**
   * Archive document to storage backend.
   */
  async archiveToStorage(tenantId, docId) {
    const doc = this.getDocument(tenantId, docId);
    if (!doc) throw new Error(`Document ${docId} not found`);

    const key = StorageBackend.keyFor(tenantId, docId, doc.version);
    const exportData = this.exportDocument(tenantId, docId);
    await this.storage.put(key, exportData);

    doc.addAuditEntry({ action: "archived_to_storage", key });
    this._audit("archived_to_storage", { tenantId, documentId: docId, key });
    return { key, size: JSON.stringify(exportData).length };
  }

  // ========== STATISTICS ==========

  /**
   * Get repository statistics.
   */
  getStats() {
    return {
      tenants: this.tenants.size,
      documents: this.documents.size,
      documentsByStatus: Array.from(this.documents.values()).reduce((acc, d) => {
        acc[d.status] = (acc[d.status] || 0) + 1;
        return acc;
      }, {}),
      legalHolds: this.legalHolds.size,
      retentionPolicies: this.policies.size,
      auditEntries: this.auditLog.length,
    };
  }
}

module.exports = { DocumentRepository };
