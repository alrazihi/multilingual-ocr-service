/**
 * @fileoverview Ingestion audit logging with JSON structured logs.
 * Records all ingestion events for traceability and compliance.
 * Supports persistence to file and in-memory queries.
 *
 * @module modules/ingestion/audit
 */

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

/**
 * Audit entry schema.
 */
class AuditEntry {
  constructor(data = {}) {
    this.id = data.id || crypto.randomUUID();
    this.timestamp = data.timestamp || new Date().toISOString();
    this.source = data.source || "ingestion";
    this.sourcePath = data.sourcePath || null;
    this.status = data.status || "ingested"; // ingested|duplicate|quarantined|failed|low-quality
    this.fingerprint = data.fingerprint || null;
    this.format = data.format || null;
    this.pages = data.pages || 0;
    this.pageCount = data.pageCount || 0;
    this.metadata = data.metadata || {};
    this.error = data.error || null;
    this.durationMs = data.durationMs || 0;
  }

  toJSON() {
    return {
      id: this.id,
      timestamp: this.timestamp,
      source: this.source,
      sourcePath: this.sourcePath,
      status: this.status,
      fingerprint: this.fingerprint,
      format: this.format,
      pages: this.pages,
      pageCount: this.pageCount,
      metadata: this.metadata,
      error: this.error,
      durationMs: this.durationMs,
    };
  }
}

class AuditLogger {
  constructor(options = {}) {
    this.logPath = options.logPath || path.join(process.cwd(), ".ingest-audit", "ingest.log");
    this._entries = [];
    this._maxCachedEntries = options.maxCachedEntries || 10000;
    this._flushIntervalMs = options.flushIntervalMs || 5000;
    this._pendingBuffer = [];
    this._flushTimer = null;

    const logDir = path.dirname(this.logPath);
    if (!fs.existsSync(logDir)) {
      fs.mkdirSync(logDir, { recursive: true });
    }

    this._startFlushTimer();
  }

  _startFlushTimer() {
    this._flushTimer = setInterval(() => this._flushPending(), this._flushIntervalMs);
    this._flushTimer.unref();
  }

  _flushPending() {
    if (this._pendingBuffer.length === 0) return;

    const lines = this._pendingBuffer.map((e) => JSON.stringify(e.toJSON())).join("\n") + "\n";
    try {
      fs.appendFileSync(this.logPath, lines);
    } catch (err) {
      console.error("[AuditLogger] flush failed:", err.message);
    }
    this._pendingBuffer = [];
  }

  /**
   * Log an audit entry.
   * @param {Object} data
   */
  log(data) {
    const entry = new AuditEntry(data);
    this._entries.push(entry);
    if (this._entries.length > this._maxCachedEntries) {
      this._entries.shift();
    }
    this._pendingBuffer.push(entry);
    if (this._pendingBuffer.length > 100) {
      this._flushPending();
    }
    return entry;
  }

  /**
   * Query audit entries.
   * @param {Object} filter - { status, source, since, until, fingerprint }
   * @returns {Array<AuditEntry>}
   */
  query(filter = {}) {
    let results = this._entries;

    if (filter.status) {
      results = results.filter((e) => e.status === filter.status);
    }
    if (filter.source) {
      results = results.filter((e) => e.source === filter.source);
    }
    if (filter.since) {
      const since = new Date(filter.since).getTime();
      results = results.filter((e) => new Date(e.timestamp).getTime() >= since);
    }
    if (filter.until) {
      const until = new Date(filter.until).getTime();
      results = results.filter((e) => new Date(e.timestamp).getTime() <= until);
    }
    if (filter.fingerprint) {
      results = results.filter((e) => e.fingerprint === filter.fingerprint);
    }

    return results;
  }

  /**
   * Get audit statistics.
   */
  getStats() {
    const statuses = {};
    const formats = {};
    for (const e of this._entries) {
      statuses[e.status] = (statuses[e.status] || 0) + 1;
      if (e.format) formats[e.format] = (formats[e.format] || 0) + 1;
    }
    return {
      totalEntries: this._entries.length,
      statuses,
      formats,
      logPath: this.logPath,
    };
  }

  /**
   * Read persisted log file.
   */
  readFromDisk() {
    if (!fs.existsSync(this.logPath)) return [];
    const lines = fs.readFileSync(this.logPath, "utf-8").trim().split("\n");
    return lines
      .filter((l) => l.length > 0)
      .map((l) => {
        try {
          return JSON.parse(l);
        } catch {
          return null;
        }
      })
      .filter(Boolean);
  }

  shutdown() {
    if (this._flushTimer) clearInterval(this._flushTimer);
    this._flushPending();
  }
}

module.exports = { AuditLogger, AuditEntry };
