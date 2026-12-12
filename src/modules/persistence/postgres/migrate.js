/**
 * Versioned PostgreSQL migration runner (Phase 4C.1 Gate 2).
 *
 * Migrations live in backend/migrations/postgres/NNNN_name.sql (up) and
 * NNNN_name.down.sql (destructive, gated). The runner:
 *  - maintains a `schema_migrations` ledger (version, checksum, applied_at);
 *  - applies each pending migration in ONE transaction together with its
 *    ledger row, so DDL and ledger can never diverge partially;
 *  - refuses checksum drift, unknown applied versions, and transaction
 *    control statements inside migration files;
 *  - preflights that ocr_app/ocr_migrator/ocr_backup roles exist before
 *    applying 0005_security (grants would otherwise fail mid-run);
 *  - never uses CREATE TABLE IF NOT EXISTS as schema validation: if an
 *    up-migration's objects already exist without a ledger row, it fails.
 *
 * Forward recovery is the supported path after a failed migration: fix the
 * cause (the transaction rolled back cleanly) and re-run. Down migrations
 * are destructive and require ALLOW_DESTRUCTIVE_DOWN=true.
 */
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { Pool } = require("pg");
const { classifyPgError, PgPersistenceError } = require("./errors");
const { redactSecrets } = require("./config");

const MIGRATIONS_DIR = path.resolve(__dirname, "../../../../backend/migrations/postgres");
const REQUIRED_ROLES = ["ocr_app", "ocr_migrator", "ocr_backup"];

function checksumOf(sql) {
  return crypto.createHash("sha256").update(sql, "utf8").digest("hex");
}

function discoverMigrations(dir = MIGRATIONS_DIR) {
  const files = fs.readdirSync(dir)
    .filter((f) => f.endsWith(".sql") && !f.endsWith(".down.sql"))
    .sort();
  return files.map((filename) => {
    const version = filename.replace(/\.sql$/, "");
    const filepath = path.join(dir, filename);
    const sql = fs.readFileSync(filepath, "utf8");
    const downPath = path.join(dir, `${version}.down.sql`);
    return {
      version,
      filename,
      filepath,
      sql,
      checksum: checksumOf(sql),
      downSql: fs.existsSync(downPath) ? fs.readFileSync(downPath, "utf8") : null,
    };
  });
}

function assertNoTxnControl(migration) {
  const withoutComments = migration.sql
    .split(/\r?\n/)
    .filter((line) => !line.trimStart().startsWith("--"))
    .join("\n");
  // Statement forms only ("BEGIN;"), so plpgsql function bodies (bare BEGIN)
  // are not false positives.
  if (/^[ \t]*(BEGIN|COMMIT|ROLLBACK)[ \t]*;/im.test(withoutComments)) {
    throw new PgPersistenceError(
      "invalid_parameter",
      `Migration ${migration.version} contains BEGIN/COMMIT/ROLLBACK; the runner owns the transaction`
    );
  }
}

async function ensureLedger(client) {
  await client.query(
    `CREATE TABLE IF NOT EXISTS schema_migrations (
       version TEXT PRIMARY KEY,
       checksum TEXT NOT NULL,
       applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
     )`
  );
  await client.query(`REVOKE ALL ON schema_migrations FROM PUBLIC`);
}

async function getApplied(client) {
  const { rows } = await client.query("SELECT version, checksum FROM schema_migrations ORDER BY version");
  return rows;
}

async function assertRolesExist(client) {
  const { rows } = await client.query(
    "SELECT rolname FROM pg_roles WHERE rolname = ANY($1)",
    [REQUIRED_ROLES]
  );
  const found = new Set(rows.map((r) => r.rolname));
  const missing = REQUIRED_ROLES.filter((r) => !found.has(r));
  if (missing.length > 0) {
    throw new PgPersistenceError(
      "invalid_parameter",
      `Missing required PostgreSQL roles: ${missing.join(", ")}. Run scripts/postgres-bootstrap-roles.sql as a superuser first.`
    );
  }
}

async function getMigrationStatus(client, migrations = discoverMigrations()) {
  await ensureLedger(client);
  const applied = await getApplied(client);
  const appliedByVersion = new Map(applied.map((r) => [r.version, r.checksum]));
  const known = new Map(migrations.map((m) => [m.version, m]));
  const unknownApplied = applied.filter((r) => !known.has(r.version));
  const drifted = migrations.filter(
    (m) => appliedByVersion.has(m.version) && appliedByVersion.get(m.version) !== m.checksum
  );
  const pending = migrations.filter((m) => !appliedByVersion.has(m.version));
  return { applied, pending, drifted, unknownApplied };
}

/**
 * Apply all pending migrations. Accepts an existing pg client or pool.
 * @returns {{appliedNow: string[], status: Object}}
 */
async function runMigrations(clientOrPool, { dir } = {}) {
  const migrations = discoverMigrations(dir);
  const status = await getMigrationStatus(clientOrPool, migrations);
  if (status.unknownApplied.length > 0) {
    throw new PgPersistenceError(
      "invalid_parameter",
      `Database ledger contains unknown applied migrations: ${status.unknownApplied.map((r) => r.version).join(", ")} (refusing to proceed)`
    );
  }
  if (status.drifted.length > 0) {
    throw new PgPersistenceError(
      "invalid_parameter",
      `Checksum drift detected for applied migrations: ${status.drifted.map((m) => m.version).join(", ")} (refusing to proceed)`
    );
  }
  if (status.pending.length === 0) {
    return { appliedNow: [], status };
  }
  await assertRolesExist(clientOrPool);

  const appliedNow = [];
  for (const migration of status.pending) {
    assertNoTxnControl(migration);
    try {
      await clientOrPool.query("BEGIN");
      await clientOrPool.query(migration.sql);
      await clientOrPool.query(
        "INSERT INTO schema_migrations (version, checksum) VALUES ($1, $2)",
        [migration.version, migration.checksum]
      );
      await clientOrPool.query("COMMIT");
    } catch (err) {
      try { await clientOrPool.query("ROLLBACK"); } catch (e) { /* ignore */ }
      throw classifyPgError(err, "query");
    }
    appliedNow.push(migration.version);
  }
  return { appliedNow, status: await getMigrationStatus(clientOrPool, migrations) };
}

/**
 * Destructive down-migration for one applied version. Requires
 * ALLOW_DESTRUCTIVE_DOWN=true (pass { allowDestructive: true }).
 */
async function runDownMigration(clientOrPool, version, { allowDestructive = false, dir } = {}) {
  if (!allowDestructive && process.env.ALLOW_DESTRUCTIVE_DOWN !== "true") {
    throw new PgPersistenceError(
      "invalid_parameter",
      "Down migrations are destructive and require ALLOW_DESTRUCTIVE_DOWN=true"
    );
  }
  const migrations = discoverMigrations(dir);
  const migration = migrations.find((m) => m.version === version);
  if (!migration) {
    throw new PgPersistenceError("invalid_parameter", `Unknown migration version: ${version}`);
  }
  if (!migration.downSql) {
    throw new PgPersistenceError("invalid_parameter", `No down migration for ${version}`);
  }
  const status = await getMigrationStatus(clientOrPool, migrations);
  if (!status.applied.some((r) => r.version === version)) {
    throw new PgPersistenceError("invalid_parameter", `Migration ${version} is not applied`);
  }
  try {
    await clientOrPool.query("BEGIN");
    await clientOrPool.query(migration.downSql);
    await clientOrPool.query("DELETE FROM schema_migrations WHERE version = $1", [version]);
    await clientOrPool.query("COMMIT");
  } catch (err) {
    try { await clientOrPool.query("ROLLBACK"); } catch (e) { /* ignore */ }
    throw classifyPgError(err, "query");
  }
  return { rolledBack: version };
}

async function withMigratorClient(connectionString, fn) {
  const pool = new Pool({ connectionString, application_name: "ocr-migrator" });
  const client = await pool.connect();
  try {
    return await fn(client);
  } finally {
    client.release();
    await pool.end();
  }
}

module.exports = {
  MIGRATIONS_DIR,
  REQUIRED_ROLES,
  checksumOf,
  discoverMigrations,
  getMigrationStatus,
  runMigrations,
  runDownMigration,
  withMigratorClient,
  PgPersistenceError,
  redactSecrets,
};
