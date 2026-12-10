/**
 * @fileoverview Enterprise Document Ingestion Subsystem — unified exports.
 * Provides format handlers, source adapters, processing pipeline, quarantine,
 * fingerprinting/duplicate detection, metadata extraction, audit logging,
 * and restart recovery. Comparable to Laserfiche Quick Fields and IBM Datacap.
 *
 * @module modules/ingestion
 */

// Core ingestion engine
const core = require("./core");

// Fingerprinting & duplicate detection
const fingerprint = require("./fingerprint");

// Quarantine
const quarantine = require("./quarantine");

// Profiles
const profiles = require("./profiles");

// Format handlers
const handlers = {
  pdf: require("./handlers/pdf-handler"),
  tiff: require("./handlers/tiff-handler"),
  image: require("./handlers/image-handler"),
  docx: require("./handlers/docx-handler"),
  zip: require("./handlers/zip-handler"),
  types: require("./handlers/types"),
};

// Source adapters
const sourceAdapters = {
  folderWatcher: require("./source-adapters/folder-watcher"),
  networkShare: require("./source-adapters/network-share"),
  restApi: require("./source-adapters/rest-api"),
  scheduledImports: require("./source-adapters/scheduled-imports"),
};

// Processing pipeline
const pipeline = {
  index: require("./pipeline"),
  quality: require("./pipeline/quality"),
  pages: require("./pipeline/pages"),
  metadata: require("./pipeline/metadata"),
};

// Audit & recovery
const audit = require("./audit");
const restoreState = require("./restore-state");

// Legacy DocumentIngestion for backward compatibility
const { DocumentIngestion } = require("./ingestion");

module.exports = {
  // Core
  ingest: core.ingest,
  verifyIntegrity: core.verifyIntegrity,
  detectFormat: core.detectFormat,
  countPdfPages: core.countPdfPages,
  countTiffPages: core.countTiffPages,
  countDocxPages: core.countDocxPages,
  MAX_FINGERPRINT_SIZE: core.MAX_FINGERPRINT_SIZE,
  DEFAULT_MAX_SIZE: core.DEFAULT_MAX_SIZE,
  DEFAULT_MIN_SIZE: core.DEFAULT_MIN_SIZE,

  // Fingerprinting / duplicate detection
  FingerprintStore: fingerprint.FingerprintStore,
  DuplicateDetector: fingerprint.DuplicateDetector,
  computeSHA256: fingerprint.computeSHA256,
  computePerceptualHash: fingerprint.computePerceptualHash,
  computeFingerprint: fingerprint.computeFingerprint,
  hammingDistance: fingerprint.hammingDistance,
  isImageExtension: fingerprint.isImageExtension,

  // Quarantine
  QuarantineManager: quarantine.QuarantineManager,
  QuarantineReason: quarantine.QuarantineReason,

  // Profiles
  loadProfile: profiles.loadProfile,
  listProfiles: profiles.listProfiles,
  createProfile: profiles.createProfile,
  preset: profiles.preset,
  DEFAULT_PROFILE: profiles.DEFAULT_PROFILE,

  // Handlers
  PdfHandler: handlers.pdf.PdfHandler,
  TiffHandler: handlers.tiff.TiffHandler,
  ImageHandler: handlers.image.ImageHandler,
  DocxHandler: handlers.docx.DocxHandler,
  ZipHandler: handlers.zip.ZipHandler,
  DEFAULT_SUPPORTED_EXTS: handlers.zip.DEFAULT_SUPPORTED_EXTS,
  IngestedPage: handlers.types.IngestedPage,
  IngestedDocument: handlers.types.IngestedDocument,

  // Source adapters
  FolderWatcher: sourceAdapters.folderWatcher.FolderWatcher,
  NetworkShareAdapter: sourceAdapters.networkShare.NetworkShareAdapter,
  createIngestRouter: sourceAdapters.restApi.createIngestRouter,
  ScheduledImporter: sourceAdapters.scheduledImports.ScheduledImporter,
  ScannerAdapter: sourceAdapters.scheduledImports.ScannerAdapter,

  // Pipeline
  Pipeline: pipeline.index.Pipeline,
  IngestionResult: pipeline.index.IngestionResult,
  PipelineConfig: pipeline.index.PipelineConfig,
  ImageQualityAssessor: pipeline.quality.ImageQualityAssessor,
  detectOrientation: pipeline.pages.detectOrientation,
  detectBlankPage: pipeline.pages.detectBlankPage,
  splitDocument: pipeline.pages.splitDocument,
  assembleDocument: pipeline.pages.assembleDocument,
  MetadataExtractor: pipeline.metadata.MetadataExtractor,

  // Audit
  AuditLogger: audit.AuditLogger,
  AuditEntry: audit.AuditEntry,

  // Recovery
  RecoveryManager: restoreState.RecoveryManager,
  StateManager: restoreState.StateManager,

  // Legacy
  DocumentIngestion,
};
