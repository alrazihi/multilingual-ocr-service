/**
 * @fileoverview TIFF handler — ingests TIFF and multipage TIFF documents.
 * @module modules/ingestion/handlers/tiff-handler
 */

const sharp = require("sharp");
const { IngestedDocument, IngestedPage } = require("./types");

class TiffHandler {
  constructor(options = {}) {
    this.maxPages = options.maxPages || 500;
  }

  supports(buffer) {
    return (
      (buffer[0] === 0x49 && buffer[1] === 0x49 && buffer[2] === 0x2A && buffer[3] === 0x00) ||
      (buffer[0] === 0x4D && buffer[1] === 0x00 && buffer[2] === 0x2A && buffer[3] === 0x00)
    );
  }

  /**
   * Ingest a TIFF buffer.
   * @param {Buffer} buffer
   * @param {Object} opts - { sourcePath, sourceName }
   * @returns {Promise<IngestedDocument>}
   */
  async ingest(buffer, opts = {}) {
    let metadata;
    try {
      metadata = await sharp(buffer).metadata();
    } catch (err) {
      throw new Error(`Failed to parse TIFF: ${err.message}`);
    }

    const pageCount = metadata.pages || 1;
    const pages = [];

    for (let i = 0; i < Math.min(pageCount, this.maxPages); i++) {
      // Extract each page as PNG for processing (sharp handles pages via `page` option)
      let pageBuffer;
      try {
        pageBuffer = await sharp(buffer, { page: i }).png().toBuffer();
      } catch {
        pageBuffer = buffer; // fallback to raw
      }

      const pageMeta = await sharp(pageBuffer).metadata().catch(() => ({ width: 0, height: 0 }));
      const isBlank = await this._isBlank(pageBuffer);

      pages.push(new IngestedPage({
        index: i,
        buffer: pageBuffer,
        width: pageMeta.width,
        height: pageMeta.height,
        format: "png",
        bytes: pageBuffer.length,
        isBlank,
        orientation: this._detectOrientation(pageMeta.width, pageMeta.height),
        qualityScore: null,
      }));
    }

    return new IngestedDocument({
      format: "tiff",
      formatName: "Tagged Image File Format",
      mimeType: "image/tiff",
      sourcePath: opts.sourcePath || null,
      sourceName: opts.sourceName || null,
      pages,
      pageCount,
      totalBytes: buffer.length,
      metadata: {
        width: metadata.width,
        height: metadata.height,
        channels: metadata.channels,
        density: metadata.density,
        pages: metadata.pages,
      },
      processedAt: new Date().toISOString(),
    });
  }

  async _isBlank(buffer) {
    try {
      const { data, info } = await sharp(buffer)
        .resize(50, 50)
        .grayscale()
        .raw()
        .toBuffer({ resolveWithObject: true });
      const sum = data.reduce((a, b) => a + b, 0);
      const mean = sum / data.length;
      // If mean is very high (near white) and variance very low, treat as blank
      const variance = data.reduce((a, b) => a + Math.pow(b - mean, 2), 0) / data.length;
      return mean > 250 && variance < 5;
    } catch {
      return false;
    }
  }

  _detectOrientation(width, height) {
    if (!width || !height) return "unknown";
    return width >= height ? "landscape" : "portrait";
  }
}

module.exports = { TiffHandler };
