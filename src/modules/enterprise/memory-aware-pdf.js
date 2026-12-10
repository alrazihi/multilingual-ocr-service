/**
 * @fileoverview Memory-aware PDF processing — yields page text one at a time.
 * Uses pdf-parse when available; falls back to form-feed split on buffer.
 * @module enterprise/memory-aware-pdf
 */

class MemoryAwarePdfProcessor {
  constructor(options = {}) {
    this.maxPages = Number.isInteger(options.maxPages) && options.maxPages > 0 ? options.maxPages : 50;
  }

  /**
   * Parse a PDF file and yield each page's text one at a time.
   * The buffer and full text are transient; only one page is held in memory
   * at a time from the yielded results.
   *
   * @param {string} filePath
   * @param {Object} opts { maxPages }
   * @returns {AsyncGenerator<{page: number, text: string, truncated: boolean}>}
   */
  async *process(filePath, opts = {}) {
    const fs = require("fs");
    const pdfParse = require("pdf-parse");

    try {
      const data = await pdfParse(fs.readFileSync(filePath));
      const text = data.text || "";
      const totalPages = data.numpages || text.split(/\f/).length;
      const pages = text.split(/\f/);
      const usedMax = Math.min(this.maxPages, totalPages);

      for (let i = 0; i < usedMax; i++) {
        yield { page: i + 1, text: pages[i] || "", truncated: false };
      }
      if (totalPages > usedMax) {
        yield { page: usedMax + 1, text: "", truncated: true };
      }
    } catch (err) {
      // Fallback: the file may not be a valid PDF; read buffer and split on form feed char 0x0c
      const buf = fs.readFileSync(filePath);
      const text = buf.toString();
      const pages = text.split(/\f/);
      const totalPages = Math.max(pages.length, 1);
      const usedMax = Math.min(this.maxPages, totalPages);

      for (let i = 0; i < usedMax; i++) {
        yield { page: i + 1, text: pages[i] || "", truncated: false };
      }
    }
  }
}

module.exports = { MemoryAwarePdfProcessor };
