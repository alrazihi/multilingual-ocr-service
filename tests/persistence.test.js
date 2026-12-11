// tests/persistence.test.js
const { test, describe, before, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const os = require("os");

const { SQLitePersistenceManager } = require("../src/modules/persistence/persistence-manager");
const { DocumentRepository } = require("../src/modules/document-repository/repository");
const { WorkflowEngine } = require("../src/modules/review-workstation/workflow");
const { CorrectionStore } = require("../src/modules/review-workstation/corrections");
const { AuditTrail } = require("../src/modules/review-workstation/audit");

function tmpDbPath() {
  return path.join(
    os.tmpdir(),
    `ocr-persistence-test-${Date.now()}-${Math.random()}.db`
  );
}

describe("SQLite Persistence — Phase 4B", () => {
  let dbPath;
  let manager;
  let repository;
  let workflow;
  let correctionStore;
  let auditTrail;

  before(async () => {
    dbPath = tmpDbPath();
    manager = new SQLitePersistenceManager({ dbPath });
    repository = new DocumentRepository({});
    workflow = new WorkflowEngine();
    correctionStore = new CorrectionStore();
    auditTrail = new AuditTrail();

    // Create a tenant
    await repository.createTenant({ id: "test-tenant-persist", name: "Persist Test" });

    // Register a document
    const doc = await repository.registerDocument({
      tenantId: "test-tenant-persist",
      title: "Persistence Test Doc",
      extractedText: "Hello persistence world",
    });

    // Create version
    await repository.createVersion("test-tenant-persist", doc.id, {
      content: "version content",
    });

    // Create review task
    const task = workflow.createTask({
      documentId: doc.id,
      reviewer: "reviewer-1",
    });

    // Start task
    workflow.start(task.id, "reviewer-1");

    // Add correction
    const corr = correctionStore.create({
      documentId: doc.id,
      originalOcrVersion: 1,
      type: "text",
      targetId: "t1",
      originalValue: "Hello",
      correctedValue: "Helloo",
      correctedBy: "reviewer-1",
    });

    // Log audit
    auditTrail.log({
      documentId: doc.id,
      taskId: task.id,
      userId: "reviewer-1",
      action: "correction_added",
      details: { correctionId: corr.id },
    });
  });

  after(() => {
    if (manager) manager.close();
    // Small delay to release SQLite file locks on Windows
    if (dbPath && fs.existsSync(dbPath)) {
      try { fs.unlinkSync(dbPath); } catch (e) { /* best effort */ }
    }
  });

  test("creates SQLite database file", () => {
    manager.open();
    const exists = fs.existsSync(dbPath);
    assert.ok(exists, "DB file should exist after open()");
  });

  test("saves repository state", () => {
    manager.saveRepository(repository);
    const rows = manager.db.prepare("SELECT COUNT(*) as c FROM documents").get();
    assert.ok(rows.c >= 1, "documents should be saved");
  });

  test("saves workflow state", () => {
    manager.saveWorkflow(workflow);
    const t = manager.db.prepare("SELECT COUNT(*) as c FROM review_tasks").get();
    assert.ok(t.c >= 1, "review tasks should be saved");
  });

  test("saves corrections", () => {
    manager.saveCorrections(correctionStore);
    const c = manager.db.prepare("SELECT COUNT(*) as c FROM corrections").get();
    assert.ok(c.c >= 1, "corrections should be saved");
  });

  test("loads repository state into fresh instance", () => {
    const newRepo = new DocumentRepository({});
    manager.loadRepository(newRepo);
    // Find the document by title
    const docs = newRepo.listDocuments("test-tenant-persist");
    assert.ok(docs.length >= 1, "documents should be reloaded");
    const titles = docs.map(d => d.title);
    assert.ok(titles.includes("Persistence Test Doc"), "correct document reloaded");
  });

  test("loads workflow state into fresh instance", () => {
    const newWorkflow = new WorkflowEngine();
    manager.loadWorkflow(newWorkflow);
    assert.ok(newWorkflow.tasks.size >= 1, "tasks should be reloaded");
  });

  test("loads corrections into fresh instance", () => {
    const newStore = new CorrectionStore();
    manager.loadCorrections(newStore);
    // check via get
    let found = false;
    for (const [docId, m] of newStore.corrections.entries()) {
      for (const [id, c] of m.entries()) {
        if (c.correctedValue === "Helloo") found = true;
      }
    }
    assert.ok(found, "correction should be reloaded");
  });

  test("loads audit trail into fresh instance", () => {
    manager.saveAudit(auditTrail);
    const newAudit = new AuditTrail();
    manager.loadAudit(newAudit);
    assert.ok(newAudit.globalEntries.length >= 1, "audit entries should be reloaded");
  });
});
