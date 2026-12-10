/**
 * @fileoverview Metadata extraction for ingested documents.
 * Extracts PDF document info (title/author/keywords), image metadata (EXIF/DPI),
 * DOCX properties, and computed fields (word count, creation date, etc.).
 *
 * @module modules/ingestion/pipeline/metadata
 */

const fs = require("fs");
const path = require("path");
const sharp = require("sharp");
const pdfParse = require("pdf-parse");
const jszip = require("jszip");

class MetadataExtractor {
  constructor(options = {}) {
    this.extractPdfInfo = options.extractPdfInfo !== false;
    this.extractImageInfo = options.extractImageInfo !== false;
    this.extractDocxProperties = options.extractDocxProperties !== false;
  }

  /**
   * Extract metadata from a document buffer.
   *
   * @param {Buffer} buffer
   * @param {string} format - pdf|tiff|image|docx|zip
   * @param {Object} opts - { filePath, sourceName }
   * @returns {Promise<Object>} - extracted metadata
   */
  async extract(buffer, format, opts = {}) {
    const meta = { format };

    switch (format.toLowerCase()) {
      case "pdf": {
        if (this.extractPdfInfo) {
          try {
            const parsed = await pdfParse(buffer);
            meta.pdf = {
              info: parsed.info || {},
              metadata: parsed.metadata || {},
              title: parsed.info?.Title || null,
              author: parsed.info?.Author || null,
              keywords: parsed.info?.Keywords || null,
              creator: parsed.info?.Creator || null,
              producer: parsed.info?.Producer || null,
              creationDate: parsed.info?.CreationDate || null,
              modDate: parsed.info?.ModDate || null,
            };
          } catch {
            // fallback metadata
            meta.pdf = { info: {} };
          }
        }
        break;
      }

      case "tiff":
      case "image": {
        if (this.extractImageInfo) {
          try {
            const imgMeta = await sharp(buffer).metadata();
            meta.image = {
              width: imgMeta.width,
              height: imgMeta.height,
              format: imgMeta.format,
              colorSpace: imgMeta.space,
              channels: imgMeta.channels,
              density: imgMeta.density,
              hasAlpha: !!imgMeta.hasAlpha,
              dpi: imgMeta.density ? imgMeta.density : null,
            };
          } catch {
            meta.image = {};
          }
        }
        break;
      }

      case "docx": {
        if (this.extractDocxProperties) {
          try {
            const zip = await jszip.loadAsync(buffer);
            const coreFile = zip.file("docProps/core.xml");
            if (coreFile) {
              const coreXml = await coreFile.async("string");
              const titleMatch = coreXml.match(/<dc:title[^>]*>([^<]+)<\/dc:title>/);
              const authorMatch = coreXml.match(/<dc:creator[^>]*>([^<]+)<\/dc:creator>/);
              const keywordsMatch = coreXml.match(/<cp:keywords>([^<]+)<\/cp:keywords>/);
              meta.docx = {
                title: titleMatch ? titleMatch[1] : null,
                author: authorMatch ? authorMatch[1] : null,
                keywords: keywordsMatch ? keywordsMatch[1] : null,
              };
            }
          } catch {
            meta.docx = {};
          }
        }
        break;
      }
    }

    // Computed fields
    meta.byteSize = buffer.length;
    meta.extractedAt = new Date().toISOString();
    if (fs.existsSync(opts.filePath || "")) {
      try {
        const stats = fs.statSync(opts.filePath);
        meta.fileModifiedAt = stats.mtime.toISOString();
        meta.fileCreatedAt = stats.birthtime.toISOString();
      } catch { }
    }
    if (opts.sourceName) {
      meta.sourceName = path.basename(opts.sourceName);
    }

    return meta;
  }
}

module.exports = { MetadataExtractor };
