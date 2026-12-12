/**
 * PostgreSQL test-environment harness (Phase 4C.1).
 *
 * Provisions a disposable database on an already-running PostgreSQL cluster
 * (local PostgreSQL 16 in development, a service container in CI). It NEVER
 * touches any pre-existing database: it creates `ocr_test_<pid>_<rand>` and
 * drops only that database on cleanup.
 *
 * Admin access: PHASE4C_TEST_ADMIN_URL (default trusts local postgres user,
 * development/CI only). If no PostgreSQL is reachable, provision() returns
 * { available: false } and suites skip explicitly — a skip is never reported
 * as a pass in the Gate reports.
 *
 * Test-only role passwords are fixed throwaway values for disposable test
 * clusters (PHASE4C_TEST_APP_PASSWORD etc. override). They must never be
 * used on any non-disposable cluster.
 */
const crypto = require("crypto");
const { Client } = require("pg");

const DEFAULT_ADMIN_URL = "postgres://postgres@127.0.0.1:5432/postgres";

const ROLES = [
  { name: "ocr_app", passwordEnv: "PHASE4C_TEST_APP_PASSWORD", defaultPassword: "phase4c_test_app_pw", attrs: "LOGIN NOSUPERUSER NOBYPASSRLS" },
  { name: "ocr_migrator", passwordEnv: "PHASE4C_TEST_MIGRATOR_PASSWORD", defaultPassword: "phase4c_test_migrator_pw", attrs: "LOGIN NOSUPERUSER BYPASSRLS" },
  { name: "ocr_backup", passwordEnv: "PHASE4C_TEST_BACKUP_PASSWORD", defaultPassword: "phase4c_test_backup_pw", attrs: "LOGIN NOSUPERUSER BYPASSRLS" },
];

function sqlLiteral(value) {
  return `'${String(value).replace(/'/g, "''")}'`;
}

function passwordFor(role, env) {
  const pw = env[role.passwordEnv] || role.defaultPassword;
  if (!/^[A-Za-z0-9_\-]+$/.test(pw)) {
    throw new Error(`Invalid characters in test password for ${role.name}`);
  }
  return pw;
}

function buildUrl(adminUrl, user, password, database) {
  const url = new URL(adminUrl);
  url.username = user;
  url.password = password;
  if (database) url.pathname = `/${database}`;
  return url.toString();
}

async function ensureRoles(adminClient, env) {
  for (const role of ROLES) {
    const pw = passwordFor(role, env);
    const { rows } = await adminClient.query("SELECT 1 FROM pg_roles WHERE rolname = $1", [role.name]);
    if (rows.length === 0) {
      await adminClient.query(`CREATE ROLE ${role.name} ${role.attrs} PASSWORD ${sqlLiteral(pw)}`);
    } else {
      await adminClient.query(`ALTER ROLE ${role.name} ${role.attrs} PASSWORD ${sqlLiteral(pw)}`);
    }
  }
}

async function provision(options = {}) {
  const env = options.env || process.env;
  const adminUrl = options.adminUrl || env.PHASE4C_TEST_ADMIN_URL || DEFAULT_ADMIN_URL;
  const suffix = crypto.randomBytes(4).toString("hex");
  const dbName = `ocr_test_${process.pid}_${suffix}`;

  const admin = new Client({ connectionString: adminUrl, connectionTimeoutMillis: 3000 });
  try {
    await admin.connect();
  } catch (err) {
    return { available: false, reason: `PostgreSQL not reachable at admin URL: ${err.code || err.message}` };
  }

  try {
    // Serialize role bootstrap across parallel test processes: concurrent
    // CREATE/ALTER ROLE races surface as "tuple concurrently updated" and
    // previously turned whole suites into skips under `npm test`.
    await admin.query("SELECT pg_advisory_lock($1)", [727272]);
    try {
      await ensureRoles(admin, env);
    } finally {
      await admin.query("SELECT pg_advisory_unlock($1)", [727272]);
    }
    await admin.query(`CREATE DATABASE ${dbName} OWNER ocr_migrator`);
  } catch (err) {
    try { await admin.end(); } catch (e) { /* ignore */ }
    return { available: false, reason: `Could not provision disposable test database: ${err.message}` };
  }

  const appUrl = buildUrl(adminUrl, "ocr_app", passwordFor(ROLES[0], env), dbName);
  const migratorUrl = buildUrl(adminUrl, "ocr_migrator", passwordFor(ROLES[1], env), dbName);
  const backupUrl = buildUrl(adminUrl, "ocr_backup", passwordFor(ROLES[2], env), dbName);

  let cleaned = false;
  async function cleanup() {
    if (cleaned) return;
    cleaned = true;
    const admin2 = new Client({ connectionString: adminUrl, connectionTimeoutMillis: 5000 });
    try {
      await admin2.connect();
      await admin2.query(
        "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()",
        [dbName]
      );
      await admin2.query(`DROP DATABASE IF EXISTS ${dbName}`);
    } catch (e) {
      // Best effort: disposable databases are uniquely named; log via stderr
      // only in verbose mode to avoid hiding real suite failures.
      if (env.PHASE4C_TEST_VERBOSE) console.error(`cleanup for ${dbName} failed:`, e.message);
    } finally {
      try { await admin2.end(); } catch (e) { /* ignore */ }
    }
  }

  try { await admin.end(); } catch (e) { /* ignore */ }

  return { available: true, adminUrl, appUrl, migratorUrl, backupUrl, dbName, cleanup };
}

module.exports = { provision, DEFAULT_ADMIN_URL, ROLES };
