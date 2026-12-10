/**
 * @fileoverview Document Repository — core data contracts and types.
 * @module modules/document-repository/types
 */

/**
 * Document status constants.
 */
const DOCUMENT_STATUS = {
  DRAFT: "draft",
  PENDING_OCR: "pending_ocr",
  INDEXED: "indexed",
  ACTIVE: "active",
  ARCHIVED: "archived",
  DELETED: "deleted",
};

/**
 * Legal hold status.
 */
const LEGAL_HOLD_STATUS = {
  ACTIVE: "active",
  RELEASED: "released",
};

/**
 * Retention policy action.
 */
const RETENTION_ACTION = {
  DELETE: "delete",
  ARCHIVE: "archive",
};

/**
 * Access control role.
 */
const ACCESS_ROLE = {
  READER: "reader",
  WRITER: "writer",
  ADMIN: "admin",
};

/**
 * Tenant root document.
 */
class Tenant {
  constructor(data = {}) {
    this.id = data.id || `tenant_${Date.now()}`;
    this.name = data.name || null;
    this.description = data.description || null;
    this.createdAt = data.createdAt || new Date().toISOString();
    this.updatedAt = data.updatedAt || new Date().toISOString();
    this.documentCount = 0;
    this.activeCount = 0;
    this.rootPath = data.rootPath || "/";
  }
}

/**
 * Folder in the hierarchy.
 */
class Folder {
  constructor(data = {}) {
    this.id = data.id || `folder_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    this.name = data.name || null;
    this.description = data.description || null;
    this.parentId = data.parentId || null;
    this.tenantId = data.tenantId || null;
    this.createdAt = data.createdAt || new Date().toISOString();
    this.updatedAt = data.updatedAt || new Date().toISOString();
    this.documentCount = 0;
    this.children = data.children || [];
  }
}

/**
 * Document version record.
 */
class DocumentVersion {
  constructor(data = {}) {
    this.version = data.version || 1;
    this.snapshotAt = data.snapshotAt || new Date().toISOString();
    this.content = data.content || null; // raw bytes / content hash
    this.ocrText = data.ocrText || null; // OCR extracted text
    this.ocrVersion = data.ocrVersion || 0; // OCR engine version
    this.metadata = data.metadata || {};
    this.createdAt = data.createdAt || new Date().toISOString();
    this.createdBy = data.createdBy || null;
    this.isImmutable = data.isImmutable || true; // immutable original preservation
  }
}

/**
 * Full document record in the repository.
 */
class DocumentRecord {
  constructor(data = {}) {
    this.id = data.id || `doc_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    this.tenantId = data.tenantId || null;
    this.docType = data.docType || "document";
    this.title = data.title || null;
    this.path = data.path || this._buildPath(data.parentId, data.tenantId);
    this.parentId = data.parentId || null;
    this.folderId = data.folderId || null; // immediate folder
    this.status = data.status || DOCUMENT_STATUS.DRAFT;
    this.ocrStatus = data.ocrStatus || DOCUMENT_STATUS.DRAFT;
    this.content = data.content || null; // base64 or null for immutable original link
    this.extractedText = data.extractedText || null; // OCR full text, searchable
    this.ocrIndexed = data.ocrIndexed || false; // whether OCR content is indexed for search
    this.ocrVersion = data.ocrVersion || 0;
    this.metadata = data.metadata || {}; // key-value metadata
    this.tags = data.tags || [];
    this.legalHold = data.legalHold || false;
    this.retentionPolicy = data.retentionPolicy || null; // string ref to policy
    this.version = data.version || 1;
    this.versions = data.versions || []; // array of DocumentVersion
    this.createdAt = data.createdAt || new Date().toISOString();
    this.updatedAt = data.updatedAt || new Date().toISOString();
    this.createdBy = data.createdBy || null;
    this.accessControl = data.accessControl || { readers: [], writers: [] };
    this.auditTrail = data.auditTrail || [];
  }

  _buildPath(parentId, tenantId) {
    // Simplified: path built from tenantId + parentId-based segments
    if (parentId) return `${tenantId}/${parentId}`;
    return tenantId ? `${tenantId}/` : "/";
  }

  /**
   * Full-text search fields.
   */
  getSearchFields() {
    return [
      { field: "title", weight: 2 },
      { field: "extractedText", weight: 3 },
      { field: "metadata", weight: 1 },
    ];
  }

  /**
   * Add to audit trail.
   */
  addAuditEntry(entry) {
    const record = {
      id: `audit_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      timestamp: new Date().toISOString(),
      ...entry,
    };
    this.auditTrail.push(record);
    this.updatedAt = new Date().toISOString();
    return record;
  }
}

/**
 * Retention policy definition.
 */
class RetentionPolicy {
  constructor(data = {}) {
    this.id = data.id || `policy_${Date.now()}`;
    this.name = data.name || null;
    this.conditions = data.conditions || {}; // e.g., { ageInDays: 365, documentTypes: ["invoice"] }
    this.action = data.action || RETENTION_ACTION.ARCHIVE;
    this.enabled = data.enabled || true;
    this.createdAt = data.createdAt || new Date().toISOString();
  }

  /**
   * Check if document matches policy.
   */
  matches(document) {
    if (!this.enabled) return false;
    const conditions = this.conditions;
    if (conditions.ageInDays !== undefined) {
      // age is calculated from createdAt
      const created = new Date(document.createdAt);
      const now = new Date();
      const days = (now - created) / (1000 * 60 * 60 * 24);
      if (days < conditions.ageInDays) return false;
    }
    if (conditions.documentTypes && conditions.documentTypes.length > 0) {
      if (!conditions.documentTypes.includes(document.docType)) return false;
    }
    return true;
  }

  /**
   * Apply action (for implementation in repository).
   */
  applyAction(document) {
    if (this.action === RETENTION_ACTION.ARCHIVE) {
      return { status: DOCUMENT_STATUS.ARCHIVED, message: "Archived per retention policy" };
    }
    if (this.action === RETENTION_ACTION.DELETE) {
      return { status: DOCUMENT_STATUS.DELETED, message: "Scheduled for deletion per retention policy" };
    }
    return { status: document.status, message: "No action" };
  }
}

/**
 * Legal hold definition.
 */
class LegalHold {
  constructor(data = {}) {
    this.id = data.id || `hold_${Date.now()}`;
    this.name = data.name || null;
    this.documentIds = new Set(data.documentIds || []); // document IDs under hold
    this.reason = data.reason || null;
    this.appliedAt = data.appliedAt || new Date().toISOString();
    this.appliedBy = data.appliedBy || null;
    this.releasedAt = data.releasedAt || null;
    this.releasedBy = data.releasedBy || null;
  }

  /**
   * Apply hold to a document.
   */
  applyTo(document) {
    this.documentIds.add(document.id);
    document.legalHold = true;
  }

  /**
   * Release hold from a document.
   */
  release(document) {
    this.documentIds.delete(document.id);
    if (this.documentIds.size === 0) {
      this.releasedAt = new Date().toISOString();
    }
    document.legalHold = false;
  }
}

/**
 * Access control entry.
 */
class AccessControlEntry {
  constructor(data = {}) {
    this.role = data.role || ACCESS_ROLE.READER;
    this.userId = data.userId || null;
    this.grantedAt = data.grantedAt || new Date().toISOString();
    this.grantedBy = data.grantedBy || null;
  }
}

/**
 * Search result entry.
 */
class SearchResult {
  constructor(data = {}) {
    this.document = data.document || null;
    this.score = data.score || 0;
    this.highlights = data.highlights || {}; // { field: [snippets] }
    this.matchType = data.matchType || "full_text"; // "full_text" | "metadata" | "exact"
  }
}

module.exports = {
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
  SearchResult,
};
