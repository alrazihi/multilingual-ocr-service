/**
 * PostgreSQL error classification (Phase 4C.1 Gate 1).
 *
 * Every driver/server error is mapped to a stable kind so callers can apply
 * the correct recovery policy. In particular:
 *  - `ambiguous_commit` means the connection was lost while the outcome of a
 *    COMMIT was unknown. Such failures must NEVER be blindly retried; the
 *    caller must reconcile via the durable operations record (Gate 4).
 *  - Only `connection` / `pool_timeout` failures of *idempotent, pre-commit*
 *    operations (health checks, reads) may be retried (see pool.js).
 */

const { redactSecrets } = require("./config");

const PG_ERROR_KINDS = new Set([
  "invalid_credentials",
  "unavailable",
  "connection_timeout",
  "query_timeout",
  "pool_exhausted",
  "ambiguous_commit",
  "serialization",
  "deadlock",
  "unique_violation",
  "foreign_key_violation",
  "check_violation",
  "insufficient_privilege",
  "undefined_table",
  "invalid_parameter",
  "conflict",
  "unknown",
]);

class PgPersistenceError extends Error {
  constructor(kind, message, options = {}) {
    super(redactSecrets(message));
    this.name = "PgPersistenceError";
    this.kind = PG_ERROR_KINDS.has(kind) ? kind : "unknown";
    this.pgCode = options.pgCode || null;
    this.retryableIdempotent = options.retryableIdempotent === true;
    if (options.cause) this.cause = options.cause;
  }
}

/** SQLSTATEs / Node codes that mean "the COMMIT outcome is unknown". */
function isAmbiguousCommitError(err, phase) {
  if (phase !== "commit") return false;
  const code = err && err.code;
  if (!code) return true; // connection dropped without a code during COMMIT
  return (
    code === "ECONNRESET" ||
    code === "EPIPE" ||
    code === "ETIMEDOUT" ||
    code === "ECONNABORTED" ||
    code === "08006" || // connection_failure
    code === "08003" || // connection_does_not_exist
    code === "57P01" || // admin_shutdown
    code === "57P02" // crash_shutdown
  );
}

/**
 * Classify a pg driver/server error.
 * @param {*} err
 * @param {string} [phase] - "connect" | "query" | "commit" | "rollback"
 */
function classifyPgError(err, phase = "query") {
  if (err instanceof PgPersistenceError) return err;
  const code = (err && err.code) || null;
  const rawMessage = (err && err.message) || String(err || "unknown PostgreSQL error");

  if (isAmbiguousCommitError(err, phase)) {
    return new PgPersistenceError(
      "ambiguous_commit",
      `Connection lost during COMMIT; outcome is ambiguous and must be reconciled via the operations record: ${rawMessage}`,
      { pgCode: code, cause: err }
    );
  }

  switch (code) {
    case "28P01": // invalid_password
    case "28000": // invalid_authorization_specification
      return new PgPersistenceError("invalid_credentials", rawMessage, { pgCode: code, cause: err });
    case "42501": // insufficient_privilege (also RLS denial surface)
      return new PgPersistenceError("insufficient_privilege", rawMessage, { pgCode: code, cause: err });
    case "ECONNREFUSED":
    case "ENOTFOUND":
    case "EAI_AGAIN":
    case "08001": // sqlclient_unable_to_establish_sql_connection
    case "08004":
      return new PgPersistenceError("unavailable", rawMessage, {
        pgCode: code, cause: err, retryableIdempotent: phase === "connect" || phase === "query",
      });
    case "ECONNRESET":
    case "EPIPE":
    case "08006":
    case "08003":
    case "57P01":
    case "57P02":
      return new PgPersistenceError("unavailable", rawMessage, {
        pgCode: code, cause: err, retryableIdempotent: phase !== "commit",
      });
    case "ETIMEDOUT":
      return new PgPersistenceError(phase === "connect" ? "connection_timeout" : "query_timeout", rawMessage, {
        pgCode: code, cause: err, retryableIdempotent: phase === "connect",
      });
    case "57014": // query_canceled (statement_timeout)
      return new PgPersistenceError("query_timeout", rawMessage, { pgCode: code, cause: err });
    case "40001":
      return new PgPersistenceError("serialization", rawMessage, { pgCode: code, cause: err });
    case "40P01":
      return new PgPersistenceError("deadlock", rawMessage, { pgCode: code, cause: err });
    case "23505":
      return new PgPersistenceError("unique_violation", rawMessage, { pgCode: code, cause: err });
    case "23503":
      return new PgPersistenceError("foreign_key_violation", rawMessage, { pgCode: code, cause: err });
    case "23514":
      return new PgPersistenceError("check_violation", rawMessage, { pgCode: code, cause: err });
    case "42P01":
      return new PgPersistenceError("undefined_table", rawMessage, { pgCode: code, cause: err });
    case "22P02":
    case "22007":
    case "22008":
      return new PgPersistenceError("invalid_parameter", rawMessage, { pgCode: code, cause: err });
    default:
      if (/timeout/i.test(rawMessage) && phase === "connect") {
        return new PgPersistenceError("connection_timeout", rawMessage, { pgCode: code, cause: err, retryableIdempotent: true });
      }
      if (/timeout/i.test(rawMessage)) {
        return new PgPersistenceError("query_timeout", rawMessage, { pgCode: code, cause: err });
      }
      return new PgPersistenceError("unknown", rawMessage, { pgCode: code, cause: err });
  }
}

module.exports = { PgPersistenceError, classifyPgError, isAmbiguousCommitError, PG_ERROR_KINDS };
