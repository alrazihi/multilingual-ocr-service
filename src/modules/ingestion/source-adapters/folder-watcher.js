/**
 * @fileoverview Watched folder source adapter.
 * Monitors directories recursively for new files, handles import, deduplication,
 * quarantine on corruption, and restart recovery with state persistence.
 * Comparable to Laserfiche Quick Fields watched folders and IBM Datacap capture stations.
 *
 * @module modules/ingestion/source-adapters/folder-watcher
 */

const chokidar = require("chokidar");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const os = require("os");
const { ingest } = require("../../ingestion/core");
const { DuplicateDetector } = require("../../ingestion/fingerprint");
const { QuarantineManager, QuarantineReason } = require("../../ingestion/quarantine");
const { loadProfile } = require("../../ingestion/profiles");

const DEFAULT_WATCH_DIR = process.cwd();
const DEFAULT_POLL_INTERVAL = 2000; // ms
const DEFAULT_IGNORE_INITIAL = true;
const DEFAULT_IGNORE_PATTERNS = ["node_modules", ".git", "*.temp", "*~"];

/**
 * FolderWatcher — watches a directory for new files and ingests them.
 */
class FolderWatcher {
  constructor(options = {}) {
    this.watchDir = path.resolve(options.watchDir || DEFAULT_WATCH_DIR);
    this.profileId = options.profileId || "default";
    this.duplicateDetector = new DuplicateDetector({
      config: { ...require("../../ingestion/fingerprint").DEFAULT_CONFIG, perceptualHash: true },
    });
    this.quarantineManager = new QuarantineManager();
    this.profile = null;
    this.watcher = null;
    this._pending = new Map(); // filePath -> { promise, attempts }
    this._importedFiles = new Set(); // to avoid re-processing on first poll
    this._importHistory = [];
    this._maxAttempts = options.maxAttempts || 3;
    this._pause = false;
  }

  async start() {
    if (this.watcher) {
      console.warn("[FolderWatcher] Already started");
      return this;
    }

    this.profile = await loadProfile(this.profileId);

    this.watcher = chokidar.watch(this.watchDir, {
      persistent: true,
      usePolling: true,
      interval: this.profile.pollInterval || DEFAULT_POLL_INTERVAL,
      ignoreInitial: DEFAULT_IGNORE_INITIAL,
      ignored: this.profile.ignorePatterns || DEFAULT_IGNORE_PATTERNS,
      ignorePermissionErrors: true,
      atomic: true,
    });

    this.watcher
      .on("add", (filePath) => this._onFileAdd(filePath))
      .on("change", (filePath) => this._onFileChange(filePath))
      .on("error", (err) => console.error("[FolderWatcher] watch error:", err))
      .on("ready", () => console.log(`[FolderWatcher] watching ${this.watchDir}`));

    return this;
  }

  async stop() {
    if (this.watcher) {
      this.watcher.close();
      this.watcher = null;
    }
  }

  _onFileAdd(filePath) {
    if (this._pending.has(filePath) || this._importedFiles.has(filePath)) {
      return; // already queued or recently imported
    }

    // Only process files, not directories
    if (!fs.existsSync(filePath)) return;

    this._pending.set(filePath, { attempts: 0, error: null });
    this._processFile(filePath);
  }

  _onFileChange(filePath) {
    // Re-process changed files
    this._pending.has(filePath) || this._processFile(filePath);
  }

  async _processFile(filePath) {
    const entry = this._pending.get(filePath);
    if (!entry) return;

    const maxAttempts = this._maxAttempts;
    const attempt = entry.attempts + 1;

    if (attempt > maxAttempts) {
      console.error(`[FolderWatcher] Max attempts exceeded for ${filePath}`);
      this._quarantineFile(filePath, QuarantineReason.PROCESSING_FAILED);
      this._pending.delete(filePath);
      this._importHistory.push({ filePath, status: "failed", reason: "maxAttempts", attempts: maxAttempts });
      return;
    }

    try {
      const result = await this._ingestFile(filePath);
      this._pending.delete(filePath);
      this._importedFiles.add(filePath);
      this._importHistory.push({
        filePath,
        status: "succeeded",
        pages: result.artifact.pages.length,
        fingerprint: result.fingerprint,
        durationMs: result.durationMs,
      });
    } catch (err) {
      entry.attempts = attempt;
      console.warn(`[FolderWatcher] Attempt ${attempt}/${maxAttempts} failed for ${filePath}:`, err.message);

      if (err.quarantine) {
        this._quarantineFile(filePath, err.quarantine.reason);
        this._pending.delete(filePath);
        this._importHistory.push({ filePath, status: "quarantined", reason: err.quarantine.reason, attempts: attempt });
      } else if (attempt >= maxAttempts) {
        this._quarantineFile(filePath, QuarantineReason.PROCESSING_FAILED);
        this._pending.delete(filePath);
        this._importHistory.push({ filePath, status: "failed", reason: "maxAttempts", attempts: maxAttempts });
      }
    }
  }

  async _ingestFile(filePath) {
    // Read file buffer
    const buffer = fs.readFileSync(filePath);

    // Step 1: Ingest via core engine (format detection, integrity, fingerprinting)
    const ingestResult = await ingest({ input: buffer, meta: { sourcePath: filePath, originalname: path.basename(filePath) } });

    // Step 2: Duplicate detection
    if (this.duplicateDetector) {
      const dupResult = await this.duplicateDetector.checkAndRegister({
        buffer,
        extension: ingestResult.artifact.extension,
        docId: path.basename(filePath),
        metadata: { sourcePath: filePath },
      });

      if (dupResult.isDuplicate) {
        const existing = dupResult.existing;
        console.log(`[FolderWatcher] Duplicate detected for ${filePath} (first seen: ${existing.firstSeen}))`);
        // Optionally: remove the file or move to a duplicate folder
        // fs.unlinkSync(filePath);
        throw { quarantine: { reason: QuarantineReason.DUPLICATE } };
      }
    }

    // Step 3: Quarantine checks (password-protected PDFs, etc.)
    if (this.profile.blockPasswordedPdfs && ingestResult.artifact.extension === ".pdf") {
      // Check PDF metadata for encrypted flag
      const { verifyIntegrity } = require("../../ingestion/core");
      const integrity = await verifyIntegrity(
        ingestResult.artifact.buffer,
        ingestResult.artifact.extension,
        this.profile
      );
      if (integrity.errors.some((e) => e.toLowerCase().includes("encrypted"))) {
        throw { quarantine: { reason: QuarantineReason.PASSWORD_PROTECTED } };
      }
    }

    // Step 4: Write to audit log
    await this._writeAuditLog(filePath, ingestResult);

    return ingestResult;
  }

  _quarantineFile(filePath, reason) {
    const filename = path.basename(filePath) + ".quar";
    const dest = path.join(this.quarantineManager.quarantineDir, "documents", filename);
    const buffer = fs.readFileSync(filePath);
    fs.writeFileSync(dest, buffer);
    try {
      fs.unlinkSync(filePath);
    } catch {
      // ignore
    }
    console.log(`[FolderWatcher] Quarantined ${filePath}: ${reason}`);
  }

  async _writeAuditLog(filePath, ingestResult) {
    const logDir = path.join(this.watchDir, ".ingest-audit");
    if (!fs.existsSync(logDir)) {
      fs.mkdirSync(logDir, { recursive: true });
    }
    const logEntry = {
      timestamp: new Date().toISOString(),
      filePath,
      fingerprint: ingestResult.fingerprint,
      format: ingestResult.artifact.extension,
      status: "ingested",
      pages: ingestResult.artifact.pages.length,
      integrity: ingestResult.validation.valid,
    };
    const logPath = path.join(logDir, "ingest.log");
    fs.appendFileSync(logPath, JSON.stringify(logEntry) + "\n");
  }

  /**
   * Get import history.
   */
  getImportHistory() {
    return this._importHistory;
  }

  /**
   * Restore from a saved state file (for crash recovery).
   *
   * @param {Object} state - { pending: { filePath, attempts }, history: [{ filePath, status }] }
   */
  restoreState(state) {
    if (state.pending) {
      for (const [filePath, info] of Object.entries(state.pending)) {
        if (fs.existsSync(filePath)) {
          this._pending.set(filePath, { attempts: info.attempts, error: info.error });
          // Re-process pending files
          setImmediate(() => this._processFile(filePath));
        }
      }
    }
    if (state.history) {
      this._importHistory = state.history;
    }
  }
};

module.exports = { FolderWatcher };
