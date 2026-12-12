/**
 * Phase 4C.1 Gate 5 — PostgreSQL domain adapter integration.
 * Exercises the UNCHANGED domain classes through PostgresPersistenceManager:
 * round-trip, derived-index rebuild (fixes Baseline D2/D3 for PG), legal-hold
 * Set round-trip (fixes D1 for PG), restart recovery with a fresh manager.
 */
const { describe, test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { Client } = require("pg");
const { provision } = require("./helpers/postgres-test-env");
const { runMigrations } = require("../src/modules/persistence/postgres/migrate");
const { loadPostgresConfig } = require("../src/modules/persistence/postgres/config");
const { PostgresPersistenceManager } = require("../src/modules/persistence/postgres/pg-persistence-manager");
const { DocumentRepository } = require("../src/modules/document-repository/repository");
const { WorkflowEngine } = require("../src/modules/review-workstation/workflow");
const { CorrectionStore } = require("../src/modules/review-workstation/corrections");
const { AuditTrail } = require("../src/modules/review-workstation/audit");

const RAW_OCR = "Raw OCR ñéàü — verbatim\tline2\nwith \"quotes\" and 'apostrophes'";

let env;
let mig;
let manager1;
let S;

function freshSingletons() {
  return {
    repository: new DocumentRepository(),
    workflow: new WorkflowEngine(),
    correctionStore: new CorrectionStore(),
    auditTrail: new AuditTrail(),
  };
}

function makeManager(url) {
  const config = loadPostgresConfig({ POSTGRES_ENABLED: "true", DATABASE_URL: url });
  return new PostgresPersistenceManager({ config });
}

before(async () => {
  env = await provision();
  if (!env.available) return;
  mig = new Client({ connectionString: env.migratorUrl });
  await mig.connect();
  await runMigrations(mig);
  manager1 = makeManager(env.appUrl);
  await manager1.open();
  S = freshSingletons();
  await manager1.loadAll(S); // empty DB: baseline established
});

after(async () => {
  if (manager1) { try { await manager1.close(); } catch (e) { /* ignore */ } }
  if (mig) { try { await mig.end(); } catch (e) { /* ignore */ } }
  if (env && env.available) await env.cleanup();
});

function requirePg(t) {
  if (!env || !env.available) { t.skip(`PostgreSQL unavailable: ${env ? env.reason : "not provisioned"}`); return false; }
  return true;
}

let seededDocId;
let seededTaskId;

describe("Gate 5: adapter round-trip through unchanged domain classes", () => {
  test("persist full domain state (docs/versions/corrections/workflow/holds/policies/audit)", async (t) => {
    if (!requirePg(t)) return;
    const { repository, workflow, correctionStore, auditTrail } = S;
    await repository.createTenant({ id: "pg_t1", name: "Tenant One" });
    const doc = await repository.registerDocument({
      tenantId: "pg_t1", title: "Invoice 1", docType: "invoice",
      content: "base64payload", extractedText: RAW_OCR, createdBy: "user1",
    });
    seededDocId = doc.id;

    await repository.updateOcrResult("pg_t1", doc.id, { text: RAW_OCR, confidence: 0.97 });
    // Route-level "verify" ends in a version snapshot (http-adapter /verify).
    await repository.createVersion("pg_t1", doc.id, { createdBy: "user1" });
    assert.equal(doc.extractedText, RAW_OCR, "original OCR preserved verbatim by domain");

    const policy = repository.createRetentionPolicy({ id: "pol1", name: "Keep 1y", conditions: { ageInDays: 365 }, action: "archive" });
    await repository.assignRetentionPolicy("pg_t1", doc.id, policy.id);

    const hold = repository.createLegalHold({ id: "hold1", name: "Litigation", reason: "case 42" });
    await repository.applyLegalHold("pg_t1", doc.id, hold.id);

    const c1 = correctionStore.create({
      documentId: doc.id, type: "text", targetId: "field_total",
      originalValue: "100.00", correctedValue: "120.00", reason: "misread",
      correctedBy: "reviewer1", originalOcrVersion: 1,
    });
    const c2 = correctionStore.update(doc.id, c1.id, { correctedValue: "125.00", reason: "recheck" });
    assert.equal(c2.version, 2);
    assert.equal(c2.status, "active");

    const task = workflow.createTask({ documentId: doc.id, reviewer: "reviewer1", assignedTo: "reviewer1" });
    seededTaskId = task.id;
    workflow.assign(task.id, "reviewer2", "assign");
    workflow.start(task.id, "reviewer2");
    workflow.addNote(task.id, "reviewer2", "looks good");
    workflow.approve(task.id, "reviewer2");

    auditTrail.log({ documentId: doc.id, taskId: task.id, userId: "reviewer2", action: "review.approved", details: { note: "ok" } });
    auditTrail.log({ documentId: doc.id, userId: "user1", action: "document.verified", details: {} });

    const results = await manager1.saveAll(S);
    assert.deepEqual(results.failed, []);
    assert.ok(results.committed.includes("pg_t1"), `committed=${results.committed}`);
  });

  test("fresh singletons + fresh manager (restart) reload identical state", async (t) => {
    if (!requirePg(t)) return;
    const manager2 = makeManager(env.appUrl);
    await manager2.open();
    try {
      const S2 = freshSingletons();
      await manager2.loadAll(S2);
      const { repository, workflow, correctionStore, auditTrail } = S2;

      const doc = repository.getDocument("pg_t1", seededDocId);
      assert.ok(doc, "document reloaded");
      assert.equal(doc.extractedText, RAW_OCR, "raw OCR verbatim after restart");
      assert.equal(doc.title, "Invoice 1");
      assert.equal(doc.retentionPolicy, "pol1");
      assert.equal(doc.legalHold, true);

      const versions = repository.versionIndex.get(seededDocId) || [];
      assert.ok(versions.length >= 1, `versions reloaded: ${versions.length}`);
      assert.ok(versions.every((v) => v.version >= 1));

      // D2 fix: correction indexes rebuilt (getByTarget/getLatest work post-restart)
      const byTarget = correctionStore.getByTarget(seededDocId, "field_total");
      assert.equal(byTarget.length, 2, "both correction versions reloaded");
      const latest = correctionStore.getLatest(seededDocId, "field_total");
      assert.equal(latest.correctedValue, "125.00");
      assert.equal(correctionStore.getByType(seededDocId, "text").length, 2);

      // D3 fix: workflow derived indexes rebuilt
      assert.equal(workflow.getTasksByDocument(seededDocId).length, 1);
      assert.ok(workflow.getTasksByUser("reviewer2").length >= 1);
      const task = workflow.getTask(seededTaskId);
      assert.equal(task.state, "approved");
      assert.equal(workflow.getHistory(seededTaskId).length >= 3, true);
      assert.equal((workflow.assignments.get(seededTaskId) || []).length, 1); // single explicit assign (createTask adds none)
      assert.equal(workflow.getHistory(seededTaskId).length, 5); // created/assigned/started/note/approved

      // D1 fix: legal hold Set round-trips (SQLite throws on reload)
      const hold = repository.legalHolds.get("hold1");
      assert.ok(hold, "legal hold reloaded");
      assert.ok(hold.documentIds instanceof Set);
      assert.ok(hold.documentIds.has(seededDocId));

      assert.equal(repository.policies.get("pol1")?.name, "Keep 1y");

      const entries = auditTrail.getForDocument(seededDocId);
      assert.ok(entries.length >= 2, `audit entries reloaded: ${entries.length}`);
      assert.ok(entries.some((e) => e.action === "review.approved"));

      // tenant isolation in reloaded state
      assert.equal(repository.getDocument("pg_t2", seededDocId), null);
    } finally {
      await manager2.close();
    }
  });

  test("mutation after reload persists and reloads again (update path)", async (t) => {
    if (!requirePg(t)) return;
    const manager2 = makeManager(env.appUrl);
    await manager2.open();
    try {
      const S2 = freshSingletons();
      await manager2.loadAll(S2);
      const doc = S2.repository.getDocument("pg_t1", seededDocId);
      doc.addAuditEntry({ action: "document.corrected", details: { by: "tester" } });
      const upd = await S2.repository.updateMetadata?.("pg_t1", seededDocId, { title: "Invoice 1 (edited)" });
      if (!upd) doc.title = "Invoice 1 (edited)";
      await manager2.saveAll(S2);

      const manager3 = makeManager(env.appUrl);
      await manager3.open();
      try {
        const S3 = freshSingletons();
        await manager3.loadAll(S3);
        const reloaded = S3.repository.getDocument("pg_t1", seededDocId);
        assert.equal(reloaded.title, "Invoice 1 (edited)");
        const embedded = reloaded.auditTrail || [];
        assert.ok(embedded.some((e) => e.action === "document.corrected"), `embedded audit survived: ${JSON.stringify(embedded)}`);
      } finally {
        await manager3.close();
      }
    } finally {
      await manager2.close();
    }
  });

  test("empty OCR document persists (empty string representable)", async (t) => {
    if (!requirePg(t)) return;
    const { repository } = S;
    const doc = await repository.registerDocument({
      tenantId: "pg_t1", title: "Blank scan", extractedText: "", createdBy: "user1",
    });
    await manager1.saveAll(S);
    const manager4 = makeManager(env.appUrl);
    await manager4.open();
    try {
      const S4 = freshSingletons();
      await manager4.loadAll(S4);
      const reloaded = S4.repository.getDocument("pg_t1", doc.id);
      assert.ok(reloaded);
      assert.ok(reloaded.extractedText === "" || reloaded.extractedText === null, `extractedText=${JSON.stringify(reloaded.extractedText)}`);
    } finally {
      await manager4.close();
    }
  });

  test("second tenant is independently persisted and isolated in DB", async (t) => {
    if (!requirePg(t)) return;
    const { repository } = S;
    await repository.createTenant({ id: "pg_t2", name: "Tenant Two" });
    const doc2 = await repository.registerDocument({
      tenantId: "pg_t2", title: "Other tenant doc", extractedText: "OTHER", createdBy: "user9",
    });
    const results = await manager1.saveAll(S);
    assert.ok(results.committed.includes("pg_t2"));
    // DB-level: t1 doc not visible under t2 (RLS proven in Gate 3; spot-check counts)
    const { rows } = await mig.query(
      "SELECT tenant_id, count(*)::int AS n FROM documents WHERE tenant_id IN ('pg_t1','pg_t2') GROUP BY tenant_id ORDER BY tenant_id"
    );
    assert.equal(rows.find((r) => r.tenant_id === "pg_t2").n, 1);
    assert.ok(rows.find((r) => r.tenant_id === "pg_t1").n >= 2);
    void doc2;
  });
});
