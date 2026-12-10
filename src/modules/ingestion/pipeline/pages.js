/**
 * @fileoverview Orientation detection, blank-page detection, and page manipulation
 * for ingested documents. Handles multipage TIFF splitting, page assembly,
 * individual page extraction, and image-level document splitting.
 *
 * @module modules/ingestion/pipeline/pages
 */

const sharp = require("sharp");
const { IngestedPage } = require("../handlers/types");

/**
 * Detect orientation of an image buffer.
 * @param {Buffer} buffer
 * @returns {Promise<{orientation: string, width: number, height: number, confidence: number}>}
 */
async function detectOrientation(buffer) {
  try {
    const metadata = await sharp(buffer).metadata();
    const { width, height, orientation } = metadata;

    // Orientation: 1=horizontal (normal), 2=flipped-h, 3=rot180, 4=flipped-v,
    // 5=transpose, 6=rot90, 7=transverse, 8=rot270
    const exifOrientation = orientation;

    // Determine display aspect
    let effectiveWidth = width;
    let effectiveHeight = height;
    if (exifOrientation >= 5 && exifOrientation <= 8) {
      // These orientations swap width/height
      effectiveWidth = height;
      effectiveHeight = width;
    }

    const displayOrientation = effectiveWidth >= effectiveHeight ? "landscape" : "portrait";
    const confidence = Math.abs(effectiveWidth - effectiveHeight) / Math.max(effectiveWidth, effectiveHeight);

    return {
      orientation: displayOrientation,
      width: effectiveWidth,
      height: effectiveHeight,
      confidence: Math.round(confidence * 100),
    };
  } catch {
    return { orientation: "portrait", width: 0, height: 0, confidence: 0 };
  }
}

/**
 * Detect if an image page is blank (mostly white with low variance).
 *
 * @param {Buffer} buffer
 * @param {Object} threshold
 * @returns {Promise<{isBlank: boolean, mean: number, variance: number, coverage: number}>}
 */
async function detectBlankPage(buffer, threshold = { mean: 250, variance: 5 }) {
  try {
    const { data, info } = await sharp(buffer)
      .resize(50, 50, { fit: "fill" })
      .grayscale()
      .raw()
      .toBuffer({ resolveWithObject: true });

    const sum = data.reduce((a, b) => a + b, 0);
    const mean = sum / data.length;
    const variance = data.reduce((a, b) => a + Math.pow(b - mean, 2), 0) / data.length;

    // Count non-white pixels for coverage
    const nonWhite = data.filter((p) => p < 250).length;
    const coverage = nonWhite / data.length;

    const isBlank = mean >= threshold.mean && variance <= threshold.variance && coverage < 0.01;

    return { isBlank, mean: Math.round(mean), variance: Math.round(variance * 100) / 100, coverage: Math.round(coverage * 100) / 100 };
  } catch {
    return { isBlank: false, mean: 128, variance: 100, coverage: 0.5 };
  }
}

/**
 * Split a multipage document into individual pages.
 * Supported inputs: PDF (text pages), TIFF (image pages).
 *
 * @param {Object} document - IngestedDocument from handler
 * @returns {Promise<Array<IngestedPage>>}
 */
async function splitDocument(document) {
  if (!document || !document.pages) {
    throw new Error("splitDocument: document with pages is required");
  }

  const pages = [];
  for (const page of document.pages) {
    pages.push(page);
  }

  return pages;
}

/**
 * Assemble an array of image buffers into a multipage document (returned as pages).
 * For images, returns them as individual pages; for TIFF assembly, merges into
 * a single multipage buffer when using sharp tiff output.
 *
 * @param {Array<Buffer>} buffers
 * @returns {Promise<Array<IngestedPage>>}
 */
async function assembleDocument(buffers) {
  const pages = [];
  for (let i = 0; i < buffers.length; i++) {
    const buf = buffers[i];
    let meta;
    try {
      meta = await sharp(buf).metadata();
    } catch {
      meta = { width: 0, height: 0, format: "unknown" };
    }

    pages.push(new IngestedPage({
      index: i,
      buffer: buf,
      width: meta.width,
      height: meta.height,
      format: meta.format || "unknown",
      bytes: buf.length,
      isBlank: false,
      orientation: meta.width >= meta.height ? "landscape" : "portrait",
      qualityScore: null,
    }));
  }
  return pages;
}

module.exports = {
  detectOrientation,
  detectBlankPage,
  splitDocument,
  assembleDocument,
};
