/**
 * PostgreSQL durable response boundary (Phase 4C.1 Gate 4).
 *
 * Replaces the SQLite write-through (which patches only res.send/res.json and
 * cannot roll back in-memory state) for PostgreSQL mode. Guarantees:
 *
 *  1. No success bytes are sent before the single-tenant PostgreSQL COMMIT.
 *     res.send / res.json (via send) / res.end / res.write / res.writeHead are
 *     ALL gated through one flush promise — direct res.end() cannot bypass.
 *  2. A failed/conflicting flush restores the pre-request snapshot, so a
 *     rejected mutation can never linger in memory and persist later.
 *  3. COMMIT ambiguity is reconciled through the durable operations record
 *     (never by blind retry, never by res.writableEnded heuristics).
 *  4. Idempotent retries (Idempotency-Key) replay the stored response and
 *     discard the re-executed in-memory mutation; key reuse with a different
 *     payload/actor is a 409.
 *  5. Mutation requests are serialized process-wide (async mutex) from
 *     snapshot to flush, which makes snapshot-restore sound. Cross-process
 *     safety comes from database constraints + optimistic row versions in
 *     the adapter — never from this mutex.
 *
 * Streaming mutation endpoints are not present in the current route surface;
 * write()/writeHead() are held until the flush resolves (bytes suppressed on
 * failure) so they cannot bypass durability either.
 */
const crypto = require("crypto");
const { serializeSingletons, restorePlainState, diffStates, stableStringify } = require("./serialize");
const { redactSecrets } = require("./config");

class AsyncMutex {
  constructor() {
    this._locked = false;
    this._queue = [];
  }
  acquire() {
    return new Promise((resolve) => {
      if (!this._locked) {
        this._locked = true;
        resolve();
      } else {
        this._queue.push(resolve);
      }
    });
  }
  release() {
    const next = this._queue.shift();
    if (next) next();
    else this._locked = false;
  }
}

function actorIdOf(req) {
  if (req.user && req.user.apiKey) {
    return `apikey:${crypto.createHash("sha256").update(String(req.user.apiKey)).digest("hex")}`;
  }
  if (req.user && req.user.sub) return `user:${req.user.sub}`;
  return `anonymous:${req.authSource || "unknown"}`;
}

function fingerprintOf(req) {
  const body = req.body === undefined ? null : req.body;
  return crypto.createHash("sha256")
    .update(`${req.method}\n${req.originalUrl || req.url}\n${stableStringify(body)}`)
    .digest("hex");
}

function bodyToText(body) {
  if (body === undefined || body === null) return "";
  if (Buffer.isBuffer(body)) return body.toString("utf8");
  if (typeof body === "string") return body;
  return JSON.stringify(body);
}

const MUTATION_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

function createPostgresDurableMiddleware({
  manager,
  repository,
  workflow,
  correctionStore,
  auditTrail,
  readyPromise = null,
  logger = console,
}) {
  const singletons = { repository, workflow, correctionStore, auditTrail };
  const mutex = new AsyncMutex();

  async function awaitReady(res) {
    if (!readyPromise) return true;
    try {
      await readyPromise;
      return true;
    } catch (err) {
      logger.error?.(`[postgres-durable] persistence not ready: ${redactSecrets(err && err.message)}`);
      if (!res.headersSent && !res.writableEnded) {
        res.statusCode = 503;
        try { res.setHeader("Content-Type", "application/json"); } catch (e) { /* ignore */ }
        res.end(JSON.stringify({ error: "Persistence unavailable" }));
      }
      return false;
    }
  }

  return async function postgresDurableMiddleware(req, res, next) {
    // Idempotency-Key validation happens before any handler runs.
    const idempotencyKey = req.headers ? req.headers["idempotency-key"] : undefined;
    if (idempotencyKey !== undefined &&
        (typeof idempotencyKey !== "string" || idempotencyKey.length === 0 || idempotencyKey.length > 255)) {
      return res.status(400).json({ error: "Invalid Idempotency-Key" });
    }

    if (!MUTATION_METHODS.has(req.method)) {
      const ready = await awaitReady(res);
      if (!ready) return;
      await mutex.acquire();
      let released = false;
      const release = () => { if (!released) { released = true; mutex.release(); } };
      res.once("finish", release);
      res.once("close", release);
      return next();
    }

    await mutex.acquire();
    let mutexReleased = false;
    const releaseMutex = () => {
      if (!mutexReleased) { mutexReleased = true; mutex.release(); }
    };

    const ready = await awaitReady(res);
    if (!ready) { releaseMutex(); return; }

    let snapshot;
    try {
      snapshot = serializeSingletons(singletons);
    } catch (err) {
      logger.error?.(`[postgres-durable] snapshot failed: ${redactSecrets(err && err.message)}`);
      if (!res.headersSent && !res.writableEnded) {
        res.statusCode = 500;
        res.setHeader("Content-Type", "application/json");
        res.end(JSON.stringify({ error: "Persistence failed" }));
      }
      releaseMutex();
      return;
    }

    let flushPromise = null;
    let flushOutcome = null;
    let delivering = false;
    let capturedStatus = null;
    let capturedBody = null;
    let afterStateForReconcile = null;

    const restoreSnapshot = () => {
      try {
        restorePlainState(snapshot, singletons);
      } catch (err) {
        logger.error?.(`[postgres-durable] snapshot restore failed: ${redactSecrets(err && err.message)}`);
      }
    };

    const sendTerminalJson = (status, obj) => {
      if (res.headersSent || res.writableEnded) return;
      res.statusCode = status;
      try { res.setHeader("Content-Type", "application/json"); } catch (e) { /* ignore */ }
      origEnd.call(res, JSON.stringify(obj));
    };

    async function runFlush() {
      let tenantId = req.tenantId || null;
      try {
        const after = serializeSingletons(singletons);
        afterStateForReconcile = after;
        const diff = diffStates(snapshot, after);

        if (diff.tenants.size === 0 && diff.orphans.length === 0 && diff.unattributableAudit.length === 0) {
          if (!idempotencyKey) return { outcome: "committed" };
          if (!tenantId) {
            return { outcome: "failed" };
          }
          const operation = {
            key: idempotencyKey,
            actorId: actorIdOf(req),
            fingerprint: fingerprintOf(req),
            responseStatus: capturedStatus || res.statusCode || 200,
            responseBody: capturedBody,
          };
          await manager.recordOperationOnly({ tenantId, operation });
          return { outcome: "committed" };
        }

        if (diff.tenants.size > 1) {
          logger.error?.("[postgres-durable] multi-tenant mutation rejected (prohibited in Phase 4C.1)");
          restoreSnapshot();
          return { outcome: "failed" };
        }
        if (diff.orphans.length > 0 || diff.unattributableAudit.length > 0) {
          logger.error?.(`[postgres-durable] unattributable mutation rejected: orphans=${diff.orphans.join(",")} unattributableAudit=${diff.unattributableAudit.join(",")}`);
          restoreSnapshot();
          return { outcome: "failed" };
        }

        tenantId = [...diff.tenants][0];
        if (req.tenantId && req.tenantId !== tenantId) {
          logger.error?.(`[postgres-durable] tenant mismatch: auth=${req.tenantId} diff=${tenantId}`);
          restoreSnapshot();
          return { outcome: "conflict" };
        }

        const operation = idempotencyKey ? {
          key: idempotencyKey,
          actorId: actorIdOf(req),
          fingerprint: fingerprintOf(req),
          responseStatus: capturedStatus || res.statusCode || 200,
          responseBody: capturedBody,
        } : null;

        await manager.persistTenantSlice({ tenantId, diff, before: snapshot, after, operation });
        return { outcome: "committed" };
      } catch (err) {
        if (err && err.isOperationReplay) {
          restoreSnapshot();
          return { outcome: "replay", status: err.responseStatus, body: err.responseBody };
        }
        const kind = err && err.kind;
        if (kind === "conflict") {
          restoreSnapshot();
          try { await manager.loadAll(singletons); } catch (e) {
            logger.error?.(`[postgres-durable] post-conflict reload failed: ${redactSecrets(e && e.message)}`);
          }
          return { outcome: "conflict" };
        }
        if (kind === "ambiguous_commit" && idempotencyKey && tenantId) {
          try {
            const found = await manager.findOperation(tenantId, idempotencyKey);
            if (found &&
                found.request_fingerprint === fingerprintOf(req) &&
                found.actor_id === actorIdOf(req)) {
              await manager.refreshTenantVersions(tenantId);
              if (afterStateForReconcile) manager.noteCommittedSlice(tenantId, snapshot, afterStateForReconcile);
              return { outcome: "committed" };
            }
            if (found) {
              restoreSnapshot();
              return { outcome: "conflict" };
            }
          } catch (e2) {
            logger.error?.(`[postgres-durable] ambiguous-commit reconciliation failed: ${redactSecrets(e2 && e2.message)}`);
          }
          restoreSnapshot();
          return { outcome: "failed" };
        }
        logger.error?.(`[postgres-durable] flush failed (${kind || "unknown"}): ${redactSecrets(err && err.message)}`);
        restoreSnapshot();
        return { outcome: "failed" };
      }
    }

    function ensureFlush() {
      if (!flushPromise) {
        // Registered before any deliver() handler, so flushOutcome is set
        // before delivery begins.
        flushPromise = runFlush().then((r) => { flushOutcome = r.outcome; return r; });
      }
      return flushPromise;
    }

    function deliver(result, sendOriginal) {
      // While delivering, Node internals (_implicitHeader -> this.writeHead(),
      // OutgoingMessage.end -> this.write()) re-enter the patched methods.
      // They MUST pass through synchronously to the originals, otherwise the
      // implicit header is deferred and only the body reaches the socket.
      delivering = true;
      try {
        if (result.outcome === "committed") {
          sendOriginal();
        } else if (result.outcome === "replay") {
          if (!res.headersSent && !res.writableEnded) {
            res.statusCode = result.status;
            callOriginalSend([result.body ?? ""]);
          }
        } else if (result.outcome === "conflict") {
          sendTerminalJson(409, { error: "Conflict" });
        } else {
          sendTerminalJson(500, { error: "Persistence failed" });
        }
      } catch (e) {
        // Client disconnected mid-delivery (or socket torn down): the COMMIT
        // outcome is already durable; a failed final write must never crash
        // the process via an unhandled rejection in the gate chain.
        logger.error?.(`[postgres-durable] delivery to client failed after ${result.outcome}: ${redactSecrets(e && e.message)}`);
      } finally {
        delivering = false;
      }
      releaseMutex();
    }

    const origSend = res.send;
    const origEnd = res.end;
    const origWrite = res.write;
    const origWriteHead = res.writeHead;
    // Express's res.send() internally calls res.end(). When the ORIGINAL send
    // runs (inside deliver), the patched end must pass through synchronously
    // instead of gating a second time (which would double-deliver).
    let inOriginalSend = false;
    const callOriginalSend = (args) => {
      inOriginalSend = true;
      try { return origSend.apply(res, args); }
      finally { inOriginalSend = false; }
    };

    res.send = function (body, ...rest) {
      if (capturedStatus === null) {
        capturedStatus = res.statusCode;
        capturedBody = bodyToText(body);
      }
      ensureFlush().then((result) => deliver(result, () => callOriginalSend([body, ...rest])));
      return res;
    };

    res.end = function (...args) {
      if (inOriginalSend || delivering) return origEnd.apply(res, args);
      if (capturedStatus === null) {
        capturedStatus = res.statusCode;
        capturedBody = args.length ? bodyToText(args[0]) : "";
      }
      ensureFlush().then((result) => deliver(result, () => origEnd.apply(res, args)));
      return res;
    };

    res.writeHead = function (...args) {
      // Implicit header generation (during committed delivery) and any
      // post-commit streaming pass straight through synchronously.
      if (delivering || flushOutcome === "committed") return origWriteHead.apply(res, args);
      ensureFlush().then((result) => {
        if (result.outcome === "committed") origWriteHead.apply(res, args);
        else deliver(result, () => {});
      });
      return res;
    };

    res.write = function (...args) {
      if (delivering || flushOutcome === "committed") return origWrite.apply(res, args);
      ensureFlush().then((result) => {
        if (result.outcome === "committed") {
          try { origWrite.apply(res, args); } catch (e) { /* socket gone */ }
        } else {
          const cb = args.find((a) => typeof a === "function");
          if (cb) { try { cb(); } catch (e) { /* ignore */ } }
          deliver(result, () => {});
        }
      });
      return true;
    };

    // Express res.json() delegates to res.send(), so the send patch above is
    // the single gate for JSON responses (proven by HTTP integration tests).
    return next();
  };
}

module.exports = { createPostgresDurableMiddleware, AsyncMutex };
