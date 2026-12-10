/**
 * @fileoverview Common types for format handlers.
 * @module modules/ingestion/handlers/types
 */

/**
 * Page descriptor for ingested document pages.
 */
class IngestedPage {
  constructor(data = {}) {
    this.index = data.index || 0;
    this.buffer = data.buffer || null;
    this.width = data.width || null;
    this.height = data.height || null;
    this.format = data.format || null; // image format string
    this.bytes = data.bytes || 0;
    this.isBlank = data.isBlank || false;
    this.orientation = data.orientation || "unknown";
    this.qualityScore = data.qualityScore || null;
    this.mtime = data.mtime || null;
  }
}

/**
 * Ingested document — result of processing a file via a handler.
 */
class IngestedDocument {
  constructor(data = {}) {
    this.format = data.format || "unknown"; // pdf|tiff|image|docx|zip
    this.formatName = data.formatName || null;
    this.mimeType = data.mimeType || null;
    this.sourcePath = data.sourcePath || null;
    this.sourceName = data.sourceName || null;
    this.pages = data.pages || [];
    this.pageCount = data.pageCount || 0;
    this.totalBytes = data.totalBytes || 0;
    this.metadata = data.metadata || {};
    this.processedAt = data.processedAt || new Date().toISOString();
  }
}

module.exports = { IngestedPage, IngestedDocument };
