/**
 * @fileoverview Lifecycle integration service.
 * Integrates document ingestion, OCR processing, classification, metadata extraction,
 * and repository indexing into one lifecycle.
 * Documents remain accessible even if OCR fails.
 * @module modules/document-repository/lifecycle
 */
const { DocumentRepository } = require("./repository");
const { DOCUMENT_STATUS } = require("./types");

/**
 * Lifecycle integration service.
 * Orchestrates: import -> register -> OCR -> classify -> metadata -> index.
 */
class DocumentLifecycleService {
  constructor(opts = {}) {
    this.repository = opts.repository || new DocumentRepository();
  }

  /**
   * Ingest a document into the repository and run OCR processing.
   * @param {Object} input - { tenantId, title, docType?, content?, parentId?, folderId?, metadata?, userId? }
   * @param {Object} ocOptions - { engine?: string, language?: string }
   * @returns {Promise<{document: Object, ocrResult: Object, classification: Object|null}>}
   */
  async ingestAndProcess(input, ocOptions = {}) {
    const { tenantId, title, docType, content, parentId, folderId, metadata, userId } = input;
    const tenant = this.repository.getTenant(tenantId);
    if (!tenant) throw new Error(`Tenant ${tenantId} not found`);

    // 1. Register document in repository (always succeeds, before any OCR)
    const doc = await this.repository.registerDocument({
      tenantId,
      title: title || "Untitled",
      docType: docType || "document",
      content,
      parentId,
      folderId,
      metadata: metadata || {},
      createdBy: userId,
    });

    // 2. Run OCR processing (if content provided)
    let ocrResult = { success: false, text: "", confidence: 0, engine: "unknown" };
    if (content) {
      try {
        // Lazy require OCR engines to avoid heavy load if not used
        const engine = ocOptions.engine || null;
        if (engine && typeof engine === "object" && engine.process) {
          const res = await engine.process(content, { language: ocOptions.language });
          ocrResult = {
            success: res.success !== false,
            text: res.text || res.rawText || "",
            confidence: res.confidence || 0,
            engine: res.engine || "unknown",
            version: res.version,
          };
        } else {
          // No engine provided — store content text as-is for testing
          ocrResult = {
            success: true,
            text: typeof content === "string" ? content : "",
            confidence: 1.0,
            engine: "direct",
          };
        }
      } catch (e) {
        // OCR failure does NOT make document inaccessible
        ocrResult = {
          success: false,
          text: "",
          confidence: 0,
          engine: ocOptions.engine || "unknown",
          error: e.message,
        };
      }
    }

    // 3. Update document with OCR result (even on failure, doc remains active)
    await this.repository.updateOcrResult(tenantId, doc.id, {
      text: ocrResult.text,
      success: ocrResult.success,
      confidence: ocrResult.confidence,
      engine: ocrResult.engine,
      version: ocrResult.version,
    });

    // 4. Classification (if provided)
    let classification = null;
    if (input.classification) {
      classification = input.classification;
      // Store classification in metadata
      doc.metadata.classification = classification.documentType || classification.type || null;
      doc.metadata.classificationConfidence = classification.confidence || null;
    }

    // 5. Ensure document is searchable/indexed
    this.repository._reindex(doc);

    return {
      document: doc,
      ocrResult,
      classification,
    };
  }

  /**
   * Register document (without OCR processing).
   */
  async ingest(input) {
    const doc = await this.repository.registerDocument({
      tenantId: input.tenantId,
      title: input.title || "Untitled",
      docType: input.docType || "document",
      content: input.content || null,
      parentId: input.parentId,
      folderId: input.folderId,
      metadata: input.metadata || {},
      createdBy: input.userId,
    });
    return { document: doc };
  }

  /**
   * Search documents (delegates to repository).
   */
  async search(tenantId, options = {}) {
    return this.repository.search(tenantId, options);
  }

  /**
   * Create a new version.
   */
  async createVersion(tenantId, docId, data) {
    return this.repository.createVersion(tenantId, docId, data);
  }

  /**
   * Restore a previous version.
   */
  async restoreVersion(tenantId, docId, targetVersion, userId) {
    return this.repository.restoreVersion(tenantId, docId, targetVersion, userId);
  }

  /**
   * Apply retention policies.
   */
  async evaluateRetention() {
    return this.repository.evaluateRetention();
  }
}

module.exports = { DocumentLifecycleService };
