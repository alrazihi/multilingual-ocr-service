/**
 * PostgreSQL connection pool (Phase 4C.1 Gate 1).
 *
 * Explicit lifecycle: create -> healthCheck -> withTransaction -> close.
 * Retries are restricted to idempotent connect/read operations; a COMMIT is
 * never blindly retried (see errors.js ambiguous_commit).
 */
const { Pool } = require("pg");
const { classifyPgError, PgPersistenceError } = require("./errors");
const { redactSecrets } = require("./config");

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

class PostgresPool {
  constructor(config) {
    if (!config || !config.connectionString) {
      throw new PgPersistenceError("invalid_parameter", "PostgreSQL pool requires a connection string");
    }
    this.config = config;
    this.pool = new Pool({
      connectionString: config.connectionString,
      min: config.poolMin,
      max: config.poolMax,
      connectionTimeoutMillis: config.connectionTimeoutMs,
      query_timeout: config.queryTimeoutMs,
      idleTimeoutMillis: config.idleTimeoutMs,
      application_name: config.applicationName,
    });
    this.closed = false;
    this._poolErrors = [];
    // Swallow idle-client errors (logged, not fatal) so a dropped idle
    // connection cannot crash the process; the pool replaces it.
    this.pool.on("error", (err) => {
      this._poolErrors.push(redactSecrets(`idle client error: ${err && err.message}`));
      if (this._poolErrors.length > 20) this._poolErrors.shift();
    });
  }

  /** Raw underlying pg.Pool (monitoring/tests). */
  get rawPool() {
    return this.pool;
  }

  stats() {
    return {
      total: this.pool.totalCount,
      idle: this.pool.idleCount,
      waiting: this.pool.waitingCount,
      max: this.config.poolMax,
    };
  }

  /** Establish a connection; retries only idempotent connect attempts. */
  async connect({ retries = 2, retryDelayMs = 250 } = {}) {
    let lastErr = null;
    for (let attempt = 0; attempt <= retries; attempt++) {
      try {
        return await this.pool.connect();
      } catch (err) {
        const classified = classifyPgError(err, "connect");
        lastErr = classified;
        const isTimeout = classified.kind === "connection_timeout" || classified.kind === "unavailable";
        if (!isTimeout || attempt === retries) throw classified;
        await sleep(retryDelayMs * (attempt + 1));
      }
    }
    throw lastErr;
  }

  async healthCheck() {
    let client;
    try {
      client = await this.connect({ retries: 1, retryDelayMs: 100 });
      const { rows } = await client.query("SELECT 1 AS ok");
      return rows.length === 1 && rows[0].ok === 1;
    } catch (err) {
      return false;
    } finally {
      if (client) client.release();
    }
  }

  /**
   * Run `fn(client)` inside a single transaction on one pooled connection.
   * `setup(client)` (optional) runs after BEGIN (e.g. SET LOCAL tenant).
   * COMMIT failures are classified with phase "commit" and never retried here.
   */
  async withTransaction(fn, { setup } = {}) {
    if (this.closed) {
      throw new PgPersistenceError("unavailable", "PostgreSQL pool is closed");
    }
    const client = await this.connect();
    try {
      await client.query("BEGIN");
      try {
        if (setup) await setup(client);
        const result = await fn(client);
        await client.query("COMMIT");
        return result;
      } catch (err) {
        try { await client.query("ROLLBACK"); } catch (e) { /* connection may be dead */ }
        throw err instanceof PgPersistenceError ? err : classifyPgError(err, "query");
      }
    } catch (err) {
      if (err instanceof PgPersistenceError) throw err;
      // Errors from BEGIN/connect phases
      throw classifyPgError(err, "query");
    } finally {
      client.release();
    }
  }

  /**
   * Transaction helper used by the adapter's commit path, where COMMIT must
   * be distinguishable: errors thrown by `fn` roll back; errors from the
   * COMMIT statement itself are classified as ambiguous_commit.
   */
  async withCommitClassification(fn, { setup } = {}) {
    if (this.closed) {
      throw new PgPersistenceError("unavailable", "PostgreSQL pool is closed");
    }
    const client = await this.connect();
    let inTransaction = false;
    try {
      await client.query("BEGIN");
      inTransaction = true;
      if (setup) await setup(client);
      const result = await fn(client);
      try {
        await client.query("COMMIT");
      } catch (err) {
        inTransaction = false;
        throw classifyPgError(err, "commit");
      }
      inTransaction = false;
      return result;
    } catch (err) {
      if (inTransaction) {
        try { await client.query("ROLLBACK"); } catch (e) { /* ignore */ }
      }
      if (err && err.isOperationReplay) throw err;
      throw err instanceof PgPersistenceError ? err : classifyPgError(err, "query");
    } finally {
      client.release();
    }
  }

  async query(text, params) {
    try {
      return await this.pool.query(text, params);
    } catch (err) {
      throw classifyPgError(err, "query");
    }
  }

  /** Graceful shutdown: wait for checked-out clients briefly, then end pool. */
  async close({ timeoutMs = 5000 } = {}) {
    if (this.closed) return;
    this.closed = true;
    const deadline = Date.now() + timeoutMs;
    while (this.pool.totalCount > this.pool.idleCount && Date.now() < deadline) {
      await sleep(50);
    }
    if (this.pool.totalCount > 0) {
      // Clients still checked out after the grace period (leaked or stuck):
      // destroy them so pool.end() cannot hang forever.
      for (const client of [...(this.pool._clients || [])]) {
        try { client.end(); } catch (e) { /* ignore */ }
      }
    }
    try {
      await Promise.race([
        this.pool.end(),
        sleep(3000).then(() => {
          throw new Error("pool.end() timed out during close");
        }),
      ]);
    } catch (e) {
      for (const client of [...(this.pool._clients || [])]) {
        try { client.end(); } catch (_) { /* ignore */ }
      }
    }
  }
}

function createPostgresPool(config) {
  return new PostgresPool(config);
}

module.exports = { PostgresPool, createPostgresPool };
