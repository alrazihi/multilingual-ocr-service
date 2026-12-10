/**
 * @fileoverview Image handler for JPEG/PNG/BMP/WebP.
 * Provides image quality assessment and orientation detection.
 * @module modules/ingestion/handlers/image-handler
 */

const sharp = require("sharp");
const { IngestedDocument, IngestedPage } = require("./types");

const SUPPORTED_EXTENSIONS = [".jpg", ".jpeg", ".png", ".bmp", ".webp"];

class ImageHandler {
  constructor(options = {}) {
    this.maxDimension = options.maxDimension || 20000;
  }

  supports(buffer) {
    return (
      (buffer[0] === 0xFF && buffer[1] === 0xD8 && buffer[2] === 0xFF) || // JPEG
      (buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4E) || // PNG
      (buffer[0] === 0x42 && buffer[1] === 0x4D) || // BMP
      (buffer[0] === 0x52 && buffer[1] === 0x49 && buffer[2] === 0x46 && buffer[3] === 0x46) // RIFF/WebP
    );
  }

  /**
   * Ingest an image buffer.
   * @param {Buffer} buffer
   * @param {Object} opts - { sourcePath, sourceName }
   * @returns {Promise<IngestedDocument>}
   */
  async ingest(buffer, opts = {}) {
    let metadata;
    try {
      metadata = await sharp(buffer).metadata();
    } catch (err) {
      throw new Error(`Failed to read image: ${err.message}`);
    }

    if (!metadata.width || !metadata.height) {
      throw new Error("Image has no dimension information");
    }

    // Check max dimension constraint
    if (metadata.width > this.maxDimension || metadata.height > this.maxDimension) {
      throw new Error(`Image dimensions ${metadata.width}x${metadata.height} exceed max ${this.maxDimension}`);
    }

    // Quality assessment using sharp stats
    let qualityScore = null;
    try {
      const stats = await sharp(buffer).stats();
      if (stats && stats.channels && stats.channels.length > 0) {
        const means = stats.channels.map((c) => c.mean);
        const standardDeviations = stats.channels.map((c) => c.stdev || 0);
        // Composite score based on mean and stdev
        const mean = means.reduce((a, b) => a + b, 0) / means.length;
        const stdev = standardDeviations.reduce((a, b) => a + b, 0) / standardDeviations.length;
        qualityScore = Math.max(0, Math.min(100, Math.round(((100 - mean) / 100) * 50 + (stdev / 50) * 50)));
      }
    } catch {
      // Stats may fail; leave qualityScore null
    }

    // Orientation detection (EXIF)
    const orientation = metadata.orientation || 1;

    // Determine display orientation
    let displayOrientation = "unknown";
    if (orientation >= 2 && orientation <= 8) {
      // Transformations applied for orientation values 2-8
      // 2=flip-h, 3=rotate180, 4=flip-v, 5=transpose, 6=rotate270, 7=transverse, 8=rotate90
      if (orientation >= 5) displayOrientation = "portrait"; // 5,6,7,8 involve rotation
      else if (orientation === 2 || orientation === 4) displayOrientation = "landscape";
      else if (orientation === 3) displayOrientation = "portrait";
      else displayOrientation = "unknown";
    } else if (orientation === 1) {
      displayOrientation = metadata.width >= metadata.height ? "landscape" : "portrait";
    }

    return new IngestedDocument({
      format: "image",
      formatName: metadata.format || "image",
      mimeType: `image/${metadata.format}`,
      sourcePath: opts.sourcePath || null,
      sourceName: opts.sourceName || null,
      pages: [new IngestedPage({
        index: 0,
        buffer,
        width: metadata.width,
        height: metadata.height,
        format: metadata.format,
        bytes: buffer.length,
        isBlank: false,
        orientation: displayOrientation,
        qualityScore,
      })],
      pageCount: 1,
      totalBytes: buffer.length,
      metadata: {
        width: metadata.width,
        height: metadata.height,
        orientation,
        hasAlpha: !!metadata.hasAlpha,
        colorSpace: metadata.space || null,
        depth: metadata.depth || null,
      },
      processedAt: new Date().toISOString(),
    });
  }
}

module.exports = { ImageHandler, SUPPORTED_EXTENSIONS };
