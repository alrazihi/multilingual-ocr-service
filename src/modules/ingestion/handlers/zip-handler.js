/**
 * @fileoverview ZIP handler for bulk imports.
 * Extracts ZIP archives and processes enclosed documents via handler chain.
 * @module modules/ingestion/handlers/zip-handler
 */

const jszip = require("jszip");
const path = require("path");
const { IngestedDocument } = require("./types");

const DEFAULT_SUPPORTED_EXTS = [".pdf", ".tif", ".tiff", ".jpg", ".jpeg", ".png", ".bmp", ".webp", ".docx"];

class ZipHandler {
  constructor(options = {}) {
    this.maxEntries = options.maxEntries || 1000;
    this.maxTotalSize = options.maxTotalSize || 500 * 1024 * 1024; // 500MB
    this.supportedExts = options.supportedExtensions || DEFAULT_SUPPORTED_EXTS;
    this._handlers = options.handlers || null; // { [ext]: handler }
  }

  supports(buffer) {
    return buffer[0] === 0x50 && buffer[1] === 0x4B && buffer[2] === 0x03 && buffer[3] === 0x04;
  }

  /**
   * Extract ZIP and ingest all enclosed documents.
   * @param {Buffer} buffer
   * @param {Object} opts - { sourcePath, sourceName }
   * @returns {Promise<{documents: Array<IngestedDocument>, errors: string[]}>}
   */
  async ingest(buffer, opts = {}) {
    let zip;
    try {
      zip = await jszip.loadAsync(buffer);
    } catch (err) {
      throw new Error(`Failed to load ZIP archive: ${err.message}`);
    }

    const errors = [];
    const documents = [];
    let totalBytes = 0;
    let entryCount = 0;

    const entries = Object.values(zip.files).filter((f) => !f.dir);

    for (const entry of entries) {
      if (entryCount >= this.maxEntries) {
        errors.push(`ZIP entry limit (${this.maxEntries}) reached`);
        break;
      }
      if (totalBytes > this.maxTotalSize) {
        errors.push(`ZIP total size limit (${this.maxTotalSize} bytes) reached`);
        break;
      }

      const ext = path.extname(entry.name).toLowerCase();
      if (!this.supportedExts.includes(ext)) {
        continue;
      }

      try {
        const buf = await entry.async("nodebuffer");
        totalBytes += buf.length;
        entryCount++;

        // Delegate to handler if available
        let doc = null;
        if (this._handlers && this._handlers[ext]) {
          const handler = this._handlers[ext];
          if (typeof handler.ingest === "function") {
            doc = await handler.ingest(buf, { sourcePath: entry.name, sourceName: entry.name });
          }
        } else {
          // Generic fallback — not a full IngestedDocument but recorded
          doc = new IngestedDocument({
            format: ext.replace(".", ""),
            formatName: ext,
            mimeType: null,
            sourcePath: entry.name,
            sourceName: entry.name,
            pages: [],
            pageCount: 0,
            totalBytes: buf.length,
            metadata: { zipEntry: entry.name },
            processedAt: new Date().toISOString(),
          });
        }

        documents.push(doc);
      } catch (err) {
        errors.push(`Failed to process ${entry.name}: ${err.message}`);
      }
    }

    return { documents, errors };
  }
}

module.exports = { ZipHandler, DEFAULT_SUPPORTED_EXTS };
