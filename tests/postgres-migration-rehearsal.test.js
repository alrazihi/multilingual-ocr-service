/**
 * Phase 4C.1 Gate 6 — SQLite -> PostgreSQL migration rehearsal + recovery.
 * Proves: trio copy + schema_version validation; counts/hashes verified
 * after a full PG round-trip; source file untouched; restart reload from
 * the migrated database; pg_dump/pg_restore drill into a fresh database.
 * Known-defect mismatches (D1 holds, L1 audit, L2 policies) are classified,
 * never silently dropped.
 */
const { describe, test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const { spawnSync } = require("child_process");
const { Client } = require("pg");
const { DatabaseSync } = require("node:sqlite");
const { provision } = require("./helpers/postgres-test-env");
const { SQLitePersistenceManager } = require("../src/modules/persistence/persistence-manager");
const { DocumentRepository } = require("../src/modules/document-repository/repository");
const { WorkflowEngine } = require("../src/modules/review-workstation/workflow");
const { CorrectionStore } = require("../src/modules/review-workstation/corrections");
const { AuditTrail } = require("../src/modules/review-workstation/audit");
const { loadPostgresConfig } = require("../src/modules/persistence/postgres/config");
const { PostgresPersistenceManager } = require("../src/modules/persistence/postgres/pg-persistence-manager");
const migration = require("../scripts/postgres-migrate-sqlite");

let env;
let sqlitePath;
let sourceHashBefore;
let report;
let reportPath;
let keptDbName;
let seededDoc1Id;
let seededTaskId;
let tmpDir;

function withDb(urlString, dbName) {
  const u = new URL(urlString);
  u.pathname = `/${dbName}`;
  return u.toString();
}
function sha256File(p) {
  return crypto.createHash("sha256").update(fs.readFileSync(p)).digest("hex");
}

async function dropDb(adminUrl, dbName) {
  const c = new Client({ connectionString: adminUrl, connectionTimeoutMillis: 5000 });
  await c.connect();
  try {
    await c.query("SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname=$1 AND pid<>pg_backend_pid()", [dbName]);
    await c.query(`DROP DATABASE IF EXISTS ${dbName}`);
  } finally {
    try { await c.end(); } catch (e) { /* ignore */ }
  }
}

function requirePg(t) {
  if (!env || !env.available) { t.skip(`PostgreSQL unavailable: ${env ? env.reason : "not provisioned"}`); return false; }
  return true;
}

before(async () => {
  env = await provision();
  if (!env.available) return;
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ocr-gate6-"));
  sqlitePath = path.join(tmpDir, "source.db");

  const manager = new SQLitePersistenceManager({ dbPath: sqlitePath });
  const repository = new DocumentRepository({});
  const workflow = new WorkflowEngine();
  const correctionStore = new CorrectionStore();
  const auditTrail = new AuditTrail();

  await repository.createTenant({ id: "mig_t1", name: "Mig Tenant" });
  const doc1 = await repository.registerDocument({
    tenantId: "mig_t1", title: "Migration Doc", extractedText: "migrate-me-077", createdBy: "seed",
  });
  const doc2 = await repository.registerDocument({
    tenantId: "mig_t1", title: "Second Doc", extractedText: "second-077", createdBy: "seed",
  });
  void doc2;
  seededDoc1Id = doc1.id;
  await repository.createVersion("mig_t1", doc1.id, { createdBy: "seed" });

  repository.createRetentionPolicy({ id: "pol_mig", name: "Keep 30d", conditions: { ageInDays: 30 }, action: "archive" });
  await repository.assignRetentionPolicy("mig_t1", doc1.id, "pol_mig");
  repository.createRetentionPolicy({ id: "pol_orphan", name: "Orphan", conditions: {}, action: "archive" });

  repository.createLegalHold({ id: "hold_mig", name: "Case 077", reason: "litigation" });
  await repository.applyLegalHold("mig_t1", doc1.id, "hold_mig");

  correctionStore.create({
    documentId: doc1.id, type: "text", targetId: "f1",
    originalValue: "migrate-me-077", correctedValue: "fixed-077",
    reason: "typo", correctedBy: "seed", originalOcrVersion: 1,
  });

  const task = workflow.createTask({ documentId: doc1.id, reviewer: "rev1", assignedTo: "rev1" });
  seededTaskId = task.id;
  workflow.assign(task.id, "rev1", "assign");
  workflow.start(task.id, "rev1");
  workflow.addNote(task.id, "rev1", "looks fine");

  auditTrail.log({ documentId: doc1.id, taskId: task.id, userId: "rev1", action: "review.started", details: {} });
  auditTrail.log({ userId: "system", action: "global.event", details: {} });

  manager.saveAll({ repository, workflow, correctionStore, auditTrail });
  manager.close();
  sourceHashBefore = sha256File(sqlitePath);
});

after(async () => {
  if (keptDbName && env && env.available) {
    try { await dropDb(env.adminUrl, keptDbName); } catch (e) { /* ignore */ }
  }
  if (tmpDir) { try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (e) { /* ignore */ } }
  if (env && env.available) await env.cleanup();
});

describe("Gate 6: migration rehearsal (SQLite -> PostgreSQL)", () => {
  test("trio copy + schema_version 1 + counts/hashes verified, source untouched", async (t) => {
    if (!requirePg(t)) return;
    reportPath = path.join(tmpDir, "migration-report.json");
    report = await migration.runMigration({
      sqlitePath,
      adminUrl: env.adminUrl,
      reportPath,
      keepDb: true,
    });
    keptDbName = report.target.database;

    assert.equal(report.source.schemaVersion, 1);
    assert.equal(report.source.integrity, "ok");
    assert.ok(report.source.copiedFiles.length >= 1, "main db file copied");
    assert.ok(report.source.copiedFiles.every((f) => typeof f.sha256 === "string" && f.sha256.length === 64));

    // Core collections migrate exactly.
    for (const name of ["tenants", "documents", "versions", "tasks", "assignments", "records", "corrections"]) {
      assert.equal(report.target.tableCounts[name], report.source.tableCounts[name], `${name} count`);
      assert.equal(report.comparison.targetHashes[name], report.comparison.sourceHashes[name], `${name} hash`);
    }
    assert.equal(report.source.tableCounts.documents, 2);
    assert.ok(report.source.tableCounts.versions >= 1);
    assert.equal(report.source.tableCounts.tasks, 1);
    assert.equal(report.source.tableCounts.corrections, 1);

    // Only known-defect mismatches allowed, each classified.
    assert.ok(
      report.result === "PASS_WITH_KNOWN_DEFECTS" || report.result === "PASS",
      `result=${report.result} mismatches=${JSON.stringify(report.comparison.mismatches)} error=${report.error}`
    );
    for (const m of report.comparison.mismatches) {
      assert.ok(["holds", "policies", "auditEntries"].includes(m.collection), `unexpected mismatch collection ${m.collection}`);
      assert.ok(m.knownDefect, `mismatch in ${m.collection} must be classified: ${JSON.stringify(m)}`);
    }
    assert.ok(report.warnings.some((w) => w.includes("D1")), "D1 warning expected for hold membership loss");
    assert.ok(report.warnings.some((w) => w.includes("D4")), "D4 warning expected");
    assert.ok(report.warnings.some((w) => w.includes("D5")), "D5 warning expected");

    // Sidecar covers exact report bytes.
    const sidecar = fs.readFileSync(`${reportPath}.sha256`, "utf8").trim();
    assert.ok(sidecar.startsWith(sha256File(reportPath)), "sidecar sha256 matches report file");

    // Source untouched by the rehearsal.
    assert.equal(sha256File(sqlitePath), sourceHashBefore, "source SQLite file must be unchanged");
  });

  test("restart reload from migrated database (fresh manager + singletons)", async (t) => {
    if (!requirePg(t)) return;
    assert.ok(keptDbName, "migration test must run first and keep its database");
    const manager = new PostgresPersistenceManager({
      config: loadPostgresConfig({ POSTGRES_ENABLED: "true", DATABASE_URL: withDb(env.appUrl, keptDbName) }),
    });
    await manager.open();
    try {
      const S = {
        repository: new DocumentRepository({}),
        workflow: new WorkflowEngine(),
        correctionStore: new CorrectionStore(),
        auditTrail: new AuditTrail(),
      };
      await manager.loadAll(S);
      const doc = S.repository.getDocument("mig_t1", seededDoc1Id);
      assert.ok(doc, "migrated document reloads after restart");
      assert.equal(doc.extractedText, "migrate-me-077", "original OCR verbatim, not overwritten by correction");
      assert.equal(doc.retentionPolicy, "pol_mig");
      // D1 consequence: hold membership was lost in the SQLite source itself;
      // the hold definition does not migrate (no member documents). The
      // document's legalHold flag DOES migrate.
      assert.equal(doc.legalHold, true);
      const corr = S.correctionStore.getByTarget(seededDoc1Id, "f1");
      assert.equal(corr.length, 1);
      assert.equal(corr[0].correctedValue, "fixed-077");
      const task = S.workflow.getTask(seededTaskId);
      assert.ok(task, "migrated task reloads");
      assert.ok(["in_progress", "pending"].includes(task.state), `task state=${task.state}`);
      assert.equal(S.workflow.getTasksByDocument(seededDoc1Id).length, 1, "D3: docTasks rebuilt on PG load");
    } finally {
      await manager.close();
    }
  });

  test("pg_dump / pg_restore drill into a fresh database", async (t) => {
    if (!requirePg(t)) return;
    assert.ok(keptDbName, "migration test must run first and keep its database");
    const versionCheck = spawnSync("pg_dump", ["--version"], { encoding: "utf8" });
    if (versionCheck.error || versionCheck.status !== 0) {
      t.skip("pg_dump not available on this host");
      return;
    }
    // Cross-major pg_dump/pg_restore is unsupported against an older server:
    // e.g. pg_restore 18 emits SET transaction_timeout, a GUC unknown to a
    // PG16 server, and the restore aborts. Skip explicitly on major mismatch
    // (matching majors - local PG16 tools, CI-pinned client - still drill).
    const clientMajor = Number((((versionCheck.stdout || "") + (versionCheck.stderr || "")).match(/(\d+)\./) || [])[1]);
    const probe = new Client({ connectionString: env.adminUrl, connectionTimeoutMillis: 5000 });
    await probe.connect();
    let serverMajor;
    try {
      const { rows } = await probe.query("SELECT current_setting('server_version_num') AS n");
      serverMajor = Math.floor(Number(rows[0].n) / 10000);
    } finally {
      await probe.end();
    }
    if (clientMajor && serverMajor && clientMajor !== serverMajor) {
      t.skip(`pg_dump major ${clientMajor} does not match PostgreSQL server major ${serverMajor}; cross-major restore unsupported`);
      return;
    }
    const dumpPath = path.join(tmpDir, "migrated.dump");
    const migratorUrl = withDb(env.migratorUrl, keptDbName);
    const dump = spawnSync("pg_dump", ["-Fc", "-f", dumpPath, "--dbname", migratorUrl], { encoding: "utf8" });
    assert.equal(dump.status, 0, `pg_dump failed: ${dump.stderr}`);
    assert.ok(fs.statSync(dumpPath).size > 0);

    const restoreDb = `ocr_restore_${crypto.randomBytes(4).toString("hex")}`;
    const admin = new Client({ connectionString: env.adminUrl, connectionTimeoutMillis: 5000 });
    await admin.connect();
    try {
      await admin.query(`CREATE DATABASE ${restoreDb} OWNER ocr_migrator`);
    } finally {
      await admin.end();
    }
    try {
      const restore = spawnSync("pg_restore", ["--no-owner", "--dbname", withDb(env.migratorUrl, restoreDb), dumpPath], { encoding: "utf8" });
      assert.equal(restore.status, 0, `pg_restore failed: ${restore.stderr}`);

      const manager = new PostgresPersistenceManager({
        config: loadPostgresConfig({ POSTGRES_ENABLED: "true", DATABASE_URL: withDb(env.appUrl, restoreDb) }),
      });
      await manager.open();
      try {
        const S = {
          repository: new DocumentRepository({}),
          workflow: new WorkflowEngine(),
          correctionStore: new CorrectionStore(),
          auditTrail: new AuditTrail(),
        };
        await manager.loadAll(S);
        assert.equal(S.repository.listDocuments("mig_t1").length, 2, "restored DB reloads both documents");
        const doc = S.repository.getDocument("mig_t1", seededDoc1Id);
        assert.equal(doc.extractedText, "migrate-me-077");
        assert.equal(S.correctionStore.getByTarget(seededDoc1Id, "f1").length, 1);
      } finally {
        await manager.close();
      }
    } finally {
      await dropDb(env.adminUrl, restoreDb);
    }
  });

  test("schema_version guard and missing-source refusal", async (t) => {
    if (!requirePg(t)) return;
    // Build a copy with a bogus schema version; the reader must refuse.
    const bogusPath = path.join(tmpDir, "bogus.db");
    const db = new DatabaseSync(bogusPath);
    db.exec("CREATE TABLE schema_version (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL);");
    db.prepare("INSERT INTO schema_version VALUES (2, 'now')").run();
    db.close();
    assert.throws(() => migration.readSqliteCopy(bogusPath), /schema_version is 2/);

    await assert.rejects(
      migration.runMigration({ sqlitePath: path.join(tmpDir, "does-not-exist.db"), adminUrl: env.adminUrl }),
      /not found/
    );
  });

  test("D1 normalization: non-array documentIds -> [] + warning (unit)", () => {
    const warnings = [];
    const state = migration.sqliteRowsToPlainState({
      legal_holds: [{ id: "h1", data: JSON.stringify({ id: "h1", name: "H", documentIds: {} }) }],
      tenants: [], documents: [], document_versions: [], retention_policies: [],
      review_tasks: [], review_assignments: [], review_records: [], corrections: [], audit_log: [],
    }, warnings);
    assert.deepEqual(state.holds[0].documentIds, []);
    assert.ok(warnings.some((w) => w.includes("D1")));
  });
});
