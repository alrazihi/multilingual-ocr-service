/**
 * @fileoverview Network share / SFTP ingestion adapter.
 * Supports ingestion from SFTP servers, SMB network shares, and local network paths.
 * Provides polling-based download with retry, resumption, and duplicate detection.
 *
 * @module modules/ingestion/source-adapters/network-share
 */

const path = require("path");
const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const { ingest } = require("../../ingestion/core");
const { DuplicateDetector } = require("../../ingestion/fingerprint");
const { QuarantineManager, QuarantineReason } = require("../../ingestion/quarantine");
const { loadProfile } = require("../../ingestion/profiles");

const SFTP = require("ssh2-sftp-client");
const DEFAULT_RETRY_DELAY = 5000; // ms
const DEFAULT_MAX_RETRIES = 3;
const DEFAULT_POLL_INTERVAL = 15000; // 15s

/**
 * NetworkShareAdapter — ingests from SFTP servers or SMB network shares.
 */
class NetworkShareAdapter {
  constructor(options = {}) {
    this.host = options.host || "localhost";
    this.port = options.port || 22;
    this.user = options.user || "root";
    this.password = options.password || "";
    this.remotePath = options.remotePath || "/"; // remote base directory
    this.localCache = options.localCache || path.join(os.tmpdir(), "ocr-import-cache");
    this.profileId = options.profileId || "default";
    this.sftp = null;
    this.duplicateDetector = new DuplicateDetector({
      config: { ...require("../../ingestion/fingerprint").DEFAULT_CONFIG, perceptualHash: true },
    });
    this.quarantineManager = new QuarantineManager();
    this.profile = null;
    this._watcher = null;
    this._pending = new Map(); // remotePath -> { promise, attempts }
    this._importHistory = [];
    this._maxAttempts = options.maxAttempts || 3;
    this._running = false;
  }

  async start() {
    if (this._running) {
      console.warn("[NetworkShareAdapter] Already running");
      return this;
    }

    this.profile = await loadProfile(this.profileId);
    this._ensureLocalCache();

    try {
      await this._connectSftp();
      this._setupWatcher();
    } catch (err) {
      console.error("[NetworkShareAdapter] Failed to connect:", err.message);
      // Will retry on next cycle
    }

    this._running = true;
    this._startPollCycle();
    return this;
  }

  async stop() {
    this._running = false;
    if (this._watcher) clearInterval(this._watcher);
    if (this.sftp) {
      try {
        await this.sftp.end();
      } catch { }
    }
  }

  _ensureLocalCache() {
    if (!fs.existsSync(this.localCache)) {
      fs.mkdirSync(this.localCache, { recursive: true });
    }
  }

  async _connectSftp() {
    const config = {
      host: this.host,
      port: this.port,
      user: this.user,
      password: this.password,
    };
    this.sftp = new SFTP();
    await this.sftp.connect(config);
    console.log(`[NetworkShareAdapter] Connected to ${this.host}:${this.port}`);
  }

  _setupWatcher() {
    // Poll the remote directory every POLL_INTERVAL
    this._watcher = setInterval(() => this._pollRemote(), this.profile.pollInterval || DEFAULT_POLL_INTERVAL);
    this._watcher.unref();
    // Initial poll
    this._pollRemote();
  }

  _startPollCycle() {
    this._pollRemote();
    this._watcher = setInterval(() => this._pollRemote(), this.profile.pollInterval || DEFAULT_POLL_INTERVAL);
    this._watcher.unref();
  }

  _pollRemote() {
    if (!this._running || !this.sftp) return;

    // List remote directory entries (non-recursive)
    this.sftp.list(this.remotePath)
      .then((list) => this._processRemoteList(list))
      .catch((err) => {
        console.error("[NetworkShareAdapter] list error:", err.message);
        // retry on next cycle
      });
  }

  _processRemoteList(list) {
    if (!this._running) return;

    for (const item of list) {
      // Skip directories; process files only
      if (item.type !== "file") continue;

      const remoteFullPath = item.path;
      const localPath = path.join(this.localCache, path.basename(remoteFullPath));

      // Avoid re-processing: check if already pending
      if (this._pending.has(remoteFullPath)) continue;

      // File size check
      if (item.size && item.size > this.profile.maxFileSize) {
        console.warn(`[NetworkShareAdapter] Skipping oversized file: ${remoteFullPath} (${item.size} bytes)`);
        this._importHistory.push({
          remotePath: remoteFullPath,
          status: "skipped",
          reason: "oversized",
        });
        continue;
      }

      this._downloadAndIngest(remoteFullPath, localPath);
    }
  }

  async _downloadAndIngest(remoteFullPath, localPath) {
    const entry = { attempts: 0 };
    this._pending.set(remoteFullPath, entry);

    const maxAttempts = this._maxAttempts;

    try {
      await this.sftp.fastGet(remoteFullPath, localPath);
      entry.attempts = 0; // success resets attempts

      // Ingest the downloaded file
      const buffer = fs.readFileSync(localPath);
      const ingestResult = await ingest({ input: buffer, meta: { sourcePath: remoteFullPath } });

      // Duplicate detection
      if (this.duplicateDetector) {
        const dupResult = await this.duplicateDetector.checkAndRegister({
          buffer,
          extension: ingestResult.artifact.extension,
          docId: path.basename(remoteFullPath),
        });

        if (dupResult.isDuplicate) {
          console.log(`[NetworkShareAdapter] Duplicate from SFTP: ${remoteFullPath}`);
          // Move to duplicate folder or delete
          const dupDir = path.join(this.localCache, "duplicates");
          fs.mkdirSync(dupDir, { recursive: true });
          fs.renameSync(localPath, path.join(dupDir, path.basename(localPath)));
          this._importHistory.push({
            remotePath: remoteFullPath,
            status: "duplicate",
            fingerprint: dupResult.fingerprint.sha256,
          });
          // Clean up pending entry
          this._pending.delete(remoteFullPath);
          // Remove local copy
          try { fs.unlinkSync(localPath); } catch { }
          return;
        }
      }

      // Write audit log
      await this._writeAuditLog(remoteFullPath, ingestResult);

      // Success
      this._importHistory.push({
        remotePath: remoteFullPath,
        status: "succeeded",
        pages: ingestResult.artifact.pages.length,
        fingerprint: ingestResult.fingerprint,
      });
    } catch (err) {
      entry.attempts++;
      console.warn(`[NetworkShareAdapter] Attempt ${entry.attempts}/${this._maxAttempts} failed for ${remoteFullPath}:`, err.message);

      // If password-protected PDF detected
      if (err.quarantine) {
        const reason = err.quarantine.reason;
        // Quarantine via moving from local cache
        const quarantineDest = path.join(this.quarantineManager.quarantineDir, "documents", path.basename(localPath) + ".quar");
        if (fs.existsSync(localPath)) {
          fs.writeFileSync(quarantineDest, fs.readFileSync(localPath));
          try { fs.unlinkSync(localPath); } catch { }
        }
        this._importHistory.push({
          remotePath: remoteFullPath,
          status: "quarantined",
          reason,
        });
      } else if (entry.attempts >= maxAttempts) {
        // Permanent failure: move to error folder
        const errorDir = path.join(this.localCache, "errors");
        fs.mkdirSync(errorDir, { recursive: true });
        try {
          const errPath = path.join(errorDir, path.basename(localPath));
          fs.renameSync(localPath, errPath);
        } catch { }
        this._importHistory.push({
          remotePath: remoteFullPath,
          status: "failed",
          reason: err.message || "unknown",
        });
      }
    } finally {
      this._pending.delete(remoteFullPath);
    }
  }

  _writeAuditLog(remoteFullPath, ingestResult) {
    const logDir = path.join(this.localCache, ".ingest-audit");
    if (!fs.existsSync(logDir)) {
      fs.mkdirSync(logDir, { recursive: true });
    }
    const logEntry = {
      timestamp: new Date().toISOString(),
      source: "sftp",
      remotePath: remoteFullPath,
      format: ingestResult.artifact.extension,
      fingerprint: ingestResult.fingerprint,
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
   * Restore state from a saved checkpoint (for crash recovery).
   * @param {Object} state - { pending: { remotePath, attempts }, history: [{ remotePath, status }] }
   */
  restoreState(state) {
    if (state.pending) {
      for (const [remotePath, info] of Object.entries(state.pending)) {
        if (this.sftp) {
          try {
            const localPath = path.join(this.localCache, path.basename(remotePath));
            this._pending.set(remotePath, { attempts: info.attempts });
            // Re-queue by re-downloading
            setImmediate(() => this._downloadAndIngest(remotePath, localPath));
          } catch { }
        }
      }
    }
    if (state.history) {
      this._importHistory = state.history;
    }
  }
};

/**
 * Legacy export.
 */

module.exports = { NetworkShareAdapter };
