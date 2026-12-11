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
  const enabled = opts.enabled !== undefined
    ? opts.enabled
    : process.env.PERSISTENCE_ENABLED === "true" || !!process.env.DATABASE_PATH;

  // When explicitly required, do not silently fall back to in-memory.
  const requirePersistence = opts.requirePersistence === true
    || process.env.PERSISTENCE_REQUIRED === "true";

  if (!enabled) {
    return new NullPersistenceManager();
  }

  const dbPath = opts.dbPath || DEFAULT_DB_PATH;
  const manager = new SQLitePersistenceManager({ dbPath });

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
