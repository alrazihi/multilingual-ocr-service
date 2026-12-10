/**
 * @fileoverview Restart recovery and state persistence for ingestion pipelines.
 * Saves progress checkpoints and restores interrupted folder imports on restart.
 * Ensures no silent document loss — every document is accounted for.
 *
 * @module modules/ingestion/restore-state
 */

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const DEFAULT_STATE_DIR = path.join(process.cwd(), ".ingest-state");
const DEFAULT_STATE_FILE = "ingest-state.json";

class StateManager {
  constructor(options = {}) {
    this.stateDir = options.stateDir || DEFAULT_STATE_DIR;
    this.stateFile = options.stateFile || DEFAULT_STATE_FILE;
    this.maxAgeMs = options.maxAgeMs || 7 * 24 * 60 * 60 * 1000; // 7 days
    this._statePath = path.join(this.stateDir, this.stateFile);

    if (!fs.existsSync(this.stateDir)) {
      fs.mkdirSync(this.stateDir, { recursive: true });
    }
  }

  /**
   * Save ingestion state to disk.
   *
   * @param {Object} state - { pipelineId, startedAt, pendingFiles: Array<{path, attempts, error}>, processedFiles: Array<{path, fingerprint, status, timestamp}> }
   */
  save(state) {
    const data = {
      ...state,
      savedAt: new Date().toISOString(),
      version: 1,
    };
    try {
      fs.writeFileSync(this._statePath, JSON.stringify(data, null, 2));
    } catch (err) {
      console.error("[StateManager] save failed:", err.message);
    }
  }

  /**
   * Load state from disk.
   * @returns {Object|null}
   */
  load() {
    if (!fs.existsSync(this._statePath)) return null;
    try {
      return JSON.parse(fs.readFileSync(this._statePath, "utf-8"));
    } catch {
      return null;
    }
  }

  /**
   * Clear saved state.
   */
  clear() {
    if (fs.existsSync(this._statePath)) {
      try { fs.unlinkSync(this._statePath); } catch { }
    }
  }

  /**
   * Check if state is stale (older than maxAgeMs).
   */
  isStale(state) {
    if (!state || !state.startedAt) return true;
    return Date.now() - new Date(state.startedAt).getTime() > this.maxAgeMs;
  }

  /**
   * Get state file path.
   */
  getStatePath() {
    return this._statePath;
  }
}

/**
 * RecoveryManager — restores interrupted folder imports on restart.
 */
class RecoveryManager {
  constructor(options = {}) {
    this.stateManager = new StateManager(options.state);
    this.pipeline = null; // set via setPipeline
  }

  setPipeline(pipeline) {
    this.pipeline = pipeline;
  }

  /**
   * Start a new ingestion session and record its state.
   */
  async startSession(pipelineId, folderPath) {
    const state = {
      pipelineId,
      folderPath,
      startedAt: new Date().toISOString(),
      pendingFiles: [],
      processedFiles: [],
      lastProcessedFile: null,
    };
    this.stateManager.save(state);
    return state;
  }

  /**
   * Record a file being processed.
   */
  async recordProcessing(filePath, attempts = 0) {
    const state = this.stateManager.load();
    if (!state) return;
    state.pendingFiles.push({
      path: filePath,
      attempts,
      startedAt: new Date().toISOString(),
    });
    this.stateManager.save(state);
  }

  /**
   * Record a file as completed.
   */
  async recordCompleted(filePath, result) {
    const state = this.stateManager.load();
    if (!state) return;

    // Remove from pending
    state.pendingFiles = state.pendingFiles.filter((f) => f.path !== filePath);

    // Add to processed
    state.processedFiles.push({
      path: filePath,
      fingerprint: result?.fingerprint || null,
      status: result?.isDuplicate ? "duplicate" : "succeeded",
      completedAt: new Date().toISOString(),
    });
    state.lastProcessedFile = filePath;

    this.stateManager.save(state);
  }

  /**
   * Record a file as failed.
   */
  async recordFailed(filePath, error) {
    const state = this.stateManager.load();
    if (!state) return;
    state.pendingFiles = state.pendingFiles.filter((f) => f.path !== filePath);
    state.processedFiles.push({
      path: filePath,
      status: "failed",
      error: error?.message || String(error),
      completedAt: new Date().toISOString(),
    });
    state.lastProcessedFile = filePath;
    this.stateManager.save(state);
  }

  /**
   * Resume an interrupted session.
   * Returns the list of files that need to be reprocessed.
   *
   * @param {string} pipelineId
   * @returns {Promise<{resumed: boolean, files: Array<{path, attempts}>, state: Object}>}
   */
  async resume(pipelineId) {
    const state = this.stateManager.load();
    if (!state) {
      return { resumed: false, files: [], state: null };
    }

    if (state.pipelineId !== pipelineId) {
      return { resumed: false, files: [], state };
    }

    const pendingFiles = state.pendingFiles.map((f) => f.path);

    // Also include failed files with attempts < maxAttempts for retry
    const maxRetries = 3;
    const retryFiles = state.processedFiles
      .filter((f) => f.status === "failed" && (f.attempts || 0) < maxRetries)
      .map((f) => f.path);

    const allFiles = [...new Set([...pendingFiles, ...retryFiles])];

    if (allFiles.length === 0) {
      return { resumed: false, files: [], state };
    }

    console.log(`[RecoveryManager] Resuming ${pipelineId}: ${allFiles.length} files to reprocess`);

    return { resumed: true, files: allFiles, state };
  }

  /**
   * Mark session as complete and clear state.
   */
  async complete(pipelineId) {
    const state = this.stateManager.load();
    if (state && state.pipelineId === pipelineId) {
      this.stateManager.clear();
      console.log(`[RecoveryManager] Session ${pipelineId} completed, state cleared`);
    }
  }

  /**
   * Get statistics about pending/failed work.
   */
  getStats() {
    const state = this.stateManager.load();
    if (!state) return { pending: 0, processed: 0, failed: 0 };

    const pending = state.pendingFiles.length;
    const processed = state.processedFiles.filter((f) => f.status === "succeeded").length;
    const failed = state.processedFiles.filter((f) => f.status === "failed").length;
    const duplicates = state.processedFiles.filter((f) => f.status === "duplicate").length;

    return { pending, processed, failed, duplicates };
  }
};

/**
 * Legacy exports.
 */

module.exports = { RecoveryManager, StateManager, DEFAULT_STATE_DIR, DEFAULT_STATE_FILE };
