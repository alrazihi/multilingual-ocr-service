/**
 * @fileoverview Storage integration (filesystem by default; S3-ready).
 * @module modules/storage
 */
const fs = require("fs");
const path = require("path");

class FilesystemStorage {
  constructor(opts = {}) {
    this.baseDir = opts.baseDir || path.join(__dirname, "..", "..", "..", "uploads");
    this.prefix = opts.prefix || "ocr-results";
  }

  async store(pipelineResult) {
    const dir = path.join(this.baseDir, this.prefix);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    const key = `${pipelineResult.meta?.documentId || Date.now()}.json`;
    const filePath = path.join(dir, key);
    fs.writeFileSync(filePath, JSON.stringify(pipelineResult, null, 2));
    return { key, location: filePath, success: true };
  }
}

class S3Storage {
  constructor(opts = {}) {
    this.bucket = opts.bucket || "ocr-results";
    this.prefix = opts.prefix || "";
    this.client = opts.client || null;
  }

  async store() {
    if (!this.client) throw new Error("S3 client not configured");
    throw new Error("S3Storage.store not implemented");
  }
}

class NullStorage {
  async store() {
    return { key: null, location: null, success: true, error: null };
  }
}

module.exports = { FilesystemStorage, S3Storage, NullStorage };
