#!/usr/bin/env node
/**
 * @fileoverview Migration runner for the document repository.
 * Discovers .sql files in src/modules/document-repository/migrations/,
 * executes them against the configured PostgreSQL database, and records
 * the migration version in a special table.
 */
const { Pool } = require("pg");
const fs = require("fs");
const path = require("path");

const DEFAULT_DB_URL = "postgres://ocruser:ocrpass@localhost:5432/ocrdb";
const MIGRATIONS_DIR = path.resolve("./src/modules/document-repository/migrations");
const VERSION_TABLE = "schema_migrations";

async function getDbClient(dbUrl) {
  const pool = new Pool({ connectionString: dbUrl });
  const client = await pool.connect();
  return { client, pool };
}

async function ensureVersionTable(client) {
  await client`
    CREATE TABLE IF NOT EXISTS ${VERSION_TABLE} (
      version TEXT PRIMARY KEY,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;
  // Ensure unique index
  await client`
    CREATE UNIQUE INDEX IF NOT EXISTS uq_schema_migrations_version ON ${VERSION_TABLE}(version)
  `;
}

function discoverMigrations() {
  const files = fs.readdirSync(MIGRATIONS_DIR)
    .filter(f => f.endsWith(".sql"))
    .sort();
  return files.map(f => ({
    filename: f,
    filepath: path.join(MIGRATIONS_DIR, f),
  }));
}

async function runMigration(client, migrationPath, version) {
  console.log(`Running migration: ${migrationPath}`);

  const sql = fs.readFileSync(migrationPath, "utf8");

  // Execute in a transaction
  await client.query("BEGIN");

  try {
    // Execute the SQL
    await client.query(sql);

    // Record the version
    await client.query(
      `INSERT INTO ${VERSION_TABLE} (version, applied_at) VALUES ($1, NOW()) ON CONFLICT (version) DO NOTHING`,
      [version]
    );

    await client.query("COMMIT");
    console.log(`  ✓ Applied successfully`);
  } catch (err) {
    await client.query("ROLLBACK");
    console.error(`  ✗ Failed: ${err.message}`);
    throw err;
  }
}

async function main() {
  const dbUrl = process.env.DATABASE_URL || DEFAULT_DB_URL;
  console.log(`Connecting to database: ${dbUrl.split("@")[1] || "(local)"}`);

  const { client, pool } = await getDbClient(dbUrl);

  try {
    await ensureVersionTable(client);

    // Get already-applied versions
    const { rows } = await client.query(`SELECT version FROM ${VERSION_TABLE}`);
    const applied = new Set(rows.map(r => r.version));
    console.log(`Already applied versions: ${Array.from(applied).join(", ") || "none"}`);

    // Discover and run pending
    const migrations = discoverMigrations();
    for (const m of migrations) {
      if (!applied.has(m.filename)) {
        await runMigration(client, m.filepath, m.filename.replace(".sql", ""));
      } else {
        console.log(`  ⊘ Already applied: ${m.filename}`);
      }
    }

    console.log("\nAll migrations completed.");
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error("Migration failed:", err);
  process.exit(1);
});
