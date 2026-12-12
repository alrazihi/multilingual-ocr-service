/**
 * PostgreSQL adapter benchmark (Phase 4C.1 Gate 7).
 *
 * Provisions a disposable database (ocr_bench_<pid>_<rand>), applies the
 * versioned migrations, seeds domain state through the unchanged domain
 * classes, and measures:
 *   1. slice_write_ms      — incremental single-document saveAll (the same
 *                            tenant-slice transaction the durable boundary
 *                            commits per mutation).
 *   2. hydration_ms        — full loadAll into fresh singletons (restart).
 *   3. snapshot_diff_ms    — in-memory serializeSingletons + diffStates at
 *                            the seeded scale (the O(state) Gate 4 cost, L4).
 *   4. point_read_ms       — PK point read as ocr_app under tenant RLS.
 *
 * Output is JSON (stdout, or --report <path>). No secrets are printed.
 * The disposable database is dropped unless --keep-db is passed.
 *
 * Usage:
 *   node scripts/postgres-bench.js [--docs <n>] [--iterations <n>]
 *       [--admin-url <url>] [--keep-db] [--report <path>]
 *
 * Exit codes: 0 = ok, 1 = error.
 */
"use strict";
const crypto = require("crypto");
const fs = require("fs");
const { Client } = require("pg");
const { loadPostgresConfig, redactSecrets } = require("../src/modules/persistence/postgres/config");
const { runMigrations } = require("../src/modules/persistence/postgres/migrate");
const { PostgresPersistenceManager } = require("../src/modules/persistence/postgres/pg-persistence-manager");
const { serializeSingletons, diffStates } = require("../src/modules/persistence/postgres/serialize");
const { DocumentRepository } = require("../src/modules/document-repository/repository");
const { WorkflowEngine } = require("../src/modules/review-workstation/workflow");
const { CorrectionStore } = require("../src/modules/review-workstation/corrections");
const { AuditTrail } = require("../src/modules/review-workstation/audit");

const DEFAULT_ADMIN_URL = "postgres://postgres@127.0.0.1:5432/postgres";
const ROLES = [
  { name: "ocr_app", passwordEnv: "PHASE4C_TEST_APP_PASSWORD", defaultPassword: "phase4c_test_app_pw", attrs: "LOGIN NOSUPERUSER NOBYPASSRLS" },
  { name: "ocr_migrator", passwordEnv: "PHASE4C_TEST_MIGRATOR_PASSWORD", defaultPassword: "phase4c_test_migrator_pw", attrs: "LOGIN NOSUPERUSER BYPASSRLS" },
  { name: "ocr_backup", passwordEnv: "PHASE4C_TEST_BACKUP_PASSWORD", defaultPassword: "phase4c_test_backup_pw", attrs: "LOGIN NOSUPERUSER BYPASSRLS" },
];

function sqlLiteral(v) { return `'${String(v).replace(/'/g, "''")}'`; }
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
function stats(samples) {
  const sorted = samples.slice().sort((a, b) => a - b);
  const at = (p) => sorted[Math.min(sorted.length - 1, Math.max(0, Math.floor(p * sorted.length)))];
  const sum = samples.reduce((a, b) => a + b, 0);
  return {
    iterations: samples.length,
    minMs: round(sorted[0]),
    medianMs: round(at(0.5)),
    p95Ms: round(at(0.95)),
    maxMs: round(sorted[sorted.length - 1]),
    meanMs: round(sum / samples.length),
  };
}
function round(n) { return Math.round(n * 1000) / 1000; }

async function ensureRoles(admin, env) {
  await admin.query("SELECT pg_advisory_lock($1)", [727272]);
  try {
    for (const role of ROLES) {
      const pw = passwordFor(role, env);
      const { rows } = await admin.query("SELECT 1 FROM pg_roles WHERE rolname = $1", [role.name]);
      if (rows.length === 0) await admin.query(`CREATE ROLE ${role.name} ${role.attrs} PASSWORD ${sqlLiteral(pw)}`);
      else await admin.query(`ALTER ROLE ${role.name} PASSWORD ${sqlLiteral(pw)}`);
    }
  } finally {
    await admin.query("SELECT pg_advisory_unlock($1)", [727272]);
  }
}

function freshSingletons() {
  return {
    repository: new DocumentRepository({}),
    workflow: new WorkflowEngine(),
    correctionStore: new CorrectionStore(),
    auditTrail: new AuditTrail(),
  };
}

async function main() {
  const args = process.argv.slice(2);
  const opts = { docs: 200, iterations: 20, keepDb: false };
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "--docs") opts.docs = Number(args[++i]);
    else if (a === "--iterations") opts.iterations = Number(args[++i]);
    else if (a === "--admin-url") opts.adminUrl = args[++i];
    else if (a === "--report") opts.reportPath = args[++i];
    else if (a === "--keep-db") opts.keepDb = true;
    else throw new Error(`Unknown argument: ${a}`);
  }
  if (!Number.isInteger(opts.docs) || opts.docs < 1 || opts.docs > 100000) throw new Error("--docs must be an integer in [1, 100000]");
  if (!Number.isInteger(opts.iterations) || opts.iterations < 1 || opts.iterations > 10000) throw new Error("--iterations must be an integer in [1, 10000]");

  const env = process.env;
  const adminUrl = opts.adminUrl || env.PHASE4C_TEST_ADMIN_URL || DEFAULT_ADMIN_URL;
  const dbName = `ocr_bench_${process.pid}_${crypto.randomBytes(4).toString("hex")}`;

  const admin = new Client({ connectionString: adminUrl, connectionTimeoutMillis: 5000 });
  await admin.connect();
  let manager = null;
  const mig = new Client({ connectionString: buildUrl(adminUrl, "ocr_migrator", passwordFor(ROLES[1], env), dbName) });
  try {
    await ensureRoles(admin, env);
    await admin.query(`CREATE DATABASE ${dbName} OWNER ocr_migrator`);
    await mig.connect();
    await runMigrations(mig);

    const appUrl = buildUrl(adminUrl, "ocr_app", passwordFor(ROLES[0], env), dbName);
    manager = new PostgresPersistenceManager({
      config: loadPostgresConfig({ POSTGRES_ENABLED: "true", DATABASE_URL: appUrl }),
    });
    await manager.open();

    // Seed via unchanged domain classes.
    const S = freshSingletons();
    await S.repository.createTenant({ id: "bench_t1", name: "Bench" });
    const docIds = [];
    for (let i = 0; i < opts.docs; i++) {
      const doc = await S.repository.registerDocument({
        tenantId: "bench_t1",
        title: `Bench Doc ${i}`,
        extractedText: `benchmark OCR payload ${i} ${"x".repeat(64)}`,
        createdBy: "bench",
      });
      docIds.push(doc.id);
      if (i % 10 === 0) await S.repository.createVersion("bench_t1", doc.id, { createdBy: "bench" });
    }
    const seedStart = performance.now();
    const seeded = await manager.saveAll(S);
    const seedMs = performance.now() - seedStart;
    if (seeded.failed.length > 0) throw new Error(`seed saveAll failed: ${JSON.stringify(seeded.failed)}`);

    // 1. Incremental single-document slice writes.
    const writeSamples = [];
    for (let i = 0; i < opts.iterations; i++) {
      const doc = S.repository.getDocument("bench_t1", docIds[i % docIds.length]);
      doc.metadata = { ...doc.metadata, benchMarker: i };
      const t0 = performance.now();
      await manager.saveAll(S);
      writeSamples.push(performance.now() - t0);
    }

    // 2. Full hydration (restart).
    const hydrationSamples = [];
    for (let i = 0; i < Math.min(opts.iterations, 10); i++) {
      const S2 = freshSingletons();
      const t0 = performance.now();
      await manager.loadAll(S2);
      hydrationSamples.push(performance.now() - t0);
      if (S2.repository.listDocuments("bench_t1", { limit: opts.docs }).length !== opts.docs) {
        throw new Error("hydration document count mismatch");
      }
    }

    // 3. In-memory snapshot + diff at seeded scale (no DB round-trip).
    const snapSamples = [];
    for (let i = 0; i < opts.iterations; i++) {
      const t0 = performance.now();
      const after = serializeSingletons(S);
      const before = serializeSingletons(S);
      diffStates(before, after);
      snapSamples.push(performance.now() - t0);
    }

    // 4. Point reads as ocr_app under tenant RLS context.
    const readSamples = [];
    const targetId = docIds[0];
    for (let i = 0; i < opts.iterations; i++) {
      const t0 = performance.now();
      await manager.pool.withTransaction(async (client) => {
        const { rows } = await client.query(
          "SELECT title FROM documents WHERE tenant_id = $1 AND id = $2", ["bench_t1", targetId]
        );
        if (rows.length !== 1) throw new Error("point read miss");
      }, {
        setup: async (client) => { await client.query("SELECT set_config('app.tenant_id', $1, true)", ["bench_t1"]); },
      });
      readSamples.push(performance.now() - t0);
    }

    const result = {
      tool: "postgres-bench",
      phase: "4C.1 Gate 7",
      generatedAt: new Date().toISOString(),
      database: dbName,
      kept: opts.keepDb,
      documents: opts.docs,
      versionsSeeded: Math.ceil(opts.docs / 10),
      seedSaveAllMs: round(seedMs),
      workloads: {
        slice_write: stats(writeSamples),
        hydration_loadAll: stats(hydrationSamples),
        snapshot_diff_inmemory: stats(snapSamples),
        point_read_rls: stats(readSamples),
      },
      notes: [
        "slice_write is the per-mutation commit cost of the Gate 4 durable boundary (single tenant, one document).",
        "snapshot_diff_inmemory is the O(state) L4 cost paid per mutation before the slice write.",
      ],
    };

    const json = `${JSON.stringify(result, null, 2)}\n`;
    if (opts.reportPath) fs.writeFileSync(opts.reportPath, json);
    process.stdout.write(json);
    return result;
  } finally {
    if (manager) { try { await manager.close(); } catch (e) { /* ignore */ } }
    try { await mig.end(); } catch (e) { /* ignore */ }
    if (!opts.keepDb) {
      try {
        await admin.query("SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname=$1 AND pid<>pg_backend_pid()", [dbName]);
        await admin.query(`DROP DATABASE IF EXISTS ${dbName}`);
      } catch (e) { /* ignore */ }
    }
    try { await admin.end(); } catch (e) { /* ignore */ }
  }
}

if (require.main === module) {
  main().catch((e) => {
    console.error(`postgres-bench failed: ${redactSecrets(e && e.message)}`);
    process.exit(1);
  });
}

module.exports = { main, stats };
