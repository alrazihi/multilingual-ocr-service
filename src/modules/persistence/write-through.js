/**
 * Write-through persistence boundary for mutation requests.
 *
 * Before the HTTP response is sent, the current in-memory state is durably
 * persisted to SQLite via a single transaction (saveAll). If persistence
 * fails, the operation does not claim durable success: a 500 error is
 * returned and the response body does not contain the success payload.
 *
 * Design guarantees:
 * - saveAll runs synchronously (node:sqlite DatabaseSync) before the
 *   HTTP response body is transmitted. Since Node is single-threaded and
 *   saveAll contains no await points, no domain mutation can interleave.
 * - If persist() rejects, the response is a 500 and the success payload
 *   is not sent. The caller (HTTP handler) may have mutated state,
 *   but durable success is only claimed after persistence completes.
 * - Read requests (GET) do NOT trigger a persistence flush; only POST/PUT/PATCH/DELETE are durable.
 * - The saveLock prevents overlapping saveAll calls from concurrent requests.
 */
const { NullPersistenceManager } = require("./index");

/**
 * Patch res.send so that flush() runs synchronously before the original
 * response transmission. On flush() success, the original send proceeds.
 * On flush() failure, respond 500 and do not send the original payload.
 *
 * Express details: res.json() and res.status() eventually call res.send().
 * To prevent the 500 response from going through the same patched send
 * (which could recurse into flush), we use a per-response guard flag.
 *
 * @param {Object} res - Express response object
 * @param {Function} flush - synchronous function that may throw
 */
function installDurableResponse(res, flush) {
  const originalSend = res.send;
  const originalJson = res.json;
  if (typeof originalSend !== "function") return;

  res.send = function (...args) {
    // Guard: if this response was already marked as error (persistence failure), pass through
    if (res.__durabilityError) {
      // Restore default behavior for error responses
      return originalSend.apply(this, args);
    }

    try {
      flush();
    } catch (err) {
      res.__durabilityError = true;
      try {
        // Use original json to avoid recursion issues
        res.status(500);
        // Send error via originalSend directly
        return originalSend.call(res, JSON.stringify({ error: "Persistence failed", details: err.message }));
      } catch (e) {
        console.error("Failed to send persistence error response:", e.message);
      }
      return; // do not call originalSend with success payload
    }
    // Flush succeeded: forward to original send (which may be res.json etc.)
    return originalSend.apply(this, args);
  };

  if (typeof originalJson === "function") {
    res.json = function (...args) {
      if (res.__durabilityError) {
        return originalJson.apply(this, args);
      }
      // res.json internally calls res.send; let the above patch handle durability
      return originalJson.apply(this, args);
    };
  }
}

/**
 * Persistence boundary that owns references to the four domain singletons
 * and the persistence manager. Provides a flush() method and response patching.
 * All domain mutations are synchronous; flush is synchronous;
 * Node single-threaded guarantees no interleaving.
 */
class PersistenceBoundary {
  constructor({ persistenceManager, repository, workflow, correctionStore, auditTrail }) {
    this.pm = persistenceManager;
    this.repository = repository;
    this.workflow = workflow;
    this.correctionStore = correctionStore;
    this.auditTrail = auditTrail;
    // Track whether persistence is SQLite-backed vs Null (no-op)
    this.isSQLite = !!persistenceManager && !(persistenceManager instanceof NullPersistenceManager);
    if (this.isSQLite) {
      this.saveLock = false; // will be managed per flush
    }
  }

  /**
   * Flush the current state to SQLite. Synchronous; throws on failure.
   * Because saveAll wraps all components in a single transaction, the flush
   * is atomic — either all four subsystems are persisted or none are.
   */
  flush() {
    if (!this.isSQLite) return;
    if (this.saveLock) throw new Error("Persistence already in progress");
    this.saveLock = true;
    try {
      this.pm.saveAll({
        repository: this.repository,
        workflow: this.workflow,
        correctionStore: this.correctionStore,
        auditTrail: this.auditTrail,
      });
    } finally {
      this.saveLock = false;
    }
  }

  /**
   * Install durable-response patching on the given Express response object.
   * Only mutation HTTP methods (POST, PUT, PATCH, DELETE) are wired; GET/HEAD
   * pass through unmodified. When flush() succeeds, the original res.send proceeds.
   * When flush() throws, a 500 is sent and the success payload is suppressed.
   *
   * @param {Object} res - Express response object
   * @param {Object} req - Express request object
   */
  applyToResponse(res, req) {
    if (!this.isSQLite) return;
    const mutationMethods = ["POST", "PUT", "PATCH", "DELETE"];
    if (!mutationMethods.includes(req.method)) return;
    installDurableResponse(res, () => this.flush());
  }
}

/**
 * Express middleware that installs durable-response patching for mutation
 * requests when persistence is enabled. For read requests, no patching occurs.
 *
 * @param {Object} opts
 * @param {Object} opts.persistenceManager - the manager to use
 * @param {Object} opts.repository - document repository singleton
 * @param {Object} opts.workflow - workflow engine singleton
 * @param {Object} opts.correctionStore - correction store singleton
 * @param {Object} opts.auditTrail - audit trail singleton
 * @returns {Function} middleware (req, res, next) => void
 */
function createWriteThroughMiddleware({
  persistenceManager,
  repository,
  workflow,
  correctionStore,
  auditTrail,
}) {
  const boundary = new PersistenceBoundary({
    persistenceManager,
    repository,
    workflow,
    correctionStore,
    auditTrail,
  });

  return function durableMiddleware(req, res, next) {
    boundary.applyToResponse(res, req);
    next();
  };
}

module.exports = {
  installDurableResponse,
  createWriteThroughMiddleware,
  PersistenceBoundary,
};
