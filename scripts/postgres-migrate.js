/**
 * PostgreSQL migration CLI (Phase 4C.1).
 *
 * Applies pending versioned migrations from backend/migrations/postgres/
 * to an EXISTING database (create the database first; roles must already
 * exist — see scripts/postgres-bootstrap-roles.sql). Refuses on checksum
 * drift or unknown applied versions (see migrate.js), and never prints
 * connection-string secrets.
 *
 * Usage:
 *   node scripts/postgres-migrate.js --url <migrator-connection-string>
 *       [--status-only]
 *
 * The migrator connection string normally comes from the environment:
 *   DATABASE_URL_MIGRATOR=postgres://ocr_migrator:...@host:5432/dbname
 * (DATABASE_URL is accepted as a fallback for local development only.)
 *
 * Exit codes: 0 = ok, 1 = error.
 */
"use strict";
const { Client } = require("pg");
const { redactSecrets } = require("../src/modules/persistence/postgres/config");
const { runMigrations, getMigrationStatus } = require("../src/modules/persistence/postgres/migrate");

async function main() {
  const args = process.argv.slice(2);
  let url = null;
  let statusOnly = false;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "--url") url = args[++i];
    else if (a === "--status-only") statusOnly = true;
    else if (a === "--help" || a === "-h") {
      console.log("Usage: node scripts/postgres-migrate.js [--url <connection-string>] [--status-only]");
      return;
    } else throw new Error(`Unknown argument: ${a}`);
  }
  url = url || process.env.DATABASE_URL_MIGRATOR || process.env.DATABASE_URL;
  if (!url) {
    console.error("No connection string: pass --url or set DATABASE_URL_MIGRATOR.");
    process.exit(1);
  }

  const client = new Client({ connectionString: url, connectionTimeoutMillis: 5000 });
  await client.connect();
  try {
    const who = await client.query("SELECT current_user AS u");
    if (who.rows[0].u !== "ocr_migrator") {
      console.error(`Warning: connected as "${who.rows[0].u}", not ocr_migrator. Migrations must run as the schema owner to preserve FORCE RLS ownership semantics.`);
    }
    if (statusOnly) {
      const status = await getMigrationStatus(client);
      console.log(`applied: ${status.applied.map((r) => r.version).join(", ") || "(none)"}`);
      console.log(`pending: ${status.pending.map((m) => m.version).join(", ") || "(none)"}`);
      console.log(`drifted: ${status.drifted.map((m) => m.version).join(", ") || "(none)"}`);
      console.log(`unknownApplied: ${status.unknownApplied.map((r) => r.version).join(", ") || "(none)"}`);
      return;
    }
    const result = await runMigrations(client);
    console.log(`appliedNow: ${result.appliedNow.join(", ") || "(none)"}`);
    console.log(`applied: ${result.status.applied.map((r) => r.version).join(", ") || "(none)"}`);
    console.log(`pending: ${result.status.pending.map((m) => m.version).join(", ") || "(none)"}`);
  } finally {
    await client.end();
  }
}

if (require.main === module) {
  main().catch((e) => {
    console.error(`postgres-migrate failed: ${redactSecrets(e && e.message)}`);
    process.exit(1);
  });
}

module.exports = { main };
