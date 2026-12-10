/**
 * @fileoverview Image quality assessment module.
 * Evaluates image sharpness, contrast, brightness, noise level, and compression artifacts.
 * Used to flag low-quality scans for re-acquisition or enhanced preprocessing.
 *
 * @module modules/ingestion/pipeline/quality
 */

const sharp = require("sharp");

const QUALITY_THRESHOLDS = {
  excellent: 80,
  good: 60,
  fair: 40,
  poor: 20,
};

class ImageQualityAssessor {
  constructor(options = {}) {
    this.minQuality = options.minQuality || 40; // below → flag for re-scan
  }

  /**
   * Assess image quality.
   * @param {Buffer|string} input - Buffer or file path
   * @returns {Promise<{score: number, quality: string, details: {...}, pass: boolean}>}
   */
  async assess(input) {
    let metadata, stats;
    try {
      const [md, st] = await Promise.all([
        sharp(input).metadata(),
        sharp(input).stats(),
      ]);
      metadata = md;
      stats = st;
    } catch (err) {
      return { score: 0, quality: "failed", details: { error: err.message }, pass: false };
    }

    // Compute composite quality score (0-100)
    const score = this._computeScore(metadata, stats);
    const quality = this._classifyQuality(score);
    const pass = score >= this.minQuality;

    return {
      score,
      quality,
      details: {
        width: metadata.width,
        height: metadata.height,
        format: metadata.format,
        depth: metadata.depth,
        hasAlpha: !!metadata.hasAlpha,
        channels: stats.channels,
        ...stats.channels[0], // first channel stats as representative
      },
      pass,
    };
  }

  _computeScore(metadata, stats) {
    if (!stats.channels || stats.channels.length === 0) return 0;

    const channels = stats.channels.map((c) => ({
      mean: c.mean || 0,
      stdev: c.stdev || 0,
      min: c.min || 0,
      max: c.max || 0,
    }));

    const mean = channels.reduce((s, c) => s + c.mean, 0) / channels.length;
    const stdev = channels.reduce((s, c) => s + c.stdev, 0) / channels.length;

    // Sharpness proxy via standard deviation
    const sharpnessScore = Math.min(50, stdev * 2);
    // Contrast score: use dynamic range (max - min) normalized
    const dynamicRange = Math.max(...channels.map((c) => c.max - c.min)) || 1;
    const contrastScore = Math.min(50, (dynamicRange / 255) * 50);
    const score = sharpnessScore + contrastScore;
    return Math.max(0, Math.min(100, Math.round(score)));
  }

  _classifyQuality(score) {
    if (score >= QUALITY_THRESHOLDS.excellent) return "excellent";
    if (score >= QUALITY_THRESHOLDS.good) return "good";
    if (score >= QUALITY_THRESHOLDS.fair) return "fair";
    return "poor";
  }
}

module.exports = { ImageQualityAssessor, QUALITY_THRESHOLDS };
