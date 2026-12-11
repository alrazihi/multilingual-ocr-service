// End-to-end persistence test: write to DB, reload fresh instance, verify data survives
const fs = require("fs");
const path = require("path");
const os = require("os");
const assert = require("node:assert/strict");

process.env.PERSISTENCE_ENABLED = "true";
process.env.DATABASE_PATH = path.join(os.tmpdir(), `ocr-persistence-e2e-${Date.now()}.db`);

const { SQLitePersistenceManager } = require("../src/modules/persistence/persistence-manager");
const { DocumentRepository } = require("../src/modules/document-repository/repository");
const { WorkflowEngine } = require("../src/modules/review-workstation/workflow");
const { CorrectionStore } = require("../src/modules/review-workstation/corrections");
const { AuditTrail } = require("../src/modules/review-workstation/audit");

const DB_PATH = process.env.DATABASE_PATH;

async function main() {
  // Phase 1: create state, save
  const repo1 = new DocumentRepository({});
  await repo1.createTenant({ id: "tenant-1", name: "Tenant 1" });
  await repo1.registerDocument({ tenantId: "tenant-1", title: "Survivor Doc" });
  const wf1 = new WorkflowEngine();
  const task = wf1.createTask({ documentId: "doc-x", reviewer: "u1" });
  wf1.start(task.id, "u1");
  const corr1 = new CorrectionStore();
  corr1.create({ documentId: "doc-x", originalOcrVersion: 1, type: "text", targetId: "t1", originalValue: "a", correctedValue: "b", correctedBy: "u1" });
  const aud1 = new AuditTrail();
  aud1.log({ documentId: "doc-x", action: "test", userId: "u1" });

  const m1 = new SQLitePersistenceManager({ dbPath: DB_PATH });
  m1.open();
  m1.saveAll({ repository: repo1, workflow: wf1, correctionStore: corr1, auditTrail: aud1 });
  m1.close();

  // Phase 2: fresh instances, load from same DB
  const repo2 = new DocumentRepository({});
  const wf2 = new WorkflowEngine();
  const corr2 = new CorrectionStore();
  const aud2 = new AuditTrail();

  const m2 = new SQLitePersistenceManager({ dbPath: DB_PATH });
  m2.open();
  m2.loadAll({ repository: repo2, workflow: wf2, correctionStore: corr2, auditTrail: aud2 });
  m2.close();

  // Verify documents survived
  const docs = repo2.listDocuments("tenant-1");
  assert.ok(docs.length >= 1, "documents should persist across restart");
  assert.ok(docs.some(d => d.title === "Survivor Doc"), "survivor doc present");
  console.log("PASS: documents persisted across restart");

  // Verify workflow tasks survived
  assert.ok(wf2.tasks.size >= 1, "workflow tasks should persist");
  console.log("PASS: workflow tasks persisted across restart");

  // Verify corrections survived
  let found = false;
  for (const [, m] of corr2.corrections.entries()) {
    for (const [, c] of m.entries()) {
      if (c.correctedValue === "b") found = true;
    }
  }
  assert.ok(found, "corrections should persist");
  console.log("PASS: corrections persisted across restart");

  // Verify audit survived
  const auditDocs = aud2.getForDocument("doc-x");
  assert.ok(auditDocs.length >= 1, "audit entries should persist");
  console.log("PASS: audit entries persisted across restart");

  // Cleanup
  if (fs.existsSync(DB_PATH)) fs.unlinkSync(DB_PATH);

  console.log("\nAll end-to-end persistence checks passed.");
}

main().catch(e => { console.error("FAIL:", e); process.exit(1); });
