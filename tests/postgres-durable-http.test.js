/**
 * Phase 4C.1 Gate 4 — durable mutation/response boundary (real HTTP).
 * Proves: success only after COMMIT; res.end/res.writeHead/res.write cannot
 * bypass; forced failures suppress success AND roll back in-memory state;
 * ambiguous commits reconcile via the operations record; idempotent retries
 * never duplicate; reused keys conflict; concurrent updates serialize.
 */
const { describe, test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const http = require("http");
const express = require("express");
const jwt = require("jsonwebtoken");
const { Client } = require("pg");
const { provision } = require("./helpers/postgres-test-env");
const { runMigrations } = require("../src/modules/persistence/postgres/migrate");
const { loadPostgresConfig } = require("../src/modules/persistence/postgres/config");
const { PostgresPersistenceManager } = require("../src/modules/persistence/postgres/pg-persistence-manager");
const { PgPersistenceError } = require("../src/modules/persistence/postgres/errors");
const { createPostgresDurableMiddleware } = require("../src/modules/persistence/postgres/durable-boundary");

process.env.OAUTH_SECRET = "gate4-test-secret";
process.env.API_KEYS = process.env.API_KEYS || "gate4-bootstrap-key";

const docRepoModule = require("../src/modules/document-repository/http-adapter");
const reviewWorkstation = require("../src/modules/review-workstation");
const reviewRouterModule = require("../src/modules/review-workstation/http-adapter");
const { roleManager } = require("../src/security/middleware");

const repository = docRepoModule.repository;
const workflow = reviewWorkstation.workflow;
const correctionStore = reviewWorkstation.store;
const auditTrail = reviewWorkstation.audit;

let env;
let mig;
let manager;
let server;
let baseUrl;
let poolOrigWithCommit;

function tokenFor(tenantId, sub = "alice") {
  roleManager.assignPrincipal(sub, tenantId, "admin");
  return `Bearer ${jwt.sign({ sub, tenantId }, process.env.OAUTH_SECRET, { algorithm: "HS256", expiresIn: "1h" })}`;
}

function request(method, path, { token, body = null, headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const url = new URL(path, baseUrl);
    const opts = {
      hostname: "127.0.0.1", port: url.port, path: url.pathname + url.search, method,
      headers: { ...headers },
    };
    if (token) opts.headers.Authorization = token;
    let payload = null;
    if (body !== null) {
      payload = JSON.stringify(body);
      opts.headers["Content-Type"] = "application/json";
      opts.headers["Content-Length"] = Buffer.byteLength(payload);
    }
    const req = http.request(opts, (res) => {
      let data = "";
      res.on("data", (c) => (data += c));
      res.on("end", () => {
        let parsed = data;
        try { parsed = JSON.parse(data); } catch (e) { /* text */ }
        resolve({ status: res.statusCode, body: parsed, raw: data });
      });
    });
    req.on("error", reject);
    if (payload) req.write(payload);
    req.end();
  });
}

before(async () => {
  env = await provision();
  if (!env.available) return;
  mig = new Client({ connectionString: env.migratorUrl });
  await mig.connect();
  await runMigrations(mig);

  manager = new PostgresPersistenceManager({
    config: loadPostgresConfig({ POSTGRES_ENABLED: "true", DATABASE_URL: env.appUrl }),
  });
  await manager.open();
  const singletons = { repository, workflow, correctionStore, auditTrail };
  await manager.loadAll(singletons);
  poolOrigWithCommit = manager.pool.withCommitClassification.bind(manager.pool);

  const app = express();
  app.use(express.json());
  app.use(createPostgresDurableMiddleware({
    manager, repository, workflow, correctionStore, auditTrail, readyPromise: Promise.resolve(),
    logger: { error: (...a) => console.error(...a) },
  }));
  app.use("/api/v1", docRepoModule.router);
  app.use("/api/v1", reviewRouterModule.router);

  // Bypass probes: handlers that mutate then use raw response methods.
  app.post("/probe/end", async (req, res) => {
    const { tenantId, title, status } = req.body;
    if (!repository.getTenant(tenantId)) await repository.createTenant({ id: tenantId, name: tenantId });
    const doc = await repository.registerDocument({ tenantId, title, extractedText: "probe", createdBy: "probe" });
    if (status) doc.status = status; // bogus status -> real CHECK failure at flush
    res.end("ok-end");
  });
  app.post("/probe/write", async (req, res) => {
    const { tenantId, title, status } = req.body;
    if (!repository.getTenant(tenantId)) await repository.createTenant({ id: tenantId, name: tenantId });
    const doc = await repository.registerDocument({ tenantId, title, extractedText: "probe", createdBy: "probe" });
    if (status) doc.status = status;
    res.writeHead(201, { "Content-Type": "text/plain" });
    res.write("chunk1-");
    res.end("chunk2");
  });

  server = app.listen(0, "127.0.0.1");
  await new Promise((r) => server.on("listening", r));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server) { server.closeAllConnections(); server.close(); }
  if (manager) { try { await manager.close(); } catch (e) { /* ignore */ } }
  if (mig) { try { await mig.end(); } catch (e) { /* ignore */ } }
  if (env && env.available) await env.cleanup();
});

function requirePg(t) {
  if (!env || !env.available) { t.skip(`PostgreSQL unavailable: ${env ? env.reason : "not provisioned"}`); return false; }
  return true;
}

async function dbDoc(tenantId, title) {
  const { rows } = await mig.query("SELECT id, title, status FROM documents WHERE tenant_id=$1 AND title=$2", [tenantId, title]);
  return rows[0] || null;
}

describe("Gate 4: commit-before-response (real routes)", () => {
  test("POST /documents 201 implies row already committed in DB", async (t) => {
    if (!requirePg(t)) return;
    const token = tokenFor("g4_t1");
    const res = await request("POST", "/api/v1/documents", {
      token, body: { title: "Durable Doc 1", docType: "document", extractedText: "ocr-1", content: "", metadata: {} },
    });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    const row = await dbDoc("g4_t1", "Durable Doc 1");
    assert.ok(row, "row must be visible in DB immediately after success response (no polling)");
    assert.equal(row.id, res.body.id || res.body.document?.id);
  });

  test("direct res.end() cannot bypass durability (success commits first)", async (t) => {
    if (!requirePg(t)) return;
    const res = await request("POST", "/probe/end", { body: { tenantId: "g4_t2", title: "EndProbe" } });
    assert.equal(res.status, 200);
    assert.equal(res.raw, "ok-end");
    assert.ok(await dbDoc("g4_t2", "EndProbe"));
  });

  test("direct res.end() with failing flush returns 500, no DB row, no memory residue", async (t) => {
    if (!requirePg(t)) return;
    const res = await request("POST", "/probe/end", { body: { tenantId: "g4_t3", title: "EndProbeFail", status: "bogus_status" } });
    assert.equal(res.status, 500, `raw=${res.raw}`);
    assert.ok(!res.raw.includes("ok-end"), "success payload must be suppressed");
    assert.equal(await dbDoc("g4_t3", "EndProbeFail"), null);
    assert.equal(repository.listDocuments("g4_t3").some((d) => d.title === "EndProbeFail"), false, "failed mutation must not remain in memory");
    assert.equal(repository.getTenant("g4_t3"), null, "auto-created tenant from failed request must be rolled back too");
  });

  test("res.writeHead/res.write streaming probe commits before bytes (success)", async (t) => {
    if (!requirePg(t)) return;
    const res = await request("POST", "/probe/write", { body: { tenantId: "g4_t4", title: "WriteProbe" } });
    assert.equal(res.status, 201, `raw=${res.raw}`);
    assert.equal(res.raw, "chunk1-chunk2");
    assert.ok(await dbDoc("g4_t4", "WriteProbe"));
  });

  test("res.writeHead/res.write with failing flush never emits success headers", async (t) => {
    if (!requirePg(t)) return;
    const res = await request("POST", "/probe/write", { body: { tenantId: "g4_t5", title: "WriteProbeFail", status: "bogus_status" } });
    assert.equal(res.status, 500, `raw=${res.raw}`);
    assert.ok(!res.raw.includes("chunk1"), "streamed success bytes must be suppressed");
    assert.equal(await dbDoc("g4_t5", "WriteProbeFail"), null);
  });

  test("failed mutation cannot leak into a later successful persistence", async (t) => {
    if (!requirePg(t)) return;
    const token = tokenFor("g4_t1");
    const ok = await request("POST", "/api/v1/documents", {
      token, body: { title: "After Failure Doc", docType: "document", extractedText: "x", metadata: {} },
    });
    assert.equal(ok.status, 201);
    assert.equal(await dbDoc("g4_t3", "EndProbeFail"), null);
    assert.equal(repository.listDocuments("g4_t3").length, 0);
    const { rows } = await mig.query("SELECT title FROM documents WHERE title='EndProbeFail'");
    assert.equal(rows.length, 0);
  });
});

describe("Gate 4: idempotency", () => {
  test("retry with same key+body replays response, no duplicate", async (t) => {
    if (!requirePg(t)) return;
    const token = tokenFor("g4_t6");
    const body = { title: "Idempotent Doc", docType: "document", extractedText: "idem", metadata: {} };
    const headers = { "Idempotency-Key": "key-001" };
    const first = await request("POST", "/api/v1/documents", { token, body, headers });
    assert.equal(first.status, 201, JSON.stringify(first.body));
    const second = await request("POST", "/api/v1/documents", { token, body, headers });
    assert.equal(second.status, 201);
    assert.deepEqual(second.body, first.body, "replayed body must equal stored response");
    const { rows } = await mig.query("SELECT count(*)::int AS n FROM documents WHERE tenant_id='g4_t6' AND title='Idempotent Doc'");
    assert.equal(rows[0].n, 1, "retry must not duplicate the mutation");
    assert.equal(repository.listDocuments("g4_t6").filter((d) => d.title === "Idempotent Doc").length, 1);
  });

  test("reused key with different payload is rejected 409", async (t) => {
    if (!requirePg(t)) return;
    const token = tokenFor("g4_t6");
    const res = await request("POST", "/api/v1/documents", {
      token, headers: { "Idempotency-Key": "key-001" },
      body: { title: "Different Doc", docType: "document", extractedText: "other", metadata: {} },
    });
    assert.equal(res.status, 409, `raw=${res.raw}`);
    assert.equal(await dbDoc("g4_t6", "Different Doc"), null);
  });

  test("reused key by different actor is rejected 409", async (t) => {
    if (!requirePg(t)) return;
    const tokenBob = tokenFor("g4_t6", "bob");
    const res = await request("POST", "/api/v1/documents", {
      token: tokenBob, headers: { "Idempotency-Key": "key-001" },
      body: { title: "Idempotent Doc", docType: "document", extractedText: "idem", metadata: {} },
    });
    assert.equal(res.status, 409, `raw=${res.raw}`);
  });
});

describe("Gate 4: ambiguous commit reconciliation", () => {
  test("commit actually landed but connection reported lost -> success via operations lookup", async (t) => {
    if (!requirePg(t)) return;
    const token = tokenFor("g4_t7");
    manager.pool.withCommitClassification = async (fn, opts) => {
      const r = await poolOrigWithCommit(fn, opts);
      throw new PgPersistenceError("ambiguous_commit", "simulated connection loss AFTER real COMMIT");
    };
    try {
      const res = await request("POST", "/api/v1/documents", {
        token, headers: { "Idempotency-Key": "ambig-1" },
        body: { title: "Ambiguous Doc", docType: "document", extractedText: "amb", metadata: {} },
      });
      assert.equal(res.status, 201, `raw=${res.raw}`);
    } finally {
      manager.pool.withCommitClassification = poolOrigWithCommit;
    }
    assert.ok(await dbDoc("g4_t7", "Ambiguous Doc"), "committed row present exactly once");
    const { rows } = await mig.query("SELECT count(*)::int AS n FROM documents WHERE tenant_id='g4_t7' AND title='Ambiguous Doc'");
    assert.equal(rows[0].n, 1);
    // retry replays without duplication
    const retry = await request("POST", "/api/v1/documents", {
      token, headers: { "Idempotency-Key": "ambig-1" },
      body: { title: "Ambiguous Doc", docType: "document", extractedText: "amb", metadata: {} },
    });
    assert.equal(retry.status, 201);
    const { rows: rows2 } = await mig.query("SELECT count(*)::int AS n FROM documents WHERE tenant_id='g4_t7' AND title='Ambiguous Doc'");
    assert.equal(rows2[0].n, 1);
  });

  test("ambiguous commit with no operation found -> 500 + memory restored", async (t) => {
    if (!requirePg(t)) return;
    const token = tokenFor("g4_t8");
    const origPersist = manager.persistTenantSlice.bind(manager);
    manager.persistTenantSlice = async () => {
      throw new PgPersistenceError("ambiguous_commit", "simulated loss before commit outcome known");
    };
    try {
      const res = await request("POST", "/api/v1/documents", {
        token, headers: { "Idempotency-Key": "ambig-2" },
        body: { title: "Never Committed", docType: "document", extractedText: "x", metadata: {} },
      });
      assert.equal(res.status, 500, `raw=${res.raw}`);
    } finally {
      manager.persistTenantSlice = origPersist;
    }
    assert.equal(repository.listDocuments("g4_t8").some((d) => d.title === "Never Committed"), false);
    assert.equal(await dbDoc("g4_t8", "Never Committed"), null);
    // retry with same key now succeeds exactly once (not-found reconciliation)
    const retry = await request("POST", "/api/v1/documents", {
      token, headers: { "Idempotency-Key": "ambig-2" },
      body: { title: "Never Committed", docType: "document", extractedText: "x", metadata: {} },
    });
    assert.equal(retry.status, 201, `raw=${retry.raw}`);
  });
});

describe("Gate 4: concurrency", () => {
  test("concurrent metadata updates serialize without loss", async (t) => {
    if (!requirePg(t)) return;
    const token = tokenFor("g4_t9");
    const created = await request("POST", "/api/v1/documents", {
      token, body: { title: "Concurrent Doc", docType: "document", extractedText: "c", metadata: {} },
    });
    assert.equal(created.status, 201);
    const docId = created.body.id || created.body.document?.id;
    // PATCH /documents/:id/metadata accepts {metadata, tags} only (frozen
    // route contract); concurrent writers race on a metadata marker.
    const [r1, r2] = await Promise.all([
      request("PATCH", `/api/v1/documents/${docId}/metadata`, { token, body: { metadata: { marker: "A" } } }),
      request("PATCH", `/api/v1/documents/${docId}/metadata`, { token, body: { metadata: { marker: "B" } } }),
    ]);
    assert.ok([200, 409].includes(r1.status) && [200, 409].includes(r2.status), `statuses ${r1.status},${r2.status}`);
    assert.ok(r1.status === 200 || r2.status === 200, "at least one must succeed");
    const mem = repository.getDocument("g4_t9", docId);
    assert.ok(["A", "B"].includes(mem.metadata.marker), `in-memory marker must be a writer value, got ${mem.metadata.marker}`);
    const { rows } = await mig.query("SELECT metadata->>'marker' AS marker FROM documents WHERE tenant_id='g4_t9' AND id=$1", [docId]);
    assert.equal(rows[0].marker, mem.metadata.marker, "DB marker must equal in-memory marker (no silent divergence)");
  });

  test("cross-process stale writer conflicts fail-safe (409-class), never overwrites", async (t) => {
    if (!requirePg(t)) return;
    const { DocumentRepository: DR } = require("../src/modules/document-repository/repository");
    const m2 = new PostgresPersistenceManager({
      config: loadPostgresConfig({ POSTGRES_ENABLED: "true", DATABASE_URL: env.appUrl }),
    });
    await m2.open();
    try {
      const repo2 = new DR();
      const wf2 = new (require("../src/modules/review-workstation/workflow").WorkflowEngine)();
      const cs2 = new (require("../src/modules/review-workstation/corrections").CorrectionStore)();
      const at2 = new (require("../src/modules/review-workstation/audit").AuditTrail)();
      const S2 = { repository: repo2, workflow: wf2, correctionStore: cs2, auditTrail: at2 };
      await m2.loadAll(S2);
      // Main manager changes the doc AFTER m2 loaded (stale base).
      const token = tokenFor("g4_t9");
      const docsBefore = repository.listDocuments("g4_t9");
      const target = docsBefore[0];
      const patch = await request("PATCH", `/api/v1/documents/${target.id}/metadata`, { token, body: { metadata: { marker: "main-wins" } } });
      assert.equal(patch.status, 200, `raw=${patch.raw}`);
      const { rows: afterMain } = await mig.query("SELECT metadata->>'marker' AS marker FROM documents WHERE tenant_id='g4_t9' AND id=$1", [target.id]);
      assert.equal(afterMain[0].marker, "main-wins", "main writer commit must land before stale attempt");
      // Stale writer tries to persist a different marker.
      const staleDoc = repo2.getDocument("g4_t9", target.id);
      staleDoc.metadata = { ...(staleDoc.metadata || {}), marker: "stale-wins" };
      await assert.rejects(m2.saveAll(S2), (e) => e.kind === "conflict" || (e.results && e.results.failed.length > 0));
      const { rows: afterStale } = await mig.query("SELECT metadata->>'marker' AS marker FROM documents WHERE tenant_id='g4_t9' AND id=$1", [target.id]);
      assert.equal(afterStale[0].marker, "main-wins", "committed value must survive stale overwrite attempt");
    } finally {
      await m2.close();
    }
  });
});

describe("Gate 4: workflow + correction flows under durability boundary", () => {
  test("review task lifecycle + correction persist atomically", async (t) => {
    if (!requirePg(t)) return;
    const token = tokenFor("g4_t10");
    const created = await request("POST", "/api/v1/documents", {
      token, body: { title: "Reviewable", docType: "document", extractedText: "review-me-077", metadata: {} },
    });
    assert.equal(created.status, 201);
    const docId = created.body.id || created.body.document?.id;

    const taskRes = await request("POST", "/api/v1/review-tasks", {
      token, body: { documentId: docId, reviewer: "alice", assignedTo: "alice" },
    });
    assert.equal(taskRes.status, 201, `raw=${taskRes.raw}`);
    const taskId = taskRes.body.task.id;

    const patch = await request("PATCH", `/api/v1/review-tasks/${taskId}`, {
      token, body: { action: "correct", type: "text", targetId: "field1", correctedValue: "fixed-077", reason: "typo" },
    });
    assert.equal(patch.status, 200, `raw=${patch.raw}`);

    const approve = await request("POST", `/api/v1/review-tasks/${taskId}/approve`, { token, body: {} });
    assert.equal(approve.status, 200, `raw=${approve.raw}`);

    const { rows: taskRows } = await mig.query("SELECT state FROM review_tasks WHERE tenant_id='g4_t10' AND id=$1", [taskId]);
    assert.equal(taskRows[0].state, "approved");
    const { rows: corrRows } = await mig.query("SELECT corrected_value, original_value FROM corrections WHERE tenant_id='g4_t10' AND document_id=$1", [docId]);
    assert.equal(corrRows.length, 1);
    assert.equal(corrRows[0].corrected_value, "fixed-077");
    const { rows: docRows } = await mig.query("SELECT extracted_text FROM documents WHERE tenant_id='g4_t10' AND id=$1", [docId]);
    assert.equal(docRows[0].extracted_text, "review-me-077", "original OCR never overwritten by correction");
  });
});
