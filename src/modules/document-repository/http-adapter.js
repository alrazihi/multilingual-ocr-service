/**
 * @fileoverview Document Repository HTTP API Adapter.
 * Express routes for enterprise document repository (CRUD, search, versions, metadata, access control).
 * @module modules/document-repository/http-adapter
 */
const express = require("express");
const {
  createSharedAuthMiddleware,
  rbacMiddleware,
  requirePerm,
  perms,
} = require("../../security/middleware");
const {
  DocumentRepository,
  DOCUMENT_STATUS,
  ACCESS_ROLE,
  MetadataSchema,
  DocumentType,
  registerSchema,
  registerDocumentType,
  getSchema,
  getDocumentType,
  validateMetadata,
  fullTextSearch,
  metadataSearch,
  search,
} = require(".");

// Single shared repository instance (in-memory for now; can be swapped for persistent backend)
const repository = new DocumentRepository({});
const authMiddleware = createSharedAuthMiddleware();

const router = express.Router();

// Route guard middleware chain: auth -> rbac -> permission guard
const readGuard = [authMiddleware, rbacMiddleware(), requirePerm(perms.DOC_READ)];
const writeGuard = [authMiddleware, rbacMiddleware(), requirePerm(perms.DOC_WRITE)];
const deleteGuard = [authMiddleware, rbacMiddleware(), requirePerm(perms.DOC_DELETE)];
const downloadGuard = [authMiddleware, rbacMiddleware(), requirePerm(perms.DOC_DOWNLOAD)];
const metadataGuard = [authMiddleware, rbacMiddleware(), requirePerm(perms.DOC_METADATA)];

/**
 * Helper: format a DocumentRecord into a lightweight DTO for API responses.
 */
function formatDocument(doc) {
  if (!doc) return null;
  return {
    id: doc.id,
    title: doc.title,
    tenantId: doc.tenantId,
    status: doc.status,
    version: doc.version,
    createdAt: doc.createdAt,
    ocrStatus: doc.ocrStatus,
    docType: doc.docType,
    folderId: doc.folderId,
    parentId: doc.parentId,
    tags: doc.tags || [],
    metadata: { ...doc.metadata },
    extractedText: doc.extractedText || null,
    ocrIndexed: doc.ocrIndexed || false,
    legalHold: doc.legalHold || false,
    retentionPolicy: doc.retentionPolicy || null,
  };
}

/**
 * GET /api/v1/documents/stats
 * Repository-level statistics (doc counts per status, per tenant, retention/legal hold).
 * Placed before /documents/:id to avoid Express matching "stats" as an :id parameter.
 */
router.get("/documents/stats", ...readGuard, async (req, res) => {
  try {
    // Compute stats from the in-memory repository
    const tenants = repository.listTenants();
    const totalDocs = repository.documents.size;
    const statusCounts = {};
    const tenantCounts = {};

    for (const [tid, tenant] of repository.tenants) {
      tenantCounts[tid] = tenant.documentCount || 0;
    }

    // Count statuses across all documents
    for (const [did, doc] of repository.documents) {
      const status = doc.status;
      statusCounts[status] = (statusCounts[status] || 0) + 1;
    }

    const activeLegalHolds = Object.keys(repository.legalHolds).filter(
      (hid) => repository.legalHolds[hid].documentIds.size > 0
    ).length;

    res.json({
      totalDocuments: totalDocs,
      tenants: tenantCounts,
      statusCounts,
      activeLegalHolds,
      totalStorageBackend: "local",
    });
  } catch (err) {
    console.error("Stats error:", err.message);
    res.status(500).json({ error: "Failed to get stats", details: err.message });
  }
});

/**
 * GET /api/v1/documents
 * List documents with pagination, status filtering, metadata filtering.
 */
router.get("/documents", ...readGuard, async (req, res) => {
  try {
    const tenantId = req.tenantId || "default";
    const page = Math.max(1, parseInt(req.query.page || "1", 10));
    const size = Math.min(100, Math.max(1, parseInt(req.query.size || "20", 10)));
    const offset = (page - 1) * size;
    const status = req.query.status || null;
    const docType = req.query.docType || null;
    const folderId = req.query.folderId || null;
    const searchQuery = req.query.search || "";
    const metadataFilter = req.query.metadata
      ? JSON.parse(req.query.metadata)
      : null;
    const includeArchived = req.query.includeArchived === "true";

    // List documents filtered by tenant
    let docs = repository.listDocuments(tenantId, {
      folderId,
      status,
      docType,
      limit: 10000,
      offset: 0,
    });

    // Filter out non-archived unless requested
    if (!includeArchived) {
      docs = docs.filter((d) => d.status !== DOCUMENT_STATUS.DELETED);
    }

    // Full-text search over title and extractedText
    if (searchQuery) {
      const results = search(docs, { query: searchQuery });
      const searchIds = new Set(results.map((r) => r.document.id));
      docs = docs.filter((d) => searchIds.has(d.id));
    }

    // Metadata filter
    if (metadataFilter) {
      docs = docs.filter((d) => Object.entries(metadataFilter).every(
        ([k, v]) => d.metadata && d.metadata[k] === v
      ));
    }

    const total = docs.length;
    const items = docs.slice(offset, offset + size).map(formatDocument);

    res.json({ items, total, page, size, pages: Math.ceil(total / size) });
  } catch (err) {
    console.error("List documents error:", err.message);
    res.status(500).json({ error: "Failed to list documents", details: err.message });
  }
});

/**
 * POST /api/v1/documents
 * Register a new document (requires tenantId in body or auth).
 */
router.post("/documents", ...writeGuard, async (req, res) => {
  try {
    const tenantId = req.tenantId || req.body?.tenantId || "default";
    // Auto-create default tenant if it does not yet exist (development convenience).
    let tenant = repository.getTenant(tenantId);
    if (!tenant) {
      tenant = await repository.createTenant({ id: tenantId, name: "Default" });
      console.log(`Auto-created tenant ${tenantId}`);
    }
    const { title, parentId, folderId, docType, metadata, extractedText, createdBy } = req.body || {};

    const doc = await repository.registerDocument({
      tenantId,
      title,
      parentId,
      folderId,
      docType,
      metadata: metadata || {},
      extractedText,
      createdBy,
    });

    res.status(201).json({ document: formatDocument(doc) });
  } catch (err) {
    console.error("Register document error:", err.message);
    res.status(500).json({ error: "Failed to register document", details: err.message });
  }
});

/**
 * GET /api/v1/documents/:id
 * Get full document metadata, OCR status, versions, and audit trail.
 */
router.get("/documents/:id", ...readGuard, async (req, res) => {
  try {
    const tenantId = req.tenantId;
    const doc = repository.getDocument(tenantId, req.params.id);
    if (!doc) return res.status(404).json({ error: "Document not found" });

    const versions = repository.getVersions(tenantId, req.params.id);

    res.json({
      document: {
        ...formatDocument(doc),
        versions: versions.map((v) => ({
          version: v.version,
          snapshotAt: v.snapshotAt,
          ocrVersion: v.ocrVersion,
          metadata: { ...v.metadata },
          createdAt: v.createdAt,
          createdBy: v.createdBy,
        })),
        auditTrail: doc.auditTrail || [],
      },
    });
  } catch (err) {
    console.error("Get document error:", err.message);
    res.status(500).json({ error: "Failed to get document", details: err.message });
  }
});

/**
 * GET /api/v1/documents/:id/content
 * Get document original content (binary data if stored as base64).
 */
router.get("/documents/:id/content", ...downloadGuard, async (req, res) => {
  try {
    const tenantId = req.tenantId;
    const doc = repository.getDocument(tenantId, req.params.id);
    if (!doc) return res.status(404).json({ error: "Document not found" });

    if (!doc.content) return res.status(404).json({ error: "No content stored" });

    // content could be base64 or null
    if (typeof doc.content === "string") {
      const buffer = Buffer.from(doc.content, "base64");
      res.set("Content-Type", "application/octet-stream");
      res.set(
        "Content-Disposition",
        `inline; filename="${doc.title || "document"}.bin"`
      );
      return res.send(buffer);
    }

    // Fallback: treat as data URL
    if (doc.content.startsWith("data:")) {
      const base64 = doc.content.split(",")[1];
      const buffer = Buffer.from(base64, "base64");
      res.set("Content-Type", "application/octet-stream");
      res.set("Content-Disposition", `inline; filename="${doc.title || "document"}.bin"`);
      return res.send(buffer);
    }

    res.status(400).json({ error: "Unsupported content format" });
  } catch (err) {
    console.error("Get document content error:", err.message);
    res.status(500).json({ error: "Failed to get document content", details: err.message });
  }
});

/**
 * GET /api/v1/documents/:id/metadata
 * Get document metadata key-value map.
 */
router.get("/documents/:id/metadata", ...readGuard, async (req, res) => {
  try {
    const tenantId = req.tenantId;
    const doc = repository.getDocument(tenantId, req.params.id);
    if (!doc) return res.status(404).json({ error: "Document not found" });

    res.json({ metadata: doc.metadata, tags: doc.tags || [] });
  } catch (err) {
    console.error("Get metadata error:", err.message);
    res.status(500).json({ error: "Failed to get metadata", details: err.message });
  }
});

/**
 * PATCH /api/v1/documents/:id/metadata
 * Update document metadata with optional schema validation.
 */
router.patch("/documents/:id/metadata", ...metadataGuard, async (req, res) => {
  try {
    const tenantId = req.tenantId;
    const doc = repository.getDocument(tenantId, req.params.id);
    if (!doc) return res.status(404).json({ error: "Document not found" });

    if (doc.legalHold) return res.status(409).json({ error: "Document under legal hold, cannot modify" });

    const { metadata, tags } = req.body || {};

    if (metadata !== undefined) {
      // Validate against schema if docType has one registered
      const type = getDocumentType(doc.docType);
      if (type && type.schemaId) {
        const validation = validateMetadata({ ...doc.metadata, ...metadata }, type.schemaId);
        if (!validation.valid) {
          return res.status(400).json({
            error: "Metadata validation failed",
            details: validation.errors,
          });
        }
      }
      doc.metadata = { ...doc.metadata, ...metadata };
    }

    if (tags !== undefined) doc.tags = Array.isArray(tags) ? tags : [tags];

    doc.updatedAt = new Date().toISOString();
    doc.addAuditEntry({
      action: "metadata_updated",
      updatedBy: req.user?.sub || req.authSource,
    });

    res.json({
      document: {
        id: doc.id,
        metadata: doc.metadata,
        tags: doc.tags,
        updatedAt: doc.updatedAt,
      },
    });
  } catch (err) {
    console.error("Update metadata error:", err.message);
    res.status(500).json({ error: "Failed to update metadata", details: err.message });
  }
});

/**
 * GET /api/v1/documents/:id/versions
 * Get all versions of a document.
 */
router.get("/documents/:id/versions", ...readGuard, async (req, res) => {
  try {
    const tenantId = req.tenantId;
    const doc = repository.getDocument(tenantId, req.params.id);
    if (!doc) return res.status(404).json({ error: "Document not found" });

    const versions = repository.getVersions(tenantId, req.params.id);
    res.json({ versions });
  } catch (err) {
    console.error("Get versions error:", err.message);
    res.status(500).json({ error: "Failed to get versions", details: err.message });
  }
});

/**
 * DELETE /api/v1/documents/:id
 * Soft-delete a document (marks as DELETED, preserves original content and audit trail).
 * Requires tenant isolation check via auth middleware.
 */
router.delete("/documents/:id", ...deleteGuard, async (req, res) => {
  try {
    const tenantId = req.tenantId;
    const doc = repository.getDocument(tenantId, req.params.id);
    if (!doc) return res.status(404).json({ error: "Document not found" });

    if (doc.legalHold) return res.status(409).json({ error: "Document under legal hold, cannot delete" });

    // Soft-delete via repository: sets status to DELETED and records audit
    await repository.delete(tenantId, req.params.id, req.user?.sub || req.authSource);

    res.json({ success: true, message: "Document marked as deleted (soft delete)" });
  } catch (err) {
    console.error("Delete document error:", err.message);
    res.status(500).json({ error: "Failed to delete document", details: err.message });
  }
});

/**
 * POST /api/v1/documents/:id/verify
 * Create a review task for this document.
 * Routes to appropriate review state based on OCR confidence and configured thresholds.
 */
router.post("/documents/:id/verify", ...writeGuard, async (req, res) => {
  try {
    const tenantId = req.tenantId;
    const doc = repository.getDocument(tenantId, req.params.id);
    if (!doc) return res.status(404).json({ error: "Document not found" });

    // Import review workstation modules
    const {
      routeDocument,
      requiresReview,
      setThresholdConfig,
      getThresholdConfig,
    } = require("../review-workstation");

    // If OCR succeeded, determine if auto-accept or needs review
    if (doc.ocrStatus === DOCUMENT_STATUS.INDEXED) {
      // Build result for routing logic
      const result = {
        documentId: doc.id,
        extractedText: doc.extractedText,
        confidence: doc.confidence,
        language: doc.ocrLanguage,
        classification: { documentType: doc.docType },
      };

      const route = routeDocument(result);
      if (route === "accept") {
        // Auto-accept: transition document to active, mark OCR complete
        await repository.setStatus(tenantId, doc.id, DOCUMENT_STATUS.ACTIVE, req.user?.sub || req.authSource);
        return res.json({
          status: "auto_accepted",
          message: "Document auto-accepted based on OCR confidence threshold",
        });
      } else if (route === "verify") {
        // Requires human verification
        const task = await require("../review-workstation/workflow")
          .workflow.createTask({
            documentId: doc.id,
            reviewer: req.user?.sub || req.authSource,
            assignedTo: req.body?.assignedTo || null,
          });

        doc.addAuditEntry({
          action: "verification_requested",
          taskId: task.id,
          requestedBy: req.user?.sub || req.authSource,
        });

        return res.status(201).json({ task, route: "verify" });
      }
    }

    // Default: create review task regardless
    const task = await require("../review-workstation/workflow")
      .workflow.createTask({
        documentId: doc.id,
        reviewer: req.user?.sub || req.authSource,
        assignedTo: req.body?.assignedTo || null,
      });

    doc.addAuditEntry({
      action: "verification_requested",
      taskId: task.id,
      requestedBy: req.user?.sub || req.authSource,
    });

    res.status(201).json({ task, route: "review" });
  } catch (err) {
    console.error("Create verification task error:", err.message);
    res.status(500).json({ error: "Failed to create verification task", details: err.message });
  }
});

/**
 * POST /api/v1/documents/:id/correct
 * Submit a correction (versioned, preserves original OCR).
 * Correction is stored with linkage to original document and OCR version.
 */
router.post("/documents/:id/correct", ...writeGuard, async (req, res) => {
  try {
    const tenantId = req.tenantId;
    const doc = repository.getDocument(tenantId, req.params.id);
    if (!doc) return res.status(404).json({ error: "Document not found" });

    const { type, targetId, fieldName, originalValue, correctedValue, reason } = req.body || {};
    if (!type || !targetId || correctedValue === undefined) {
      return res.status(400).json({ error: "type, targetId, and correctedValue are required" });
    }

    const { store: correctionStore } = require("../review-workstation/corrections");

    const correction = correctionStore.create({
      documentId: doc.id,
      originalOcrVersion: doc.ocrVersion,
      type,
      targetId,
      fieldName,
      originalValue,
      correctedValue,
      reason: reason || "",
      correctedBy: req.user?.sub || req.authSource,
    });

    doc.addAuditEntry({
      action: "correction_submitted",
      correctionId: correction.id,
      correctedBy: req.user?.sub || req.authSource,
    });

    res.status(201).json({ correction });
  } catch (err) {
    console.error("Submit correction error:", err.message);
    res.status(500).json({ error: "Failed to submit correction", details: err.message });
  }
});

module.exports = { router, repository };