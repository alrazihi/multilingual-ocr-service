/**
 * SQLite -> PostgreSQL migration rehearsal (Phase 4C.1 Gate 6).
 *
 * Copies the SQLite database trio (db + db-wal + db-shm) to a scratch
 * location, validates schema_version == 1 and integrity, loads the copy
 * into the PostgreSQL adapter's plain-state shape, persists it into a NEW
 * disposable PostgreSQL database (ocr_migrate_<pid>_<rand>, never an
 * existing database), reloads it through a fresh manager/singletons, and
 * verifies per-collection counts and canonical hashes.
 *
 * Safety properties:
 *  - The source SQLite file is never opened; only the copy is read.
 *  - The target database name is generated here and must not pre-exist.
 *  - Secrets are never logged (connection strings redacted).
 *  - A JSON report plus a `<report>.sha256` sidecar are written; the
 *    report hash in the sidecar covers the exact report bytes.
 *
 * Preconditions: the application must be stopped/quiesced while the trio
 * is copied (a live WAL copy can tear). Roles ocr_app/ocr_migrator/
 * ocr_backup must exist (scripts/postgres-bootstrap-roles.sql) or be
 * creatable by the admin connection (development default) — mirrors
 * tests/helpers/postgres-test-env.js.
 *
 * Known source-data defects (Baseline D1/D4/D5) are reported as warnings
 * and, where they make entities unmigratable-by-design, as classified
 * mismatches rather than silent drops:
 *  - D1: LegalHold.documentIds is a Set; SQLite JSON stored it as {}.
 *    Membership is irrecoverable from the SQLite source; such holds are
 *    normalized to [] and flagged (a hold with no member documents has
 *    no tenant attribution and is not persisted).
 *  - D4: folders are never persisted by the SQLite manager.
 *  - D5: DocumentRepository.auditLog is never persisted by SQLite.
 *  - L1/L2: audit entries without documentId and policies/holds not
 *    referenced by any document cannot be tenant-attributed.
 *
 * Usage:
 *   node scripts/postgres-migrate-sqlite.js --sqlite <db-path>
 *       [--admin-url <url>] [--report <path>] [--copy-dir <dir>] [--keep-db]
 *
 * Exit codes: 0 = PASS or PASS_WITH_KNOWN_DEFECTS, 2 = verification FAIL,
 * 1 = usage/runtime error.
 */
"use strict";
const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { DatabaseSync } = require("node:sqlite");
const { Client } = require("pg");

const { loadPostgresConfig, redactConnectionString, redactSecrets } = require("../src/modules/persistence/postgres/config");
const { runMigrations } = require("../src/modules/persistence/postgres/migrate");
const { PostgresPersistenceManager } = require("../src/modules/persistence/postgres/pg-persistence-manager");
const {
  serializeSingletons, restorePlainState, stableStringify, emptyPlainState,
} = require("../src/modules/persistence/postgres/serialize");
const { DocumentRepository } = require("../src/modules/document-repository/repository");
const { WorkflowEngine } = require("../src/modules/review-workstation/workflow");
const { CorrectionStore } = require("../src/modules/review-workstation/corrections");
const { AuditTrail } = require("../src/modules/review-workstation/audit");

const EXPECTED_SCHEMA_VERSION = 1;
const DEFAULT_ADMIN_URL = "postgres://postgres@127.0.0.1:5432/postgres";
const ROLE_BOOTSTRAP_LOCK = 727272;
const ROLES = [
  { name: "ocr_app", passwordEnv: "PHASE4C_TEST_APP_PASSWORD", defaultPassword: "phase4c_test_app_pw", attrs: "LOGIN NOSUPERUSER NOBYPASSRLS" },
  { name: "ocr_migrator", passwordEnv: "PHASE4C_TEST_MIGRATOR_PASSWORD", defaultPassword: "phase4c_test_migrator_pw", attrs: "LOGIN NOSUPERUSER BYPASSRLS" },
  { name: "ocr_backup", passwordEnv: "PHASE4C_TEST_BACKUP_PASSWORD", defaultPassword: "phase4c_test_backup_pw", attrs: "LOGIN NOSUPERUSER BYPASSRLS" },
];

function sha256Buffer(buf) {
  return crypto.createHash("sha256").update(buf).digest("hex");
}
function sha256File(filePath) {
  return sha256Buffer(fs.readFileSync(filePath));
}
function sqlLiteral(value) {
  return `'${String(value).replace(/'/g, "''")}'`;
}
function passwordFor(role, env) {
  const pw = env[role.passwordEnv] || role.defaultPassword;
  if (!/^[A-Za-z0-9_\-]+$/.test(pw)) throw new Error(`Invalid characters in test password for ${role.name}`);
  return pw;
}
function buildUrl(adminUrl, user, password, database) {
  const url = new URL(adminUrl);
  url.username = user;
  url.password = password;
  if (database) url.pathname = `/${database}`;
  return url.toString();
}
function freshSingletons() {
  return {
    repository: new DocumentRepository({}),
    workflow: new WorkflowEngine(),
    correctionStore: new CorrectionStore(),
    auditTrail: new AuditTrail(),
  };
}

/** Copy db + db-wal + db-shm (whichever exist) into destDir. Returns manifest. */
function copySqliteTrio(sqlitePath, destDir) {
  fs.mkdirSync(destDir, { recursive: true });
  const manifest = [];
  for (const suffix of ["", "-wal", "-shm"]) {
    const src = sqlitePath + suffix;
    if (!fs.existsSync(src)) continue;
    const dest = path.join(destDir, path.basename(src));
    if (path.resolve(src) === path.resolve(dest)) {
      throw new Error(`Refusing to copy ${src} onto itself`);
    }
    fs.copyFileSync(src, dest);
    const st = fs.statSync(dest);
    manifest.push({ source: src, copy: dest, bytes: st.size, sha256: sha256File(dest) });
  }
  if (manifest.length === 0 || !manifest.some((m) => m.source === sqlitePath)) {
    throw new Error(`Source SQLite database not found: ${sqlitePath}`);
  }
  return manifest;
}

/** Open a SQLite copy (never the source), validate, and read all tables. */
function readSqliteCopy(copyPath) {
  const db = new DatabaseSync(copyPath);
  try {
    const integrity = db.prepare("PRAGMA quick_check").get();
    const integrityValue = Object.values(integrity || {})[0];
    const versionRow = db.prepare("SELECT version FROM schema_version LIMIT 1").get();
    const schemaVersion = versionRow ? versionRow.version : 0;
    if (schemaVersion !== EXPECTED_SCHEMA_VERSION) {
      throw new Error(
        `SQLite schema_version is ${schemaVersion}, expected ${EXPECTED_SCHEMA_VERSION}. ` +
        `Refusing to migrate an unrecognized source schema.`
      );
    }
    const readTable = (name, orderBy) => {
      try {
        return db.prepare(`SELECT * FROM ${name}${orderBy ? ` ORDER BY ${orderBy}` : ""}`).all();
      } catch (e) {
        throw new Error(`Cannot read SQLite table ${name}: ${e.message}`);
      }
    };
    const tables = {
      tenants: readTable("tenants", "id"),
      documents: readTable("documents", "id"),
      document_versions: readTable("document_versions", "document_id, version"),
      retention_policies: readTable("retention_policies", "id"),
      legal_holds: readTable("legal_holds", "id"),
      review_tasks: readTable("review_tasks", "id"),
      review_assignments: readTable("review_assignments", "task_id, idx"),
      review_records: readTable("review_records", "task_id, idx"),
      corrections: readTable("corrections", "id"),
      audit_log: readTable("audit_log", "id"),
    };
    return { schemaVersion, integrity: integrityValue, tables };
  } finally {
    db.close();
  }
}

function parseRowData(row, table) {
  try {
    const parsed = JSON.parse(row.data);
    if (!parsed || typeof parsed !== "object") throw new Error("not an object");
    return parsed;
  } catch (e) {
    throw new Error(`Corrupt JSON in SQLite table ${table} row ${row.id || row.task_id}: ${e.message}`);
  }
}

/**
 * Map SQLite rows (id + JSON data tables) to the PostgreSQL adapter's
 * plain-state shape. Pure; exported for tests.
 */
function sqliteRowsToPlainState(tables, warnings = []) {
  const state = emptyPlainState();
  state.tenants = (tables.tenants || []).map((r) => parseRowData(r, "tenants"));
  state.documents = (tables.documents || []).map((r) => parseRowData(r, "documents"));
  state.versions = (tables.document_versions || []).map((r) => ({
    documentId: r.document_id,
    ...parseRowData(r, "document_versions"),
  }));
  state.policies = (tables.retention_policies || []).map((r) => parseRowData(r, "retention_policies"));
  state.holds = (tables.legal_holds || []).map((r) => {
    const hold = parseRowData(r, "legal_holds");
    if (hold.documentIds && !Array.isArray(hold.documentIds)) {
      // D1: Set serialized to {} by JSON.stringify in the SQLite manager.
      warnings.push(
        `D1: legal hold ${hold.id || r.id} documentIds stored as non-array (${typeof hold.documentIds}); ` +
        `membership irrecoverable from SQLite source, normalized to [].`
      );
      hold.documentIds = [];
    }
    return hold;
  });
  state.tasks = (tables.review_tasks || []).map((r) => parseRowData(r, "review_tasks"));
  state.assignments = {};
  for (const r of tables.review_assignments || []) {
    (state.assignments[r.task_id] = state.assignments[r.task_id] || []).push(parseRowData(r, "review_assignments"));
  }
  state.records = {};
  for (const r of tables.review_records || []) {
    (state.records[r.task_id] = state.records[r.task_id] || []).push(parseRowData(r, "review_records"));
  }
  state.corrections = (tables.corrections || []).map((r) => parseRowData(r, "corrections"));
  state.auditEntries = (tables.audit_log || []).map((r) => parseRowData(r, "audit_log"));
  state.folders = [];
  state.repositoryAudit = [];
  warnings.push("D4: folders are not persisted by the SQLite manager; none migrated.");
  warnings.push("D5: DocumentRepository.auditLog is not persisted by the SQLite manager; none migrated.");
  return state;
}

const ISO_DT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:?\d{2})$/;
function normalizeValue(v) {
  if (typeof v === "string" && ISO_DT.test(v)) {
    const d = new Date(v);
    if (!Number.isNaN(d.getTime())) return d.toISOString();
    return v;
  }
  if (Array.isArray(v)) return v.map(normalizeValue);
  if (v && typeof v === "object") {
    const out = {};
    for (const k of Object.keys(v).sort()) {
      if (v[k] !== undefined) out[k] = normalizeValue(v[k]);
    }
    return out;
  }
  return v;
}

/**
 * Canonical comparison form: embedded per-document versions/auditTrail are
 * stripped from documents (they are compared via their own collections —
 * the PostgreSQL loader materializes them separately), dates normalized.
 */
function normalizeStateForCompare(state) {
  const clone = JSON.parse(JSON.stringify(state || {}));
  for (const d of clone.documents || []) {
    delete d.versions;
    delete d.auditTrail;
  }
  return normalizeValue(clone);
}

const COLLECTIONS = [
  ["tenants", (s) => s.tenants || [], (e) => e.id],
  ["documents", (s) => s.documents || [], (e) => e.id],
  ["versions", (s) => s.versions || [], (e) => `${e.documentId}::${e.version}`],
  ["policies", (s) => s.policies || [], (e) => e.id],
  ["holds", (s) => s.holds || [], (e) => e.id],
  ["tasks", (s) => s.tasks || [], (e) => e.id],
  ["assignments", (s) => Object.entries(s.assignments || {}).flatMap(([taskId, list]) => (list || []).map((e, idx) => ({ taskId, idx, ...e }))), (e) => `${e.taskId}::${e.idx}`],
  ["records", (s) => Object.entries(s.records || {}).flatMap(([taskId, list]) => (list || []).map((e, idx) => ({ taskId, idx, ...e }))), (e) => `${e.taskId}::${e.idx}`],
  ["corrections", (s) => s.corrections || [], (e) => e.id],
  ["auditEntries", (s) => s.auditEntries || [], (e) => e.id],
];

function countsOf(state) {
  const counts = {};
  for (const [name, get] of COLLECTIONS) counts[name] = get(state).length;
  return counts;
}

function collectionHashes(state) {
  const hashes = {};
  for (const [name, get, keyOf] of COLLECTIONS) {
    const entities = get(state).slice().sort((a, b) => String(keyOf(a)).localeCompare(String(keyOf(b))));
    hashes[name] = sha256Buffer(Buffer.from(entities.map((e) => stableStringify(e)).join("\n"), "utf8"));
  }
  return hashes;
}

function idsOf(state, name) {
  const [, get, keyOf] = COLLECTIONS.find(([n]) => n === name);
  return new Set(get(state).map(keyOf));
}

/** Classify missing-in-target ids that are explained by known defects. */
function classifyKnownDefect(collection, missingIds, sourceState) {
  if (collection === "holds") {
    const holds = new Map((sourceState.holds || []).map((h) => [h.id, h]));
    if (missingIds.every((id) => holds.has(id) && (!holds.get(id).documentIds || holds.get(id).documentIds.length === 0))) {
      return "D1/L2: hold has no member documents in SQLite source (membership lost or never recorded); not tenant-attributable, not persisted";
    }
  }
  if (collection === "policies") {
    const referenced = new Set((sourceState.documents || []).map((d) => d.retentionPolicy).filter(Boolean));
    if (missingIds.every((id) => !referenced.has(id))) {
      return "L2: retention policy not referenced by any document; not tenant-attributable, not persisted";
    }
  }
  if (collection === "auditEntries") {
    const byId = new Map((sourceState.auditEntries || []).map((e) => [e.id, e]));
    if (missingIds.every((id) => byId.has(id) && !byId.get(id).documentId)) {
      return "L1: audit entry has no documentId; not tenant-attributable, not persisted";
    }
  }
  return null;
}

async function ensureRoles(adminClient, env) {
  for (const role of ROLES) {
    const pw = passwordFor(role, env);
    const { rows } = await adminClient.query("SELECT 1 FROM pg_roles WHERE rolname = $1", [role.name]);
    if (rows.length === 0) {
      await adminClient.query(`CREATE ROLE ${role.name} ${role.attrs} PASSWORD ${sqlLiteral(pw)}`);
    } else {
      await adminClient.query(`ALTER ROLE ${role.name} PASSWORD ${sqlLiteral(pw)}`);
    }
  }
}

async function provisionTargetDatabase(adminUrl, dbName, env) {
  const admin = new Client({ connectionString: adminUrl, connectionTimeoutMillis: 5000 });
  await admin.connect();
  try {
    await admin.query("SELECT pg_advisory_lock($1)", [ROLE_BOOTSTRAP_LOCK]);
    try {
      await ensureRoles(admin, env);
    } finally {
      await admin.query("SELECT pg_advisory_unlock($1)", [ROLE_BOOTSTRAP_LOCK]);
    }
    const existing = await admin.query("SELECT 1 FROM pg_database WHERE datname = $1", [dbName]);
    if (existing.rows.length > 0) throw new Error(`Refusing to reuse existing database ${dbName}`);
    await admin.query(`CREATE DATABASE ${dbName} OWNER ocr_migrator`);
  } finally {
    try { await admin.end(); } catch (e) { /* ignore */ }
  }
}

async function dropDatabase(adminUrl, dbName) {
  const admin = new Client({ connectionString: adminUrl, connectionTimeoutMillis: 5000 });
  await admin.connect();
  try {
    await admin.query(
      "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()",
      [dbName]
    );
    await admin.query(`DROP DATABASE IF EXISTS ${dbName}`);
  } finally {
    try { await admin.end(); } catch (e) { /* ignore */ }
  }
}

const PG_TABLE_COUNTS = [
  ["tenants", "tenants"],
  ["documents", "documents"],
  ["document_versions", "document_versions"],
  ["retention_policies", "retention_policies"],
  ["legal_holds", "legal_holds"],
  ["legal_hold_documents", "legal_hold_documents"],
  ["review_tasks", "review_tasks"],
  ["review_assignments", "review_assignments"],
  ["review_records", "review_records"],
  ["corrections", "corrections"],
  ["audit_log", "audit_log"],
];

/**
 * Run the rehearsal. Returns the report object (also written to
 * reportPath with a .sha256 sidecar when reportPath is given).
 */
async function runMigration(options = {}) {
  const env = options.env || process.env;
  const sqlitePath = options.sqlitePath;
  if (!sqlitePath || !fs.existsSync(sqlitePath) || !fs.statSync(sqlitePath).isFile()) {
    throw new Error(`SQLite source database not found: ${sqlitePath || "(unset)"}`);
  }
  const adminUrl = options.adminUrl || env.PHASE4C_TEST_ADMIN_URL || DEFAULT_ADMIN_URL;
  const dbName = options.dbName || `ocr_migrate_${process.pid}_${crypto.randomBytes(4).toString("hex")}`;
  if (!/^[a-z][a-z0-9_]*$/.test(dbName)) throw new Error(`Invalid target database name: ${dbName}`);
  const keepDb = options.keepDb === true;
  const warnings = [];

  const ownCopyDir = !options.copyDir;
  const copyDir = options.copyDir || fs.mkdtempSync(path.join(os.tmpdir(), "ocr-migrate-copy-"));
  const report = {
    tool: "postgres-migrate-sqlite",
    phase: "4C.1 Gate 6 rehearsal",
    generatedAt: new Date().toISOString(),
    source: { sqlitePath: path.resolve(sqlitePath), schemaVersion: null, integrity: null, tableCounts: null, copiedFiles: [], stateHash: null },
    target: { database: dbName, kept: keepDb, pgTableCounts: null, stateHash: null },
    comparison: { countsMatch: false, hashesMatch: false, mismatches: [] },
    warnings,
    result: "FAIL",
    error: null,
  };

  let manager = null;
  let migClient = null;
  try {
    report.source.copiedFiles = copySqliteTrio(path.resolve(sqlitePath), copyDir);
    const copyMain = report.source.copiedFiles.find((m) => m.source === path.resolve(sqlitePath));
    const { schemaVersion, integrity, tables } = readSqliteCopy(copyMain.copy);
    report.source.schemaVersion = schemaVersion;
    report.source.integrity = integrity;
    if (integrity !== "ok") warnings.push(`SQLite quick_check on copy returned: ${integrity}`);

    const plain = sqliteRowsToPlainState(tables, warnings);
    const sourceSingletons = freshSingletons();
    restorePlainState(plain, sourceSingletons);
    const sourceState = normalizeStateForCompare(serializeSingletons(sourceSingletons));
    report.source.tableCounts = countsOf(sourceState);
    report.source.stateHash = sha256Buffer(Buffer.from(stableStringify(sourceState), "utf8"));

    await provisionTargetDatabase(adminUrl, dbName, env);
    const appUrl = buildUrl(adminUrl, "ocr_app", passwordFor(ROLES[0], env), dbName);
    const migratorUrl = buildUrl(adminUrl, "ocr_migrator", passwordFor(ROLES[1], env), dbName);
    migClient = new Client({ connectionString: migratorUrl });
    await migClient.connect();
    await runMigrations(migClient);

    manager = new PostgresPersistenceManager({
      config: loadPostgresConfig({ POSTGRES_ENABLED: "true", DATABASE_URL: appUrl }),
    });
    await manager.open();
    const saveResults = await manager.saveAll(sourceSingletons);
    report.target.saveAll = saveResults;

    // Reload through a fresh manager + singletons (restart simulation).
    const verifyManager = new PostgresPersistenceManager({
      config: loadPostgresConfig({ POSTGRES_ENABLED: "true", DATABASE_URL: appUrl }),
    });
    await verifyManager.open();
    try {
      const targetSingletons = freshSingletons();
      await verifyManager.loadAll(targetSingletons);
      const targetState = normalizeStateForCompare(serializeSingletons(targetSingletons));
      report.target.stateHash = sha256Buffer(Buffer.from(stableStringify(targetState), "utf8"));
      report.target.tableCounts = countsOf(targetState);

      const pgCounts = {};
      for (const [label, table] of PG_TABLE_COUNTS) {
        const { rows } = await migClient.query(`SELECT count(*)::int AS n FROM ${table}`);
        pgCounts[label] = rows[0].n;
      }
      report.target.pgTableCounts = pgCounts;

      const sourceCounts = report.source.tableCounts;
      const targetCounts = report.target.tableCounts;
      const sourceHashes = collectionHashes(sourceState);
      const targetHashes = collectionHashes(targetState);
      report.comparison.sourceHashes = sourceHashes;
      report.comparison.targetHashes = targetHashes;

      const mismatches = [];
      let countsOk = true;
      let hashesOk = true;
      for (const [name] of COLLECTIONS) {
        if (sourceCounts[name] !== targetCounts[name]) {
          countsOk = false;
          const missing = [...idsOf(sourceState, name)].filter((id) => !idsOf(targetState, name).has(id));
          const extra = [...idsOf(targetState, name)].filter((id) => !idsOf(sourceState, name).has(id));
          mismatches.push({
            collection: name,
            kind: "count",
            sourceCount: sourceCounts[name],
            targetCount: targetCounts[name],
            missingIds: missing.slice(0, 20),
            extraIds: extra.slice(0, 20),
            knownDefect: classifyKnownDefect(name, missing, sourceState),
          });
        } else if (sourceHashes[name] !== targetHashes[name]) {
          hashesOk = false;
          mismatches.push({ collection: name, kind: "hash", sourceHash: sourceHashes[name], targetHash: targetHashes[name], knownDefect: null });
        }
      }
      report.comparison.countsMatch = countsOk;
      report.comparison.hashesMatch = hashesOk;
      report.comparison.mismatches = mismatches;
      const onlyKnown = mismatches.length > 0 && mismatches.every((m) => m.knownDefect);
      report.result = mismatches.length === 0 ? "PASS" : (onlyKnown ? "PASS_WITH_KNOWN_DEFECTS" : "FAIL");
    } finally {
      try { await verifyManager.close(); } catch (e) { /* ignore */ }
    }
  } catch (err) {
    report.error = redactSecrets(err && err.message);
    report.result = "FAIL";
  } finally {
    if (manager) { try { await manager.close(); } catch (e) { /* ignore */ } }
    if (migClient) { try { await migClient.end(); } catch (e) { /* ignore */ } }
    if (!keepDb && report.target.database) {
      try { await dropDatabase(adminUrl, dbName); report.target.dropped = true; }
      catch (e) { warnings.push(`Target database cleanup failed for ${dbName}: ${redactSecrets(e.message)}`); }
    }
    if (ownCopyDir) {
      try { fs.rmSync(copyDir, { recursive: true, force: true }); } catch (e) { /* ignore */ }
    }
  }

  if (options.reportPath) {
    const reportDir = path.dirname(path.resolve(options.reportPath));
    fs.mkdirSync(reportDir, { recursive: true });
    const bytes = Buffer.from(`${JSON.stringify(report, null, 2)}\n`, "utf8");
    fs.writeFileSync(options.reportPath, bytes);
    fs.writeFileSync(`${options.reportPath}.sha256`, `${sha256Buffer(bytes)}  ${path.basename(options.reportPath)}\n`);
    report.reportSha256 = sha256Buffer(bytes);
  }
  return report;
}

function parseArgs(argv) {
  const opts = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--sqlite") opts.sqlitePath = argv[++i];
    else if (a === "--admin-url") opts.adminUrl = argv[++i];
    else if (a === "--report") opts.reportPath = argv[++i];
    else if (a === "--copy-dir") opts.copyDir = argv[++i];
    else if (a === "--keep-db") opts.keepDb = true;
    else if (a === "--help" || a === "-h") opts.help = true;
    else throw new Error(`Unknown argument: ${a}`);
  }
  return opts;
}

async function main() {
  let opts;
  try {
    opts = parseArgs(process.argv.slice(2));
  } catch (e) {
    console.error(e.message);
    console.error("Usage: node scripts/postgres-migrate-sqlite.js --sqlite <db-path> [--admin-url <url>] [--report <path>] [--copy-dir <dir>] [--keep-db]");
    process.exit(1);
  }
  if (opts.help || !opts.sqlitePath) {
    console.error("Usage: node scripts/postgres-migrate-sqlite.js --sqlite <db-path> [--admin-url <url>] [--report <path>] [--copy-dir <dir>] [--keep-db]");
    process.exit(opts.help ? 0 : 1);
  }
  if (!opts.reportPath) {
    opts.reportPath = path.join(process.cwd(), `postgres-migration-report-${Date.now()}.json`);
  }
  const report = await runMigration(opts);
  console.log(`SQLite->PostgreSQL rehearsal: ${report.result}`);
  console.log(`  source schema_version=${report.source.schemaVersion} integrity=${report.source.integrity}`);
  console.log(`  target database=${report.target.database} kept=${report.target.kept}`);
  console.log(`  countsMatch=${report.comparison.countsMatch} hashesMatch=${report.comparison.hashesMatch}`);
  for (const m of report.comparison.mismatches) {
    console.log(`  mismatch[${m.collection}/${m.kind}] source=${m.sourceCount} target=${m.targetCount}${m.knownDefect ? ` knownDefect=${m.knownDefect}` : ""}`);
  }
  for (const w of report.warnings) console.log(`  warning: ${w}`);
  if (report.error) console.log(`  error: ${report.error}`);
  console.log(`  report: ${opts.reportPath}`);
  console.log(`  report sha256: ${report.reportSha256} (sidecar: ${opts.reportPath}.sha256)`);
  process.exit(report.result === "FAIL" ? 2 : 0);
}

if (require.main === module) {
  main().catch((e) => {
    console.error(`migration rehearsal failed: ${redactSecrets(e && e.message)}`);
    process.exit(1);
  });
}

module.exports = {
  runMigration,
  copySqliteTrio,
  readSqliteCopy,
  sqliteRowsToPlainState,
  normalizeStateForCompare,
  countsOf,
  collectionHashes,
  classifyKnownDefect,
  EXPECTED_SCHEMA_VERSION,
  DEFAULT_ADMIN_URL,
};
