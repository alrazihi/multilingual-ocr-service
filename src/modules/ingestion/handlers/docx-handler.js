/**
 * @fileoverview DOCX handler — ingests Microsoft Word .docx documents.
 * Extracts text content and estimates page count via word density heuristics.
 * @module modules/ingestion/handlers/docx-handler
 */

const mammoth = require("mammoth");
const fs = require("fs");
const path = require("path");
const { IngestedDocument, IngestedPage } = require("./types");

class DocxHandler {
  constructor(options = {}) {
    this.maxPages = options.maxPages || 500;
  }

  supports(buffer) {
    // DOCX is a ZIP with [Content_Types].xml starting with PK
    return (
      buffer[0] === 0x50 && buffer[1] === 0x4B && buffer[2] === 0x03 && buffer[3] === 0x04
    );
  }

  /**
   * Ingest a DOCX buffer.
   * @param {Buffer} buffer
   * @param {Object} opts - { sourcePath, sourceName }
   * @returns {Promise<IngestedDocument>}
   */
  async ingest(buffer, opts = {}) {
    let result;
    try {
      result = await mammoth.extractRawText({ buffer, includeParagraphStyles: true });
    } catch (err) {
      throw new Error(`Failed to parse DOCX: ${err.message}`);
    }

    const text = result.value || "";
    const paragraphs = result.styles ? Object.keys(result.styles) : [];

    // Estimate page count: ~2000 words per page, also consider paragraphs and text length
    const wordCount = text.split(/\s+/).filter((w) => w.length > 0).length;
    const estimatedPages = Math.max(1, Math.ceil(wordCount / 2000));

    // Simple page-like segmentation based on paragraph count and text blocks
    const paragraphsPerPage = Math.ceil(paragraphs.length / Math.max(1, estimatedPages));
    const pages = [];

    for (let i = 0; i < estimatedPages; i++) {
      const startIdx = i * paragraphsPerPage;
      const endIdx = Math.min(startIdx + paragraphsPerPage, paragraphs.length);
      const pageParagraphs = paragraphs.slice(startIdx, endIdx);
      const pageText =
        startIdx < text.length ? text.substring(
          text.indexOf("\n", text.lastIndexOf("\n", startIdx > 0 ? startIdx : 0) + 1 || 0) || 0,
          text.lastIndexOf("\n", endIdx > 0 ? endIdx - 1 : -1) + 1 || text.length
        ) : "";

      const pText = pageText || "";
      pages.push(new IngestedPage({
        index: i,
        buffer: null,
        width: null,
        height: null,
        format: "text",
        bytes: pText.length,
        isBlank: pText.trim().length === 0,
        orientation: "unknown",
        qualityScore: null,
      }));
    }

    return new IngestedDocument({
      format: "docx",
      formatName: "Microsoft Word Document",
      mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      sourcePath: opts.sourcePath || null,
      sourceName: opts.sourceName || null,
      pages,
      pageCount: estimatedPages,
      totalBytes: buffer.length,
      metadata: {
        paragraphsCount: paragraphs.length,
        wordCount,
        textLength: text.length,
      },
      processedAt: new Date().toISOString(),
    });
  }
}

module.exports = { DocxHandler };
