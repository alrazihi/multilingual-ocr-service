/**
 * PostgreSQL configuration (Phase 4C.1 Gate 1).
 *
 * Explicit environment configuration only. PostgreSQL is never selected merely
 * because DATABASE_URL exists — selection is governed by POSTGRES_ENABLED /
 * PERSISTENCE_BACKEND in src/modules/persistence/index.js. When PostgreSQL is
 * explicitly enabled, missing or invalid required settings fail closed.
 *
 * Secrets (passwords, connection strings) are never logged. Use
 * redactConnectionString() for any diagnostic output.
 */

const DEFAULTS = {
  poolMin: 0,
  poolMax: 10,
  connectionTimeoutMs: 5000,
  queryTimeoutMs: 30000,
  idleTimeoutMs: 30000,
  applicationName: "multilingual-ocr-service",
};

function parseBool(raw, name) {
  if (raw === undefined || raw === "") return false;
  if (raw === "true") return true;
  if (raw === "false") return false;
  throw new Error(`Invalid boolean for ${name}: expected "true" or "false"`);
}

function parseIntInRange(raw, name, fallback, min, max) {
  if (raw === undefined || raw === "") return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new Error(`Invalid value for ${name}: expected integer in [${min}, ${max}]`);
  }
  return value;
}

/**
 * Parse and validate PostgreSQL settings from an env-like object.
 * @param {Object} [env] defaults to process.env
 * @returns {{enabled:boolean, connectionString:string|null, poolMin:number,
 *   poolMax:number, connectionTimeoutMs:number, queryTimeoutMs:number,
 *   idleTimeoutMs:number, applicationName:string}}
 */
function loadPostgresConfig(env = process.env) {
  const enabled = parseBool(env.POSTGRES_ENABLED, "POSTGRES_ENABLED");
  const connectionString = env.DATABASE_URL || null;

  const poolMin = parseIntInRange(env.POSTGRES_POOL_MIN, "POSTGRES_POOL_MIN", DEFAULTS.poolMin, 0, 100);
  const poolMax = parseIntInRange(env.POSTGRES_POOL_MAX, "POSTGRES_POOL_MAX", DEFAULTS.poolMax, 1, 200);
  if (poolMin > poolMax) {
    throw new Error("Invalid PostgreSQL pool configuration: POSTGRES_POOL_MIN exceeds POSTGRES_POOL_MAX");
  }
  const connectionTimeoutMs = parseIntInRange(
    env.POSTGRES_CONNECTION_TIMEOUT_MS, "POSTGRES_CONNECTION_TIMEOUT_MS", DEFAULTS.connectionTimeoutMs, 100, 120000
  );
  const queryTimeoutMs = parseIntInRange(
    env.POSTGRES_QUERY_TIMEOUT_MS, "POSTGRES_QUERY_TIMEOUT_MS", DEFAULTS.queryTimeoutMs, 100, 600000
  );
  const idleTimeoutMs = parseIntInRange(
    env.POSTGRES_IDLE_TIMEOUT_MS, "POSTGRES_IDLE_TIMEOUT_MS", DEFAULTS.idleTimeoutMs, 0, 600000
  );
  const applicationName = env.POSTGRES_APPLICATION_NAME || DEFAULTS.applicationName;
  if (!/^[A-Za-z0-9 _.\-]{1,64}$/.test(applicationName)) {
    throw new Error("Invalid POSTGRES_APPLICATION_NAME: contains unsupported characters");
  }

  if (enabled) {
    if (!connectionString) {
      throw new Error("POSTGRES_ENABLED=true requires DATABASE_URL to be set (fail closed)");
    }
    let url;
    try {
      url = new URL(connectionString);
    } catch (e) {
      throw new Error("DATABASE_URL is not a valid connection URL (fail closed)");
    }
    if (url.protocol !== "postgres:" && url.protocol !== "postgresql:") {
      throw new Error("DATABASE_URL must use the postgres:// or postgresql:// scheme (fail closed)");
    }
    if (!url.hostname) {
      throw new Error("DATABASE_URL must include a host (fail closed)");
    }
  }

  return {
    enabled,
    connectionString,
    poolMin,
    poolMax,
    connectionTimeoutMs,
    queryTimeoutMs,
    idleTimeoutMs,
    applicationName,
  };
}

/**
 * Redact credentials from a connection string for safe logging.
 * `postgres://user:password@host:5432/db` -> `postgres://user:***@host:5432/db`
 * Also strips credential-bearing query parameters.
 */
function redactConnectionString(connectionString) {
  if (!connectionString || typeof connectionString !== "string") return "(unset)";
  try {
    const url = new URL(connectionString);
    if (url.password) url.password = "***";
    for (const key of [...url.searchParams.keys()]) {
      if (/pass|secret|token|key/i.test(key)) url.searchParams.set(key, "***");
    }
    return url.toString();
  } catch (e) {
    return "(unparseable connection string redacted)";
  }
}

/**
 * Redact known secret-bearing substrings from arbitrary text (error messages,
 * logs). Handles `postgres://user:pass@host` and `password=...` forms.
 */
function redactSecrets(text) {
  if (text === undefined || text === null) return text;
  let out = String(text);
  out = out.replace(/(postgres(?:ql)?):\/\/([^:\s/@]+):([^@\s]+)@/gi, "$1://$2:***@");
  out = out.replace(/\b(password|passwd|pwd|secret|api[_-]?key|token)\s*=\s*\S+/gi, "$1=***");
  return out;
}

module.exports = {
  loadPostgresConfig,
  redactConnectionString,
  redactSecrets,
  DEFAULTS,
};
