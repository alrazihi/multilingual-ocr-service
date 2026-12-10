/**
 * @fileoverview File validation and security.
 * @module modules/validation
 */
const fs = require("fs");
const path = require("path");
const sharp = require("sharp");

const { ValidationResult, DocumentArtifact } = require("../../contracts/contracts");

const ALLOWED_IMAGE_TYPES = ["image/png", "image/jpeg", "image/tiff", "image/bmp"];
const ALLOWED_EXTENSIONS = [".png", ".jpg", ".jpeg", ".tiff", ".bmp", ".pdf"];
const VALID_LANGUAGES = ["eng", "ara", "fra", "eng+ara", "eng+fra", "ara+fra", "eng+ara+fra"];
const DEFAULT_MAX_SIZE = 10 * 1024 * 1024;
const DEFAULT_MIN_SIZE = 1024;

class FileValidator {
  constructor(opts = {}) {
    this.maxFileSize = opts.maxFileSize || DEFAULT_MAX_SIZE;
    this.minFileSize = opts.minFileSize || DEFAULT_MIN_SIZE;
    this.allowedTypes = opts.allowedTypes || ALLOWED_IMAGE_TYPES;
    this.allowedExtensions = opts.allowedExtensions || ALLOWED_EXTENSIONS;
  }

  async validate(artifact, profile = {}) {
    const maxSize = profile.maxFileSize || this.maxFileSize;
    const minSize = profile.minFileSize || this.minFileSize;

    const errors = [];
    const warnings = [];

    // Size
    if (!artifact.size || artifact.size < minSize) {
      errors.push(`File too small: ${artifact.size} bytes. Minimum: ${minSize} bytes`);
    }
    if (artifact.size > maxSize) {
      errors.push(`File too large: ${artifact.size} bytes. Maximum: ${maxSize} bytes`);
    }

    // Extension
    const ext = (artifact.extension || "").toLowerCase();
    if (!this.allowedExtensions.includes(ext)) {
      errors.push(`Unsupported file extension: ${ext}. Allowed: ${this.allowedExtensions.join(", ")}`);
    }

    // MIME type (from upload, may be spoofed)
    if (artifact.mimeType && !this.allowedTypes.includes(artifact.mimeType) && artifact.mimeType !== "application/pdf") {
      warnings.push(`MIME type ${artifact.mimeType} may not be supported`);
    }

    // Content validation via magic bytes (for images)
    if (ext !== ".pdf" && artifact.buffer) {
      const contentErr = await this.validateImageContent(artifact.buffer);
      if (contentErr) errors.push(contentErr);
    } else if (ext !== ".pdf" && artifact.filePath) {
      const contentErr = await this.validateImageContentFromPath(artifact.filePath);
      if (contentErr) errors.push(contentErr);
    }

    // Language (if provided)
    if (profile.lang && !VALID_LANGUAGES.includes(profile.lang)) {
      errors.push(`Unsupported language: ${profile.lang}. Allowed: ${VALID_LANGUAGES.join(", ")}`);
    }

    return new ValidationResult({
      valid: errors.length === 0,
      errors,
      warnings,
      metadata: { maxSize, minSize, allowedExtensions: this.allowedExtensions },
    });
  }

  async validateImageContent(buffer) {
    try {
      const metadata = await sharp(buffer).metadata();
      if (!metadata.format) return "Unable to determine image format";
      return null;
    } catch {
      return "File content is not a valid image";
    }
  }

  async validateImageContentFromPath(filePath) {
    try {
      const metadata = await sharp(filePath).metadata();
      if (!metadata.format) return "Unable to determine image format";
      return null;
    } catch {
      return "File content is not a valid image";
    }
  }
}

module.exports = { FileValidator, ALLOWED_IMAGE_TYPES, ALLOWED_EXTENSIONS, VALID_LANGUAGES };
