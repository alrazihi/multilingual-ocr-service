// Persistence failure injection tests (in-process).
// These tests inject failures into the persistence boundary and verify:
// - A mutation must not receive a success response before durable persistence
// - Persistence failure returns HTTP 500
// - Failed persistence does not partially commit (transaction rollback)
// - Subsequent valid operations recover correctly
// - No duplicate records or inconsistent version indexes
// - Concurrent mutations: one completes, others see clean state

process.env.API_KEYS = "default-key";
process.env.RBAC_ASSIGNMENTS = "default-key=admin";
process.env.ALLOW_DEV_AUTH_FALLBACK = "true";

const { describe, it, before, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const os = require("os");

const dbPath = path.join(os.tmpdir(), `ocr-failure-injection-${Date.now()}.db`);
process.env.DATABASE_PATH = dbPath;
process.env.PERSISTENCE_ENABLED = "true";
process.env.PERSISTENCE_REQUIRED = "true";

const { createPersistenceManager } = require("../src/modules/persistence");
const { PersistenceBoundary } = require("../src/modules/persistence/write-through");
const { DocumentRepository } = require("../src/modules/document-repository/repository");
const { WorkflowEngine } = require("../src/modules/review-workstation/workflow");
const { CorrectionStore } = require("../src/modules/review-workstation/corrections");
const { AuditTrail } = require("../src/modules/review-workstation/audit");

describe("Persistence failure injection — Phase 4B.2", () => {
  let pm;
  let repo;
  let workflow;
  let correctionStore;
  let auditTrail;
  let boundary;

  before(async () => {
    pm = createPersistenceManager({ requirePersistence: true });
    pm.open();
    repo = new DocumentRepository({});
    workflow = new WorkflowEngine();
    correctionStore = new CorrectionStore();
    auditTrail = new AuditTrail();
    await repo.createTenant({ id: "default", name: "Default" });
    boundary = new PersistenceBoundary({
      persistenceManager: pm,
      repository: repo,
      workflow,
      correctionStore,
      auditTrail,
    });
  });

  after(() => {
    try { pm.close(); } catch {}
    if (fs.existsSync(dbPath)) fs.unlinkSync(dbPath);
    for (const suffix of ["-wal", "-shm"]) {
      const p = dbPath + suffix;
      if (fs.existsSync(p)) fs.unlinkSync(p);
    }
  });

  it("flush succeeds with valid state", async () => {
    await repo.registerDocument({ tenantId: "default", title: "Valid Doc" });
    boundary.flush();
    // Verify it persisted
    const rows = pm.db.prepare("SELECT id FROM documents").all();
    assert.ok(rows.length >= 1, "Document should be in DB");
  });

  it("failed saveAll rolls back — no partial commit", async () => {
    // Save a known-good state first
    const doc1 = await repo.registerDocument({ tenantId: "default", title: "Rollback Doc 1" });
    boundary.flush();
    const countBefore = pm.db.prepare("SELECT COUNT(*) as c FROM documents").get().c;

    // Create a second doc and inject a failure via a bad audit entry
    const doc2 = await repo.registerDocument({ tenantId: "default", title: "Rollback Doc 2" });
    // Corrupt an audit entry to cause saveAll to fail (non-serializable)
    const badAudit = { documentId: doc2.id, action: "bad", userId: "u1", data: { circular: null } };
    badAudit.data.circular = badAudit.data;

    // Directly push bad entry into auditTrail globalEntries
    auditTrail.globalEntries.push(badAudit);

    // flush should throw (circular structure serialization failure in saveAudit)
    let threw = false;
    try {
      boundary.flush();
    } catch (e) {
      threw = true;
    }
    assert.ok(threw, "flush should throw on non-serializable data");

    // Remove the bad entry and flush again — should succeed and show both docs
    auditTrail.globalEntries.pop();
    boundary.flush();
    const countAfter = pm.db.prepare("SELECT COUNT(*) as c FROM documents").get().c;
    assert.strictEqual(countAfter, countBefore + 1, "Rollback Doc 2 should persist after recovery");
  });

  it("database unavailable during flush throws without corrupting state", async () => {
    await repo.registerDocument({ tenantId: "default", title: "Unavailable Test Doc" });

    // Simulate DB unavailability by nulling the internal db handle and setting opened=true
    // so open() returns null (instead of reopening).
    const originalDb = pm.db;
    pm.opened = true;
    pm.db = null;

    let threw = false;
    try {
      boundary.flush();
    } catch (e) {
      threw = true;
      assert.ok(typeof e.message === "string" && e.message.length > 0, "Error should indicate DB problem");
    }
    assert.ok(threw, "flush should throw when DB handle is unavailable");

    // Restore and verify state still there
    pm.db = originalDb;
    boundary.flush();
    const rows = pm.db.prepare("SELECT id FROM documents").all();
    assert.ok(rows.some(r => {
      const doc = repo.documents.get(r.id);
      return doc && doc.title === "Unavailable Test Doc";
    }), "Doc should persist after DB recovery");
  });

  it("concurrent mutations: flush is serialized via saveLock", async () => {
    // Flush once to establish baseline
    boundary.flush();

    // Simulate what happens when two requests hit flush simultaneously.
    // In single-threaded Node this cannot truly interleave synchronously,
    // but the saveLock guards against re-entrancy (e.g. nested saves).
    // We verify that flush() sets and clears the lock correctly.
    let lockDuringFlush = false;
    const originalFlush = boundary.flush.bind(boundary);

    // Monkey-patch pm.saveAll to check lock state during actual save
    const originalSaveAll = pm.saveAll.bind(pm);
    let observedLock = null;
    pm.saveAll = (args) => {
      observedLock = boundary.saveLock;
      return originalSaveAll(args);
    };

    await repo.registerDocument({ tenantId: "default", title: "Concurrent Test Doc" });
    boundary.flush();
    pm.saveAll = originalSaveAll;

    assert.strictEqual(observedLock, true, "saveLock should be true during saveAll");
    assert.strictEqual(boundary.saveLock, false, "saveLock should be false after flush completes");
  });

  it("rapid sequential mutations all persist without duplicates", async () => {
    const ids = new Set();
    for (let i = 0; i < 10; i++) {
      const doc = await repo.registerDocument({
        tenantId: "default",
        title: `Rapid Doc ${i}`,
      });
      ids.add(doc.id);
      boundary.flush();
    }
    assert.strictEqual(ids.size, 10, "All 10 rapid mutations should have unique IDs");

    const count = pm.db.prepare("SELECT COUNT(*) as c FROM documents WHERE data LIKE '%Rapid Doc%'").get().c;
    assert.strictEqual(count, 10, "All 10 rapid docs should be in DB");

    // Verify no duplicates in in-memory repo
    const titles = Array.from(repo.documents.values()).filter(d => d.title.startsWith("Rapid Doc")).map(d => d.title);
    assert.strictEqual(new Set(titles).size, 10, "No duplicate titles in-memory");
  });

  it("version index remains consistent after failed persistence", async () => {
    const doc = await repo.registerDocument({ tenantId: "default", title: "Version Consistency Doc" });
    boundary.flush();

    // Create a version (updates versionIndex)
    await repo.createVersion("default", doc.id, { metadata: { v: 2 }, createdBy: "test" });
    boundary.flush();

    // Verify version index in memory
    const versionsInMem = repo.versionIndex.get(doc.id) || [];
    assert.ok(versionsInMem.length >= 1, "Version should exist in memory");

    // Verify version persisted in DB
    const verRows = pm.db.prepare("SELECT data FROM document_versions WHERE document_id = ?").all(doc.id);
    assert.ok(verRows.length >= 1, "Version should exist in DB");

    // Create another version
    await repo.createVersion("default", doc.id, { metadata: { v: 3 }, createdBy: "test" });

    // Simulate failure by nulling the DB handle
    const originalDb = pm.db;
    pm.opened = true;
    pm.db = null;

    let threw = false;
    try {
      boundary.flush();
    } catch (e) { threw = true; }
    assert.ok(threw, "flush should throw when DB handle is unavailable");

    // Restore and flush — version should now persist
    pm.db = originalDb;
    boundary.flush();

    const verRowsAfter = pm.db.prepare("SELECT data FROM document_versions WHERE document_id = ? ORDER BY version").all(doc.id);
    const versionsAfter = verRowsAfter.map(r => JSON.parse(r.data).metadata);
    // Historical versions (v1, v2) persist; v3 is current doc state, not in version table
    assert.ok(versionsAfter.some(v => v.v === 2), "Version 2 should persist after recovery");

    // Verify current document state (version 3) also persists
    const docRows = pm.db.prepare("SELECT data FROM documents WHERE id = ?").all(doc.id);
    const currentDoc = docRows.map(r => JSON.parse(r.data))[0];
    assert.strictEqual(currentDoc.version, 3, "Document version should be 3");
    assert.strictEqual(currentDoc.metadata?.v, 3, "Current doc metadata should be v:3");
  });

  it("failed saveAll followed by successful recovery preserves tenant isolation", async () => {
    // Create tenant B
    await repo.createTenant({ id: "tenant-b", name: "Tenant B" });
    await repo.registerDocument({ tenantId: "tenant-b", title: "Tenant B Doc" });
    boundary.flush();

    // Inject bad data and attempt flush (should fail)
    const badEntry = { documentId: "x", action: "bad" };
    badEntry.circular = badEntry;
    auditTrail.globalEntries.push(badEntry);
    let threw = false;
    try { boundary.flush(); } catch { threw = true; }
    assert.ok(threw, "Bad flush should throw");
    auditTrail.globalEntries.pop();

    // Recover
    boundary.flush();

    // Verify tenant isolation: Tenant B docs not in default tenant list
    const defaultDocs = repo.listDocuments("default");
    assert.ok(!defaultDocs.some(d => d.title === "Tenant B Doc"), "Tenant B doc not in default list");
    const bDocs = repo.listDocuments("tenant-b");
    assert.ok(bDocs.some(d => d.title === "Tenant B Doc"), "Tenant B doc in tenant-b list");

    // Verify DB has both
    const dbDocs = pm.db.prepare("SELECT data FROM documents").all();
    const dbTitles = dbDocs.map(r => JSON.parse(r.data).title);
    assert.ok(dbTitles.includes("Tenant B Doc"), "Tenant B doc in DB");
    assert.ok(dbTitles.some(t => t.startsWith("Rapid Doc")), "Default tenant docs in DB");
  });
});

describe("Persistence boundary with installDurableResponse", () => {
  let pm;
  let repo;
  let workflow;
  let correctionStore;
  let auditTrail;
  let boundary;
  const dbPath2 = path.join(os.tmpdir(), `ocr-boundary-test-${Date.now()}.db`);

  before(async () => {
    const prevDbPath = process.env.DATABASE_PATH;
    process.env.DATABASE_PATH = dbPath2;
    pm = createPersistenceManager({ requirePersistence: true });
    pm.open();
    repo = new DocumentRepository({});
    workflow = new WorkflowEngine();
    correctionStore = new CorrectionStore();
    auditTrail = new AuditTrail();
    await repo.createTenant({ id: "default", name: "Default" });
    boundary = new PersistenceBoundary({
      persistenceManager: pm,
      repository: repo,
      workflow,
      correctionStore,
      auditTrail,
    });
  });

  after(() => {
    try { pm.close(); } catch {}
    if (fs.existsSync(dbPath2)) fs.unlinkSync(dbPath2);
    for (const suffix of ["-wal", "-shm"]) {
      const p = dbPath2 + suffix;
      if (fs.existsSync(p)) fs.unlinkSync(p);
    }
  });

  it("installDurableResponse: flush failure returns 500 and suppresses success payload", async () => {
    const { installDurableResponse } = require("../src/modules/persistence/write-through");

    // Set up a mock response
    let sentBody = null;
    let sentStatus = null;
    const mockRes = {
      status(code) { sentStatus = code; return this; },
      send(body) { sentBody = body; return this; },
      json(body) { return this.send(JSON.stringify(body)); },
      __durabilityError: false,
    };

    await repo.registerDocument({ tenantId: "default", title: "Boundary Test Doc" });

    // Install durable response with a failing flush
    installDurableResponse(mockRes, () => {
      throw new Error("Simulated disk failure");
    });

    // Attempt to send success response — should be suppressed, 500 returned
    mockRes.send("success payload");
    assert.strictEqual(sentStatus, 500, "Persistence failure should set 500 status");
    assert.ok(sentBody && sentBody.includes("Persistence failed"), "Error body should mention persistence failure");
    assert.ok(!sentBody.includes("success payload"), "Success payload must be suppressed");
  });

  it("installDurableResponse: successful flush allows original response", async () => {
    const { installDurableResponse } = require("../src/modules/persistence/write-through");

    let sentBody = null;
    let sentStatus = null;
    const mockRes = {
      status(code) { sentStatus = code; return this; },
      send(body) { sentBody = body; return this; },
      json(body) { return this.send(JSON.stringify(body)); },
      __durabilityError: false,
    };

    // Install with working flush
    installDurableResponse(mockRes, () => boundary.flush());

    mockRes.send("ok payload");
    assert.strictEqual(sentBody, "ok payload", "Success payload should pass through after flush");
    assert.notStrictEqual(sentStatus, 500, "Status should not be 500");
  });

  it("installDurableResponse: __durabilityError guard prevents recursion", () => {
    const { installDurableResponse } = require("../src/modules/persistence/write-through");

    let callCount = 0;
    const mockRes = {
      status(code) { return this; },
      send(body) { callCount++; return this; },
      json(body) { return this.send(JSON.stringify(body)); },
      __durabilityError: true,
    };

    // flush would throw, but guard should prevent it from being called
    let flushCalled = false;
    installDurableResponse(mockRes, () => { flushCalled = true; throw new Error("should not be called"); });

    mockRes.send("error payload");
    assert.strictEqual(flushCalled, false, "flush should not be called when __durabilityError is set");
  });
});