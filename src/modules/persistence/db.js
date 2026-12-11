const { DatabaseSync } = require("node:sqlite");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const DEFAULT_DB_PATH = process.env.DATABASE_PATH || ":memory:";
const SCHEMA_VERSION = 1;

/**
 * Open a SQLite database and apply the persistence schema.
 * @param {string} dbPath - File path or ":memory:".
 * @param {Object} opts - Options: { requirePersistence: boolean }
 * @returns {DatabaseSync}
 */
function openDatabase(dbPath = DEFAULT_DB_PATH, opts = {}) {
  const dir = path.dirname(dbPath);
  if (dir && !fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  const db = new DatabaseSync(dbPath);

  // Apply pragmas via db.exec since DatabaseSync doesn't have .pragma() method
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = FULL;
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 5000;
    PRAGMA temp_store = memory;
    PRAGMA wal_autocheckpoint = 1000;
  `);

  createSchema(db);

  // Initialize or verify schema version
  const version = getSchemaVersion(db);
  if (version === 0) {
    setSchemaVersion(db, SCHEMA_VERSION);
  } else if (version !== SCHEMA_VERSION) {
    migrate(db, version, SCHEMA_VERSION);
    setSchemaVersion(db, SCHEMA_VERSION);
  }

  return db;
}

function createSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_version (
      version INTEGER PRIMARY KEY,
      applied_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS tenants (
      id TEXT PRIMARY KEY,
      data TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS documents (
      id TEXT PRIMARY KEY,
      data TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS document_versions (
      id TEXT PRIMARY KEY,
      document_id TEXT NOT NULL,
      version INTEGER NOT NULL,
      data TEXT NOT NULL,
      UNIQUE(document_id, version)
    );

    CREATE TABLE IF NOT EXISTS retention_policies (
      id TEXT PRIMARY KEY,
      data TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS legal_holds (
      id TEXT PRIMARY KEY,
      data TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS review_tasks (
      id TEXT PRIMARY KEY,
      data TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS review_assignments (
      task_id TEXT NOT NULL,
      idx INTEGER NOT NULL,
      data TEXT NOT NULL,
      PRIMARY KEY (task_id, idx)
    );

    CREATE TABLE IF NOT EXISTS review_records (
      task_id TEXT NOT NULL,
      idx INTEGER NOT NULL,
      data TEXT NOT NULL,
      PRIMARY KEY (task_id, idx)
    );

    CREATE TABLE IF NOT EXISTS corrections (
      id TEXT PRIMARY KEY,
      data TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS audit_log (
      id TEXT PRIMARY KEY,
      data TEXT NOT NULL
    );
  `);
}

function getSchemaVersion(db) {
  try {
    const row = db.prepare("SELECT version FROM schema_version LIMIT 1").get();
    return row ? row.version : 0;
  } catch (e) {
    return 0;
  }
}

function setSchemaVersion(db, version) {
  db.prepare("INSERT OR REPLACE INTO schema_version (version, applied_at) VALUES (?, ?)")
    .run(version, new Date().toISOString());
}

function migrate(db, fromVersion, toVersion) {
  // Currently at version 1, no migrations needed
  // When adding v2+, implement migrations here:
  if (fromVersion > toVersion) {
    throw new Error(`Database schema version ${fromVersion} is newer than code version ${toVersion}. Upgrade the application.`);
  }
  if (fromVersion < toVersion) {
    console.warn(`Migrating schema from ${fromVersion} to ${toVersion}...`);
  }
}

/**
 * Validate a database connection is healthy.
 * @param {DatabaseSync} db
 * @returns {boolean}
 */
function healthCheck(db) {
  try {
    const row = db.prepare("SELECT 1 as ok").get();
    return row && row.ok === 1;
  } catch (e) {
    return false;
  }
}

/**
 * Check if the database file exists and is readable.
 * @param {string} dbPath
 * @returns {boolean}
 */
function databaseExists(dbPath) {
  if (dbPath === ":memory:") return true;
  return fs.existsSync(dbPath) && fs.statSync(dbPath).isFile();
}

/**
 * Create a backup of the database file.
 * @param {string} dbPath
 * @param {string} backupPath
 * @returns {boolean}
 */
function backupDatabase(dbPath, backupPath) {
  if (dbPath === ":memory:") return false;
  try {
    fs.copyFileSync(dbPath, backupPath);
    return true;
  } catch (e) {
    return false;
  }
}

module.exports = {
  openDatabase,
  createSchema,
  DEFAULT_DB_PATH,
  SCHEMA_VERSION,
  getSchemaVersion,
  setSchemaVersion,
  migrate,
  healthCheck,
  databaseExists,
  backupDatabase,
};
