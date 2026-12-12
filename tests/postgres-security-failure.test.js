/**
 * Phase 4C.1 Gate 7 — security boundaries, failure/recovery, bench smoke.
 * Security: migrator-as-server refusal (production), ocr_app privilege
 * boundaries (no BYPASSRLS, no TRUNCATE/DROP, no credential reads),
 * secret-free error surfaces, injection-shaped tenant ids as literals.
 * Failure: backend termination mid-transaction, statement timeout,
 * closed pool, HTTP outage at flush (500 + suppression + restore + retry),
 * client disconnect during flush, subprocess SIGKILL after commit.
 * Performance: scripts/postgres-bench.js smoke (structure, not timings).
 */
const { describe, test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const http = require("http");
const os = require("os");
const path = require("path");
const express = require("express");
const jwt = require("jsonwebtoken");
const { spawn, spawnSync } = require("child_process");
const { Client } = require("pg");
const { provision } = require("./helpers/postgres-test-env");
const { runMigrations } = require("../src/modules/persistence/postgres/migrate");
const { loadPostgresConfig } = require("../src/modules/persistence/postgres/config");
const { PgPersistenceError } = require("../src/modules/persistence/postgres/errors");
const { PostgresPersistenceManager } = require("../src/modules/persistence/postgres/pg-persistence-manager");
const { createPostgresDurableMiddleware } = require("../src/modules/persistence/postgres/durable-boundary");
const { DocumentRepository } = require("../src/modules/document-repository/repository");
const { WorkflowEngine } = require("../src/modules/review-workstation/workflow");
const { CorrectionStore } = require("../src/modules/review-workstation/corrections");
const { AuditTrail } = require("../src/modules/review-workstation/audit");

process.env.OAUTH_SECRET = "gate7-test-secret";
process.env.API_KEYS = process.env.API_KEYS || "gate7-bootstrap-key";

const docRepoModule = require("../src/modules/document-repository/http-adapter");
const reviewWorkstation = require("../src/modules/review-workstation");
const { roleManager } = require("../src/security/middleware");

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let env;
let mig;
let manager;
let S;
let httpManager;
let httpServer;
let baseUrl;
let tmpDir;
let seededDocId;

function freshSingletons() {
  return {
    repository: new DocumentRepository({}),
    workflow: new WorkflowEngine(),
    correctionStore: new CorrectionStore(),
    auditTrail: new AuditTrail(),
  };
}
function withDb(urlString, dbName) {
  const u = new URL(urlString);
  u.pathname = `/${dbName}`;
  return u.toString();
}
function requirePg(t) {
  if (!env || !env.available) { t.skip(`PostgreSQL unavailable: ${env ? env.reason : "not provisioned"}`); return false; }
  return true;
}
function tokenFor(tenantId, sub = "alice") {
  roleManager.assignPrincipal(sub, tenantId, "admin");
  return `Bearer ${jwt.sign({ sub, tenantId }, process.env.OAUTH_SECRET, { algorithm: "HS256", expiresIn: "1h" })}`;
}
function request(method, p, { token, body = null } = {}) {
  return new Promise((resolve, reject) => {
    const url = new URL(p, baseUrl);
    const opts = {
      hostname: "127.0.0.1", port: url.port, path: url.pathname + url.search, method, headers: {},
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
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ocr-gate7-"));
  mig = new Client({ connectionString: env.migratorUrl });
  await mig.connect();
  await runMigrations(mig);

  manager = new PostgresPersistenceManager({
    config: loadPostgresConfig({ POSTGRES_ENABLED: "true", DATABASE_URL: env.appUrl }),
  });
  await manager.open();
  S = freshSingletons();
  await manager.loadAll(S);
  await S.repository.createTenant({ id: "g7_seed_t1", name: "Seed" });
  const doc = await S.repository.registerDocument({
    tenantId: "g7_seed_t1", title: "Gate7 Seed Doc", extractedText: "seed-077", createdBy: "gate7",
  });
  seededDocId = doc.id;
  await manager.saveAll(S);

  // HTTP app bound to the shared module singletons (real routes mutate them).
  httpManager = new PostgresPersistenceManager({
    config: loadPostgresConfig({ POSTGRES_ENABLED: "true", DATABASE_URL: env.appUrl }),
  });
  await httpManager.open();
  const moduleSingletons = {
    repository: docRepoModule.repository,
    workflow: reviewWorkstation.workflow,
    correctionStore: reviewWorkstation.store,
    auditTrail: reviewWorkstation.audit,
  };
  await httpManager.loadAll(moduleSingletons);
  const app = express();
  app.use(express.json());
  app.use(createPostgresDurableMiddleware({
    manager: httpManager,
    ...moduleSingletons,
    readyPromise: Promise.resolve(),
    logger: { error: (...a) => console.error(...a) },
  }));
  app.use("/api/v1", docRepoModule.router);
  httpServer = app.listen(0, "127.0.0.1");
  await new Promise((r) => httpServer.on("listening", r));
  baseUrl = `http://127.0.0.1:${httpServer.address().port}`;
});

after(async () => {
  if (httpServer) { httpServer.closeAllConnections(); httpServer.close(); }
  if (manager) { try { await manager.close(); } catch (e) { /* ignore */ } }
  if (httpManager) { try { await httpManager.close(); } catch (e) { /* ignore */ } }
  if (mig) { try { await mig.end(); } catch (e) { /* ignore */ } }
  if (tmpDir) { try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (e) { /* ignore */ } }
  if (env && env.available) await env.cleanup();
});

describe("Gate 7: security boundaries", () => {
  test("serving connection as ocr_migrator is refused in production", async (t) => {
    if (!requirePg(t)) return;
    const prev = process.env.NODE_ENV;
    process.env.NODE_ENV = "production";
    const m = new PostgresPersistenceManager({
      config: loadPostgresConfig({ POSTGRES_ENABLED: "true", DATABASE_URL: env.migratorUrl }),
    });
    try {
      await assert.rejects(m.open(), (e) => e.kind === "insufficient_privilege");
    } finally {
      process.env.NODE_ENV = prev;
      try { await m.close(); } catch (e) { /* ignore */ }
    }
  });

  test("ocr_app has no BYPASSRLS/superuser, tables owned by migrator, DDL/credential reads denied", async (t) => {
    if (!requirePg(t)) return;
    const { rows } = await mig.query(
      "SELECT rolname, rolbypassrls, rolsuper FROM pg_roles WHERE rolname = 'ocr_app'"
    );
    assert.equal(rows[0].rolbypassrls, false);
    assert.equal(rows[0].rolsuper, false);
    const owners = await mig.query("SELECT tableowner FROM pg_tables WHERE schemaname='public' AND tablename='documents'");
    assert.equal(owners.rows[0].tableowner, "ocr_migrator");

    const app = new Client({ connectionString: env.appUrl });
    await app.connect();
    try {
      await assert.rejects(app.query("SELECT rolpassword FROM pg_authid WHERE rolname='ocr_app'"), (e) => e.code === "42501");
      await assert.rejects(app.query("TRUNCATE documents"), (e) => e.code === "42501");
      await assert.rejects(app.query("DROP TABLE documents"), (e) => e.code === "42501");
    } finally {
      await app.end();
    }
  });

  test("connection failure surfaces never contain the supplied secret", async (t) => {
    if (!requirePg(t)) return;
    // Local clusters use trust auth (any password accepted), so probe an
    // unreachable port: open() must reject and the error must be secret-free.
    const { redactConnectionString, redactSecrets } = require("../src/modules/persistence/postgres/config");
    const secret = "WRONGSECRET123";
    const withSecret = new URL(env.appUrl);
    withSecret.port = "59999";
    withSecret.password = secret;
    const m = new PostgresPersistenceManager({
      config: loadPostgresConfig({ POSTGRES_ENABLED: "true", DATABASE_URL: withSecret.toString() }),
    });
    try {
      await assert.rejects(m.open(), (e) => !String(e.message).includes(secret));
    } finally {
      try { await m.close(); } catch (e) { /* ignore */ }
    }
    assert.ok(!redactConnectionString(withSecret.toString()).includes(secret));
    assert.ok(!redactSecrets(`connect failed for ${withSecret.toString()}`).includes(secret));
  });

  test("injection-shaped tenant id is stored and read as a literal", async (t) => {
    if (!requirePg(t)) return;
    const weird = "x' OR '1'='1";
    await S.repository.createTenant({ id: weird, name: "Injection" });
    const doc = await S.repository.registerDocument({
      tenantId: weird, title: "Inj Doc", extractedText: "inj", createdBy: "gate7",
    });
    await manager.saveAll(S);

    const S2 = freshSingletons();
    await manager.loadAll(S2);
    assert.ok(S2.repository.getDocument(weird, doc.id), "literal tenant reads its document");
    assert.equal(S2.repository.getDocument("g7_seed_t1", doc.id), null, "no cross-tenant leak");
    const { rows } = await mig.query("SELECT count(*)::int AS n FROM documents WHERE tenant_id='g7_seed_t1'");
    assert.equal(rows[0].n, 1, "seed tenant document count unchanged");
  });
});

describe("Gate 7: failure and recovery", () => {
  test("backend termination mid-transaction rolls back; pool recovers", async (t) => {
    if (!requirePg(t)) return;
    const client = await manager.pool.connect();
    client.on("error", () => { /* expected: backend terminated below */ });
    let pid;
    try {
      await client.query("BEGIN");
      await client.query("SELECT set_config('app.tenant_id', $1, true)", ["kill_t1"]);
      await client.query(
        `INSERT INTO tenants (id, name, description, root_path, document_count, active_count, created_at, updated_at)
         VALUES ('kill_t1','Killed','','',0,0,now(),now())`
      );
      pid = (await client.query("SELECT pg_backend_pid() AS pid")).rows[0].pid;
      const admin = new Client({ connectionString: env.adminUrl });
      await admin.connect();
      try {
        const term = await admin.query("SELECT pg_terminate_backend($1) AS ok", [pid]);
        assert.equal(term.rows[0].ok, true);
      } finally {
        await admin.end();
      }
      await assert.rejects(client.query("SELECT 1"));
    } finally {
      try { client.release(true); } catch (e) { /* ignore */ }
    }
    const { rows } = await mig.query("SELECT id FROM tenants WHERE id='kill_t1'");
    assert.equal(rows.length, 0, "uncommitted insert must roll back on backend kill");
    assert.equal(await manager.pool.healthCheck(), true, "pool must serve new connections after kill");
    await manager.pool.withTransaction(async (c) => {
      await c.query("SELECT set_config('app.tenant_id', $1, true)", ["kill_t2"]);
      await c.query(
        `INSERT INTO tenants (id, name, description, root_path, document_count, active_count, created_at, updated_at)
         VALUES ('kill_t2','Survivor','','',0,0,now(),now())`
      );
    }, {
      setup: async (c) => { await c.query("SELECT set_config('app.tenant_id', $1, true)", ["kill_t2"]); },
    });
    const after = await mig.query("SELECT id FROM tenants WHERE id='kill_t2'");
    assert.equal(after.rows.length, 1, "post-kill transaction commits normally");
  });

  test("statement timeout fires (57014) and pool survives", async (t) => {
    if (!requirePg(t)) return;
    const client = await manager.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SET LOCAL statement_timeout = 100");
      await assert.rejects(client.query("SELECT pg_sleep(2)"), (e) => e.code === "57014");
      await client.query("ROLLBACK");
    } finally {
      client.release();
    }
    assert.equal(await manager.pool.healthCheck(), true);
  });

  test("closed pool fails closed (unavailable), never silently succeeds", async (t) => {
    if (!requirePg(t)) return;
    const m = new PostgresPersistenceManager({
      config: loadPostgresConfig({ POSTGRES_ENABLED: "true", DATABASE_URL: env.appUrl }),
    });
    await m.open();
    const S3 = freshSingletons();
    await m.loadAll(S3);
    await m.close();
    await S3.repository.createTenant({ id: "closed_t1", name: "Closed" });
    await assert.rejects(m.saveAll(S3), (e) => e.kind === "unavailable" || e.kind === "conflict");
  });

  test("HTTP outage at flush: 500, payload suppressed, memory restored, retry succeeds", async (t) => {
    if (!requirePg(t)) return;
    const token = tokenFor("g7_out1");
    const orig = httpManager.persistTenantSlice.bind(httpManager);
    httpManager.persistTenantSlice = async () => {
      throw new PgPersistenceError("unavailable", "simulated outage at flush");
    };
    try {
      const res = await request("POST", "/api/v1/documents", {
        token, body: { title: "Outage Doc", docType: "document", extractedText: "outage", metadata: {} },
      });
      assert.equal(res.status, 500, `raw=${res.raw}`);
      assert.ok(!res.raw.includes("Outage Doc"), "success payload must be suppressed");
      assert.equal(docRepoModule.repository.getTenant("g7_out1"), null, "auto-created tenant rolled back in memory");
      const { rows } = await mig.query("SELECT id FROM documents WHERE tenant_id='g7_out1'");
      assert.equal(rows.length, 0);
    } finally {
      httpManager.persistTenantSlice = orig;
    }
    const retry = await request("POST", "/api/v1/documents", {
      token, body: { title: "Outage Doc", docType: "document", extractedText: "outage", metadata: {} },
    });
    assert.equal(retry.status, 201, `raw=${retry.raw}`);
    const { rows } = await mig.query("SELECT id FROM documents WHERE tenant_id='g7_out1' AND title='Outage Doc'");
    assert.equal(rows.length, 1);
  });

  test("client disconnect during flush: commit lands once, server survives", async (t) => {
    if (!requirePg(t)) return;
    const token = tokenFor("g7_disc1");
    const orig = httpManager.persistTenantSlice.bind(httpManager);
    httpManager.persistTenantSlice = async (...a) => {
      await sleep(300);
      return orig(...a);
    };
    try {
      await new Promise((resolve) => {
        const payload = JSON.stringify({ title: "Disconnect Doc", docType: "document", extractedText: "disc", metadata: {} });
        const req = http.request({
          hostname: "127.0.0.1",
          port: new URL(baseUrl).port,
          path: "/api/v1/documents",
          method: "POST",
          headers: {
            Authorization: token,
            "Content-Type": "application/json",
            "Content-Length": Buffer.byteLength(payload),
          },
        }, (res) => { res.resume(); res.on("end", resolve); });
        req.on("error", () => resolve());
        req.write(payload);
        req.end();
        setTimeout(() => { req.destroy(); resolve(); }, 50);
      });
      await sleep(700);
    } finally {
      httpManager.persistTenantSlice = orig;
    }
    const { rows } = await mig.query("SELECT count(*)::int AS n FROM documents WHERE tenant_id='g7_disc1' AND title='Disconnect Doc'");
    assert.equal(rows[0].n, 1, "commit landed exactly once despite disconnect");
    const after = await request("POST", "/api/v1/documents", {
      token, body: { title: "After Disconnect", docType: "document", extractedText: "x", metadata: {} },
    });
    assert.equal(after.status, 201, `server healthy after disconnect: raw=${after.raw}`);
  });

  test("subprocess SIGKILL after commit: data survives exactly once", async (t) => {
    if (!requirePg(t)) return;
    const root = path.join(__dirname, "..");
    const childScript = path.join(tmpDir, "kill-child.js");
    fs.writeFileSync(childScript, `
      const { loadPostgresConfig } = require(${JSON.stringify(path.join(root, "src/modules/persistence/postgres/config"))});
      const { PostgresPersistenceManager } = require(${JSON.stringify(path.join(root, "src/modules/persistence/postgres/pg-persistence-manager"))});
      const { DocumentRepository } = require(${JSON.stringify(path.join(root, "src/modules/document-repository/repository"))});
      const { WorkflowEngine } = require(${JSON.stringify(path.join(root, "src/modules/review-workstation/workflow"))});
      const { CorrectionStore } = require(${JSON.stringify(path.join(root, "src/modules/review-workstation/corrections"))});
      const { AuditTrail } = require(${JSON.stringify(path.join(root, "src/modules/review-workstation/audit"))});
      (async () => {
        const manager = new PostgresPersistenceManager({
          config: loadPostgresConfig({ POSTGRES_ENABLED: "true", DATABASE_URL: process.env.PGTEST_APP_URL }),
        });
        await manager.open();
        const S = { repository: new DocumentRepository({}), workflow: new WorkflowEngine(), correctionStore: new CorrectionStore(), auditTrail: new AuditTrail() };
        await manager.loadAll(S);
        if (!S.repository.getTenant("killsub_t1")) await S.repository.createTenant({ id: "killsub_t1", name: "KillSub" });
        await S.repository.registerDocument({ tenantId: "killsub_t1", title: "KillSub Doc", extractedText: "killsub-077", createdBy: "child" });
        await manager.saveAll(S);
        process.stdout.write("COMMITTED\\n");
        setInterval(() => {}, 1000);
      })().catch((e) => { console.error(e); process.exit(1); });
    `);

    const child = spawn(process.execPath, [childScript], {
      env: { ...process.env, PGTEST_APP_URL: env.appUrl },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let out = "";
    child.stdout.on("data", (d) => { out += d; });
    const deadline = Date.now() + 30000;
    while (!out.includes("COMMITTED") && Date.now() < deadline) {
      if (child.exitCode !== null) break;
      await sleep(100);
    }
    assert.ok(out.includes("COMMITTED"), `child did not commit in time (exit=${child.exitCode})`);
    child.kill("SIGKILL");
    await new Promise((r) => child.on("close", r));

    const S4 = freshSingletons();
    await manager.loadAll(S4);
    const docs = S4.repository.listDocuments("killsub_t1").filter((d) => d.title === "KillSub Doc");
    assert.equal(docs.length, 1, "killed-after-commit document present exactly once");
    assert.equal(docs[0].extractedText, "killsub-077");
  });
});

describe("Gate 7: benchmark smoke", () => {
  test("postgres-bench.js produces structured workload results", async (t) => {
    if (!requirePg(t)) return;
    const reportPath = path.join(tmpDir, "bench.json");
    const run = spawnSync(
      process.execPath,
      [path.join(__dirname, "..", "scripts", "postgres-bench.js"), "--docs", "20", "--iterations", "3", "--report", reportPath],
      { encoding: "utf8", timeout: 180000, cwd: path.join(__dirname, "..") }
    );
    assert.equal(run.status, 0, `bench failed: ${run.stderr} ${run.stdout}`);
    const report = JSON.parse(fs.readFileSync(reportPath, "utf8"));
    assert.equal(report.documents, 20);
    for (const name of ["slice_write", "hydration_loadAll", "snapshot_diff_inmemory", "point_read_rls"]) {
      const w = report.workloads[name];
      assert.ok(w, `workload ${name} present`);
      assert.ok(w.iterations >= 3, `${name} iterations`);
      assert.ok(Number.isFinite(w.medianMs) && w.medianMs >= 0, `${name} medianMs numeric`);
      assert.ok(w.p95Ms >= w.medianMs || w.iterations < 20, `${name} p95 sane`);
    }
    assert.ok(report.seedSaveAllMs > 0);
    assert.equal(report.kept, false, "bench database dropped by default");
  });
});
