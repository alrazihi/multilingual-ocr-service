/**
 * @fileoverview Corrupted/quarantine document handling.
 * Moves problematic documents to quarantine with metadata, supports review/release,
 * and provides audit trail.
 *
 * @module modules/ingestion/quarantine
 */

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const os = require("os");

const DEFAULT_QUARANTINE_DIR = path.join(os.tmpdir(), "ocr-quarantine");

class QuarantineManager {
  constructor(options = {}) {
    this.quarantineDir = options.quarantineDir || DEFAULT_QUARANTINE_DIR;
    this.maxQuarantineSize = options.maxQuarantineSize || 10 * 1024 * 1024 * 1024; // 10GB
    this.maxItems = options.maxItems || 10000;
    this.retentionDays = options.retentionDays || 30;
    this.metadataFile = path.join(this.quarantineDir, "quarantine-index.json");

    this._ensureDirs();
    this._index = this._loadIndex();
    this._cleanupTimer = null;
    this._startCleanup();
  }

  _ensureDirs() {
    if (!fs.existsSync(this.quarantineDir)) {
      fs.mkdirSync(this.quarantineDir, { recursive: true });
    }
    const docsDir = path.join(this.quarantineDir, "documents");
    if (!fs.existsSync(docsDir)) {
      fs.mkdirSync(docsDir, { recursive: true });
    }
  }

  _loadIndex() {
    if (fs.existsSync(this.metadataFile)) {
      try {
        return JSON.parse(fs.readFileSync(this.metadataFile, "utf-8"));
      } catch {
        return { items: [] };
      }
    }
    return { items: [] };
  }

  _saveIndex() {
    fs.writeFileSync(this.metadataFile, JSON.stringify(this._index, null, 2));
  }

  _startCleanup() {
    this._cleanupTimer = setInterval(() => this._cleanup(), 3600000);
    this._cleanupTimer.unref();
  }

  async _cleanup() {
    const now = Date.now();
    const cutoff = now - this.retentionDays * 24 * 60 * 60 * 1000;
    let totalSize = 0;
    let deleted = 0;

    for (const item of this._index.items) {
      totalSize += item.size || 0;
    }

    // If over max size or items, remove oldest
    if (totalSize > this.maxQuarantineSize || this._index.items.length > this.maxItems) {
      const sorted = [...this._index.items].sort((a, b) => a.quarantinedAt - b.quarantinedAt);
      const toRemove = Math.ceil(this._index.items.length * 0.2);
      for (let i = 0; i < toRemove; i++) {
        await this._removeItem(sorted[i].id);
        deleted++;
      }
    }

    // Remove expired
    const expired = this._index.items.filter((i) => i.quarantinedAt < cutoff);
    for (const item of expired) {
      await this._removeItem(item.id);
      deleted++;
    }

    if (deleted > 0) {
      console.log(`[Quarantine] Cleaned up ${deleted} items`);
    }
  }

  async _removeItem(id) {
    const idx = this._index.items.findIndex((i) => i.id === id);
    if (idx >= 0) {
      const item = this._index.items[idx];
      const docPath = path.join(this.quarantineDir, "documents", item.filename);
      if (fs.existsSync(docPath)) {
        try {
          fs.unlinkSync(docPath);
        } catch (e) {
          console.error(`[Quarantine] Failed to delete ${docPath}:`, e.message);
        }
      }
      this._index.items.splice(idx, 1);
      this._saveIndex();
    }
  }

  /**
   * Quarantine a document.
   *
   * @param {Object} options
   * @param {Buffer|string} options.input - Buffer or file path
   * @param {string} options.reason - Reason for quarantine
   * @param {Object} [options.metadata] - Additional metadata
   * @returns {Promise<{id: string, path: string}>}
   */
  async quarantine(options = {}) {
    const { input, reason, metadata = {} } = options;

    if (!reason) throw new Error("Quarantine reason is required");

    const id = crypto.randomUUID();
    const filename = `${id}${path.extname(typeof input === "string" ? input : "") || ".bin"}`;
    const docPath = path.join(this.quarantineDir, "documents", filename);

    // Write document
    if (Buffer.isBuffer(input) || input instanceof Uint8Array) {
      fs.writeFileSync(docPath, input);
    } else if (typeof input === "string" && fs.existsSync(input)) {
      fs.copyFileSync(input, docPath);
    } else {
      throw new Error("Invalid input for quarantine");
    }

    const stats = fs.statSync(docPath);

    const entry = {
      id,
      filename,
      originalPath: typeof input === "string" ? input : null,
      size: stats.size,
      reason,
      metadata,
      quarantinedAt: Date.now(),
      status: "quarantined",
      reviewedAt: null,
      reviewedBy: null,
      releaseTarget: null,
    };

    this._index.items.push(entry);
    this._saveIndex();

    return { id, path: docPath };
  }

  /**
   * Release a quarantined document to a target path.
   *
   * @param {string} id
   * @param {string} targetPath
   * @param {Object} [options] - reviewedBy, etc.
   * @returns {Promise<{success: boolean, path: string}>}
   */
  async release(id, targetPath, options = {}) {
    const entry = this._index.items.find((i) => i.id === id);
    if (!entry) {
      throw new Error(`Quarantine item not found: ${id}`);
    }

    const srcPath = path.join(this.quarantineDir, "documents", entry.filename);
    if (!fs.existsSync(srcPath)) {
      throw new Error(`Quarantined file missing: ${srcPath}`);
    }

    // Ensure target directory exists
    const targetDir = path.dirname(targetPath);
    if (!fs.existsSync(targetDir)) {
      fs.mkdirSync(targetDir, { recursive: true });
    }

    fs.copyFileSync(srcPath, targetPath);

    entry.status = "released";
    entry.releasedAt = Date.now();
    entry.reviewedAt = Date.now();
    entry.reviewedBy = options.reviewedBy || "system";
    entry.releaseTarget = targetPath;
    this._saveIndex();

    return { success: true, path: targetPath };
  }

  /**
   * Permanently delete a quarantined item.
   *
   * @param {string} id
   * @returns {Promise<boolean>}
   */
  async delete(id) {
    const idx = this._index.items.findIndex((i) => i.id === id);
    if (idx < 0) return false;

    await this._removeItem(id);
    return true;
  }

  /**
   * List quarantined items.
   *
   * @param {Object} [filter] - status, reason, date range
   * @returns {Array}
   */
  list(filter = {}) {
    let items = [...this._index.items];

    if (filter.status) {
      items = items.filter((i) => i.status === filter.status);
    }
    if (filter.reason) {
      items = items.filter((i) => i.reason === filter.reason);
    }
    if (filter.since) {
      items = items.filter((i) => i.quarantinedAt >= filter.since);
    }
    if (filter.until) {
      items = items.filter((i) => i.quarantinedAt <= filter.until);
    }

    return items.sort((a, b) => b.quarantinedAt - a.quarantinedAt);
  }

  /**
   * Get quarantine statistics.
   */
  getStats() {
    const totalSize = this._index.items.reduce((s, i) => s + (i.size || 0), 0);
    const byReason = {};
    const byStatus = {};

    for (const item of this._index.items) {
      byReason[item.reason] = (byReason[item.reason] || 0) + 1;
      byStatus[item.status] = (byStatus[item.status] || 0) + 1;
    }

    return {
      totalItems: this._index.items.length,
      totalSizeBytes: totalSize,
      maxSizeBytes: this.maxQuarantineSize,
      byReason,
      byStatus,
      retentionDays: this.retentionDays,
    };
  }

  shutdown() {
    if (this._cleanupTimer) clearInterval(this._cleanupTimer);
  }
}

/**
 * Quarantine reasons enum.
 */
const QuarantineReason = {
  CORRUPTED: "corrupted",
  PASSWORD_PROTECTED: "password_protected",
  OVERSIZED: "oversized",
  UNDETECTABLE_FORMAT: "undetectable_format",
  INTEGRITY_CHECK_FAILED: "integrity_check_failed",
  DUPLICATE: "duplicate",
  INVALID_METADATA: "invalid_metadata",
  PROCESSING_FAILED: "processing_failed",
};

module.exports = {
  QuarantineManager,
  QuarantineReason,
  DEFAULT_QUARANTINE_DIR,
};
