const { SQLitePersistenceManager } = require("./persistence-manager");
const { DEFAULT_DB_PATH } = require("./db");

class NullPersistenceManager {
  open() {}
  close() {}
  saveRepository() {}
  saveWorkflow() {}
  saveCorrections() {}
  saveAudit() {}
  saveAll() {}
  loadRepository() {}
  loadWorkflow() {}
  loadCorrections() {}
  loadAudit() {}
  loadAll() {}
}

function createPersistenceManager(opts = {}) {
  const env = opts.env || process.env;

  // Phase 4C.1 backend selection (explicit, fail-closed):
  //  1. opts.backend / PERSISTENCE_BACKEND if set;
  //  2. else POSTGRES_ENABLED=true selects postgres;
  //  3. else legacy behavior below (SQLite iff enabled, else Null).
  // DATABASE_URL alone NEVER selects PostgreSQL. Exactly one manager is
  // constructed — there is no dual-write path.
  const explicitBackend = String(opts.backend || env.PERSISTENCE_BACKEND || "").toLowerCase() || null;
  let backend = explicitBackend;
  if (!backend && env.POSTGRES_ENABLED === "true") backend = "postgres";

  if (backend === "postgres") {
    if (env.POSTGRES_ENABLED !== "true" && opts.postgresEnabled !== true) {
      throw new Error("PERSISTENCE_BACKEND=postgres requires POSTGRES_ENABLED=true (fail closed; no SQLite fallback)");
    }
    const { loadPostgresConfig } = require("./postgres/config");
    const config = loadPostgresConfig(env); // throws on missing/invalid DATABASE_URL etc.
    const { PostgresPersistenceManager } = require("./postgres/pg-persistence-manager");
    const manager = new PostgresPersistenceManager({ config, requirePersistence: opts.requirePersistence, env });
    manager.backend = "postgres";
    return manager;
  }
  if (backend && backend !== "sqlite" && backend !== "null" && backend !== "none") {
    throw new Error(`Unknown PERSISTENCE_BACKEND: ${backend}`);
  }

  const enabled = backend === "sqlite"
    ? opts.enabled !== false
    : (backend === "null" || backend === "none")
      ? false
      : (opts.enabled !== undefined
        ? opts.enabled
        : env.PERSISTENCE_ENABLED === "true" || !!env.DATABASE_PATH);

  // When explicitly required, do not silently fall back to in-memory.
  const requirePersistence = opts.requirePersistence === true
    || env.PERSISTENCE_REQUIRED === "true";

  if (!enabled) {
    const nullManager = new NullPersistenceManager();
    nullManager.backend = "null";
    return nullManager;
  }

  const dbPath = opts.dbPath || env.DATABASE_PATH || DEFAULT_DB_PATH;
  const manager = new SQLitePersistenceManager({ dbPath });
  manager.backend = "sqlite";

  if (requirePersistence) {
    // Open immediately to fail fast if the database cannot be opened.
    try {
      manager.open();
    } catch (e) {
      throw new Error(`Persistence is required but the database could not be opened at "${dbPath}": ${e.message}`);
    }
  }

  return manager;
}

module.exports = { createPersistenceManager, SQLitePersistenceManager, NullPersistenceManager };
