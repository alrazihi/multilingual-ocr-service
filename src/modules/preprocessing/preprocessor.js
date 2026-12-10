/**
 * @fileoverview Image preprocessing pipeline using Sharp.
 * @module modules/preprocessing
 */
const sharp = require("sharp");
const fs = require("fs");
const path = require("path");

const { PreprocessingResult } = require("../../contracts/contracts");

class ImagePreprocessor {
  constructor(opts = {}) {
    // Configurable via profiles
    this.defaults = {
      resize: { width: 2000, withoutEnlargement: true },
      grayscale: true,
      normalize: true,
      sharpen: true,
      colorNormalize: false,
    };
  }

  async preprocess(artifact, profile = {}) {
    const opts = { ...this.defaults, ...profile };

    const source = artifact.buffer
      ? { input: artifact.buffer }
      : { input: artifact.filePath };

    const process = sharp(source)
      .resize(opts.resize.width, { withoutEnlargement: opts.resize?.withoutEnlargement !== false });

    if (opts.grayscale) process.grayscale();
    if (opts.normalize) process.normalize();
    if (opts.sharpen) process.sharpen();
    if (opts.colorNormalize) process.colorNormalize();

    const result = await process.toBuffer();
    return new PreprocessingResult({
      processedBuffer: result,
      steps: ["resize", "grayscale", "normalize", "sharpen"].filter(s => ["resize", "grayscale", "normalize", "sharpen"].includes(s)),
      originalWidth: artifact.width,
      originalHeight: artifact.height,
      processedWidth: null,
      processedHeight: null,
      format: null,
      durationMs: 0,
    });
  }
}

module.exports = { ImagePreprocessor };
