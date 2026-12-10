/**
 * @fileoverview Enterprise Document Repository — unified exports.
 * Hierarchical repositories, metadata schemas, full-text + OCR-indexed + metadata search,
 * versioning (immutable originals), retention policies, legal hold, lifecycle,
 * access control, tenant isolation, audit, export/archival, and pluggable storage backends
 * (local, network share, linux mount, S3, enterprise adapters).
 * @module modules/document-repository
 */
const types = require("./types");
const storage = require("./storage");
const metadataModule = require("./metadata");
const searchModule = require("./search");
const repositoryModule = require("./repository");
const lifecycleModule = require("./lifecycle");

module.exports = {
  // Types
  DOCUMENT_STATUS: types.DOCUMENT_STATUS,
  LEGAL_HOLD_STATUS: types.LEGAL_HOLD_STATUS,
  RETENTION_ACTION: types.RETENTION_ACTION,
  ACCESS_ROLE: types.ACCESS_ROLE,
  Tenant: types.Tenant,
  Folder: types.Folder,
  DocumentVersion: types.DocumentVersion,
  DocumentRecord: types.DocumentRecord,
  RetentionPolicy: types.RetentionPolicy,
  LegalHold: types.LegalHold,
  AccessControlEntry: types.AccessControlEntry,
  SearchResult: types.SearchResult,

  // Storage backends
  StorageBackend: storage.StorageBackend,
  LocalStorageBackend: storage.LocalStorageBackend,
  NetworkShareStorageBackend: storage.NetworkShareStorageBackend,
  LinuxMountStorageBackend: storage.LinuxMountStorageBackend,
  S3StorageBackend: storage.S3StorageBackend,
  EnterpriseStorageBackend: storage.EnterpriseStorageBackend,
  StorageRegistry: storage.StorageRegistry,
  storageRegistry: storage.storageRegistry,

  // Metadata schemas & doc types
  MetadataSchema: metadataModule.MetadataSchema,
  DocumentType: metadataModule.DocumentType,
  registerSchema: metadataModule.registerSchema,
  registerDocumentType: metadataModule.registerDocumentType,
  getSchema: metadataModule.getSchema,
  getDocumentType: metadataModule.getDocumentType,
  validateMetadata: metadataModule.validateMetadata,

  // Search
  fullTextSearch: searchModule.fullTextSearch,
  metadataSearch: searchModule.metadataSearch,
  search: searchModule.search,

  // Repository
  DocumentRepository: repositoryModule.DocumentRepository,

  // Lifecycle integration
  DocumentLifecycleService: lifecycleModule.DocumentLifecycleService,
};
