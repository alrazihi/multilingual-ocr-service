/**
 * @fileoverview PDF handler — ingests PDF documents via pdf-parse text extraction
 * and sharp image rendering for scanned PDFs.
 * @module modules/ingestion/handlers/pdf-handler
 */

const fs = require("fs");
const sharp = require("sharp");
const pdfParse = require("pdf-parse");
const { IngestedDocument, IngestedPage } = require("./types");

class PdfHandler {
  constructor(options = {}) {
    this.dpi = options.dpi || 300;
    this.maxPages = options.maxPages || 500;
  }

  supports(buffer) {
    return buffer[0] === 0x25 && buffer[1] === 0x50 && buffer[2] === 0x44 && buffer[3] === 0x46;
  }

  /**
   * Ingest a PDF buffer.
   * @param {Buffer} buffer
   * @param {Object} opts - { sourcePath, sourceName }
    * @returns {Promise<IngestedDocument>}
    */
   async ingest(buffer, opts = {}) {
     let data;
     try {
       data = await pdfParse(buffer, { pdfjs: null });
     } catch (err) {
       throw new Error(`Failed to parse PDF: ${err.message}`);
     }

    const pageCount = data.numpages || 1;
    const pages = [];

    // Split text by form feed for page-level text
    const textPages = (data.text || "").split(/\f/);

    for (let i = 0; i < Math.min(pageCount, this.maxPages); i++) {
      const pageText = textPages[i] || "";
      const stats = await this._pageStats(pageText);
      pages.push(new IngestedPage({
        index: i,
        buffer: null, // text-only for now; image rendering is optional
        width: null,
        height: null,
        format: "pdf",
        bytes: pageText.length,
        isBlank: pageText.trim().length === 0,
        orientation: "unknown",
        qualityScore: stats.qualityScore,
      }));
    }

    return new IngestedDocument({
      format: "pdf",
      formatName: "Portable Document Format",
      mimeType: "application/pdf",
      sourcePath: opts.sourcePath || null,
      sourceName: opts.sourceName || null,
      pages,
      pageCount,
      totalBytes: buffer.length,
      metadata: {
        info: data.info || {},
        keywords: data.keywords || null,
        textSnippet: (data.text || "").slice(0, 500),
      },
      processedAt: new Date().toISOString(),
    });
  }

  async _pageStats(text) {
    // Quality proxy: character count and diversity
    const len = text.length;
    const uniqueChars = new Set(text).size;
    const qualityScore = Math.min(100, Math.round((len / 50 + uniqueChars) / 2));
    return { qualityScore: len === 0 ? 0 : qualityScore };
  }
}

module.exports = { PdfHandler };
