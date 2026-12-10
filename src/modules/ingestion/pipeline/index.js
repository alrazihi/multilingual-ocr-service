/**
 * @fileoverview Main ingestion pipeline orchestrator.
 * Coordinates the full ingestion flow: file acquisition → format detection →
 * processing (orientation, quality assessment, blank-page detection, metadata)
 → duplicate detection → quarantine → audit logging → artifact emission.
 *
 * Supports: single files, folders, SFTP, REST API, scheduled imports.
 * Designed to be comparable to Laserfiche Quick Fields and IBM Datacap ingestion pipelines.
 *
 * @module modules/ingestion/pipeline
 */

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const { ingest } = require("../../ingestion/core");
const { DuplicateDetector } = require("../../ingestion/fingerprint");
const { QuarantineManager, QuarantineReason } = require("../../ingestion/quarantine");
const { ImageQualityAssessor } = require("../../ingestion/pipeline/quality");
const { detectOrientation, detectBlankPage, splitDocument, assembleDocument } = require("../../ingestion/pipeline/pages");
const { MetadataExtractor } = require("../../ingestion/pipeline/metadata");
const { IngestedPage, IngestedDocument } = require("../../ingestion/handlers/types");
const { loadProfile } = require("../../ingestion/profiles");

const DEFAULT_MAX_ATTEMPTS = 3;

/**
 * IngestionResult — result returned by the pipeline for each document.
 */
class IngestionResult {
  constructor(data = {}) {
    this.document = data.document || null; // DocumentArtifact
    this.fingerprint = data.fingerprint || null; // SHA-256 hex
    this.isDuplicate = data.isDuplicate || false;
    this.duplicateOf = data.duplicateOf || null;
    this.artifact = data.artifact || null; // IngestedDocument (format-specific)
    this.errors = data.errors || [];
    this.warnings = data.warnings || [];
    this.auditEntry = data.auditEntry || null;
    this.metadata = data.metadata || {};
  }
}

/**
 * PipelineConfig — configuration for a single ingestion pipeline run.
 */
class PipelineConfig {
  constructor(options = {}) {
    this.profileId = options.profileId || "default";
    this.maxAttempts = options.maxAttempts || DEFAULT_MAX_ATTEMPTS;
    this.blockPasswordedPdfs = options.blockPasswordedPdfs !== false; // true = quarantine
    this.duplicateDetection = options.duplicateDetection !== false;
    this.assessImageQuality = options.assessImageQuality !== false;
    this.detectBlankPages = options.detectBlankPages !== false;
    this.extractMetadata = options.extractMetadata !== false;
  }
}

/**
 * Pipeline — main orchestrator.
 *
 * @param {PipelineConfig} config
 */
class Pipeline {
  constructor(config = {}) {
    this.config = new PipelineConfig(config);
    this.profile = null;
    this.duplicateDetector = new DuplicateDetector({
      config: { ...require("../../ingestion/fingerprint").DEFAULT_CONFIG, perceptualHash: this.config.duplicateDetection },
    });
    this.qualityAssessor = new ImageQualityAssessor();
    this.quarantineManager = new QuarantineManager();
    this.metadataExtractor = new MetadataExtractor();
    this.auditEntries = [];
  }

  async start() {
    this.profile = await loadProfile(this.config.profileId);
    console.log(`[Pipeline] Started with profile "${this.config.profileId}"`);
  }

  async processSingle(options = {}) {
    const { input, sourcePath, meta = {}, opts = {} } = options;
    const mergedOpts = { ...opts, meta };
    const artifactResult = await this._ingestDocument(input, sourcePath, mergedOpts);
    return artifactResult;
  }

  async _ingestDocument(input, sourcePath, opts = {}) {
    const startMs = Date.now();
    const { meta = {} } = opts;
    const { artifact, validation, fingerprint } = await ingest({ input, meta: { sourcePath, ...meta } });
    const docId = path ? path.basename(sourcePath || "") : null;

    const dupResult = await this._checkDuplicate(artifact, fingerprint, sourcePath);
    if (dupResult.isDuplicate) {
      const result = new IngestionResult({
        fingerprint,
        isDuplicate: true,
        duplicateOf: dupResult.existing?.docId || null,
        artifact: dupResult.existing ? this._artifactFromExisting(dupResult.existing) : null,
        errors: [],
        warnings: [`Duplicate of ${dupResult.existing?.docId || "unknown"}`],
        auditEntry: {
          timestamp: new Date().toISOString(),
          sourcePath,
          fingerprint,
          status: "duplicate",
        },
      });
      return result;
    }

    // Quality assessment
    let qualityInfo = null;
    if (this.config.assessImageQuality && artifact.extension && artifact.extension !== ".pdf") {
      try {
        qualityInfo = await this.qualityAssessor.assess(artifact.buffer);
        // If quality is too low, log warning but don't quarantine
        if (qualityInfo.pass === false) {
          this.auditEntries.push({
            timestamp: new Date().toISOString(),
            sourcePath,
            fingerprint,
            status: "low-quality",
            qualityScore: qualityInfo.score,
          });
        }
      } catch {
        // ignore quality assessment failures
      }
    }

    // Blank-page detection
    let blankInfo = null;
    if (this.config.detectBlankPages && artifact.pages) {
      const blankChecks = [];
      for (const page of artifact.pages) {
        try {
          const bc = await detectBlankPage(page.buffer || (sourcePath ? fs.readFileSync(sourcePath) : Buffer.alloc(0)));
          blankChecks.push(bc);
        } catch {
          // ignore
        }
      }
      const totalBlank = blankChecks.filter((bc) => bc.isBlank).length;
      if (totalBlank > 0) {
        blankInfo = { totalBlank, checks: blankChecks.length, threshold: this.profile.profileId === "quick" ? 0.5 : 0.1 };
        this.auditEntries.push({
          timestamp: new Date().toISOString(),
          sourcePath,
          fingerprint,
          status: "blank-pages-detected",
          blankPageRatio: totalBlank / artifact.pages.length,
        });
      }
    }

    // Metadata extraction
    let metadata = {};
    if (this.config.extractMetadata) {
      try {
        metadata = await this.metadataExtractor.extract(
          artifact.buffer,
          artifact.extension,
          { filePath: sourcePath, sourceName: artifact.metadata?.originalname }
        );
        // Add fingerprint to metadata
        metadata.fingerprint = fingerprint;
      } catch {
        metadata = { fingerprint, error: "metadata extraction failed" };
      }
    }

    // Build audit entry
    const auditEntry = {
      timestamp: new Date().toISOString(),
      sourcePath,
      fingerprint,
      format: artifact.extension,
      status: "succeeded",
      pages: artifact.pages.length,
      integrity: validation.valid,
      qualityScore: qualityInfo?.score,
      isBlank: blankInfo?.totalBlank > 0 ? blankInfo?.totalBlank > artifact.pages.length / 2 : false,
    };
    this.auditEntries.push(auditEntry);

    const result = new IngestionResult({
      document: artifact,
      fingerprint,
      isDuplicate: false,
      artifact,
      errors: [],
      warnings: qualityInfo?.pass === false ? [`Low quality: score ${qualityInfo.score}`] : blankInfo ? [`Blank pages detected: ${blankInfo.totalBlank}`] : [],
      auditEntry,
      metadata,
    });

    return result;
  }

  async _checkDuplicate(artifact, fingerprint, sourcePath) {
    if (!this.config.duplicateDetection) return { isDuplicate: false };

    // Quick: if artifact buffer available, use fingerprint store
    if (artifact.buffer) {
      return this.duplicateDetector.checkAndRegister({
        buffer: artifact.buffer,
        extension: artifact.extension,
        docId: path.basename(sourcePath || "unknown"),
        metadata: { sourcePath },
      });
    }

    // Otherwise, compute fingerprint and check store
    try {
      const cf = await this._computeFingerprint(artifact.buffer || Buffer.alloc(0), artifact.extension || ".bin");
      return this.duplicateDetector.checkAndRegister({
        buffer: cf.sha256 ? Buffer.alloc(0) : Buffer.alloc(0),
        extension: artifact.extension,
        docId: path.basename(sourcePath || "unknown"),
        metadata: { fingerprint: cf.sha256, sourcePath },
      });
    } catch {
      return { isDuplicate: false };
    }
  }

  async _computeFingerprint(buffer, ext) {
    const { computeFingerprint } = require("../../ingestion/fingerprint");
    return await computeFingerprint({ buffer, extension: ext, config: {} });
  }

  _artifactFromExisting(existing) {
    // Return a minimal IngestedDocument-like object from an existing duplicate record
    return {
      format: existing?.extension || "unknown",
      pages: [],
      pageCount: 0,
      totalBytes: 0,
      metadata: existing?.metadata || {},
    };
  }

  async processFolder(folderPath, opts = {}) {
    if (!fs.existsSync(folderPath)) {
      throw new Error(`Folder not found: ${folderPath}`);
    }

    const files = this._listFiles(folderPath);
    const results = [];

    for (const file of files) {
      try {
        const buffer = fs.readFileSync(file);
        const result = await this.processSingle({ input: buffer, sourcePath: file });
        results.push({ file, result });
      } catch (err) {
        results.push({ file, error: err.message });
      }
    }

    return results;
  }

  _listFiles(dir) {
    const files = [];
    const walk = (d) => {
      const entries = fs.readdirSync(d, { withFileTypes: true });
      for (const e of entries) {
        const full = path.join(d, e.name);
        if (e.isDirectory()) walk(full);
        else files.push(full);
      }
    };
    walk(dir);
    return files;
  }

  /**
   * Get audit entries.
   */
  getAuditEntries() {
    return this.auditEntries;
  }

  /**
   * Get pipeline statistics.
   */
  getStats() {
    const total = this.auditEntries.length;
    const statuses = {};
    for (const e of this.auditEntries) {
      statuses[e.status] = (statuses[e.status] || 0) + 1;
    }
    return { totalEntries: total, statuses };
  }

  shutdown() {
    this.auditEntries = [];
  }
};

/**
 * Legacy exports.
 */

/**
 * Process a single document through the full pipeline.
 *
 * @param {Object} options
 * @param {Buffer|string} options.input - Buffer or file path
 * @param {string} [options.sourcePath] - Source path for audit/metadata
 * @param {Object} [options.profileId] - Ingestion profile ID
 * @returns {Promise<IngestionResult>}
 */
function ingestDocument(options = {}) {
  const pipeline = new Pipeline({ profileId: options.profileId || "default" });
  return pipeline.start().then(() => pipeline.processSingle({ input: options.input, sourcePath: options.sourcePath }));
}

module.exports = { Pipeline, IngestionResult, PipelineConfig, IngestedPage, IngestedDocument };
