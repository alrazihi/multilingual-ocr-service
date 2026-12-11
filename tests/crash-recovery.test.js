// Configure auth env before requiring modules that call createSharedAuthMiddleware.
process.env.API_KEYS = "default-key";
process.env.RBAC_ASSIGNMENTS = "default-key=admin";
process.env.ALLOW_DEV_AUTH_FALLBACK = "true";

const { spawn } = require("child_process");
const fs = require("fs");
const path = require("path");
const os = require("os");
const assert = require("node:assert/strict");

// Domain singletons + persistence manager for bootstrapping a default tenant.
// This runs in-process at test setup time; all mutation-under-test calls go
// through the real HTTP API in subprocesses.
const { createPersistenceManager } = require("../src/modules/persistence");
const docRepoModule = require("../src/modules/document-repository/http-adapter");
const revWorkstation = require("../src/modules/review-workstation");

function findFreePort() {
  return new Promise((resolve, reject) => {
    const { createServer } = require("http");
    const server = createServer();
    server.listen(0, "127.0.0.1", () => {
      const port = server.address().port;
      server.close(() => resolve(port));
    });
    server.on("error", reject);
  });
}

function waitForPort(port, timeout = 15000) {
  const start = Date.now();
  return new Promise((resolve, reject) => {
    function attempt() {
      const req = require("http").get(`http://127.0.0.1:${port}/health`, (res) => {
        if (res.statusCode === 200) resolve();
        else retry();
      });
      req.on("error", retry);
      req.setTimeout(1000, () => { req.destroy(); retry(); });
    }
    function retry() {
      if (Date.now() - start > timeout) reject(new Error(`Timeout waiting for port ${port}`));
      else setTimeout(attempt, 200);
    }
    attempt();
  });
}

function httpRequest(method, baseUrl, path, headers = {}, body = null) {
  return new Promise((resolve, reject) => {
    const url = new URL(path, baseUrl);
    const opts = {
      hostname: "127.0.0.1",
      port: url.port,
      path: url.pathname + url.search,
      method,
      headers: { ...headers },
    };
    if (body !== null) {
      const json = JSON.stringify(body);
      opts.headers["Content-Type"] = "application/json";
      opts.headers["Content-Length"] = Buffer.byteLength(json);
    }
    const req = require("http").request(opts, (res) => {
      let data = "";
      res.on("data", (chunk) => (data += chunk));
      res.on("end", () => {
        try { resolve({ status: res.statusCode, body: JSON.parse(data) }); }
        catch { resolve({ status: res.statusCode, body: data }); }
      });
    });
    req.on("error", reject);
    req.setTimeout(10000, () => { req.destroy(); reject(new Error("Request timeout")); });
    if (body !== null) req.write(JSON.stringify(body));
    req.end();
  });
}

function spawnApp(port, dbPath, extraEnv = {}) {
  const appEnv = {
    ...process.env,
    ...extraEnv,
    PORT: String(port),
    DATABASE_PATH: dbPath,
    PERSISTENCE_ENABLED: "true",
    PERSISTENCE_REQUIRED: "true",
    API_KEYS: "default-key",
    RBAC_ASSIGNMENTS: "default-key=admin",
    ALLOW_DEV_AUTH_FALLBACK: "true",
  };
  return spawn("node", ["app.js"], {
    cwd: path.resolve("C:\\gitproject\\multilingual-ocr-service"),
    env: appEnv,
    stdio: ["ignore", "pipe", "pipe"],
  });
}

async function stopProcess(child) {
  child.kill("SIGKILL");
  await new Promise((resolve) => child.on("exit", resolve));
}

// Bootstrap: create the default tenant and persist it to the DB before
// any crash-test mutations run. This is test setup only; the mutations
// under test all go through the real HTTP API.
async function bootstrapDefaultTenant(dbPath) {
  process.env.DATABASE_PATH = dbPath;
  process.env.PERSISTENCE_ENABLED = "true";
  const pm = createPersistenceManager({ requirePersistence: true });
  pm.open();
  await docRepoModule.repository.createTenant({ id: "default", name: "Default" });
  pm.saveAll({
    repository: docRepoModule.repository,
    workflow: revWorkstation.workflow,
    correctionStore: revWorkstation.store,
    auditTrail: revWorkstation.audit,
  });
  pm.close();
}

async function cleanupDb(dbPath) {
  if (fs.existsSync(dbPath)) fs.unlinkSync(dbPath);
  // SQLite WAL/shm sidecars
  for (const suffix of ["-wal", "-shm"]) {
    const p = dbPath + suffix;
    if (fs.existsSync(p)) fs.unlinkSync(p);
  }
}

async function runCrashTest(name, mutationFn, verifyFn) {
  const dbPath = path.join(os.tmpdir(), `ocr-crash-${name}-${Date.now()}.db`);
  await bootstrapDefaultTenant(dbPath);

  try {
    // Phase 1: Start app, do mutation via real HTTP API, get success response
    const port1 = await findFreePort();
    const baseUrl1 = `http://127.0.0.1:${port1}`;
    const authHeaders = { "x-api-key": "default-key" };

    console.log(`[${name}] Starting app on port ${port1}...`);
    const child1 = spawnApp(port1, dbPath);
    await waitForPort(port1);
    console.log(`[${name}] App ready, executing mutation...`);

    await mutationFn(baseUrl1, authHeaders);
    console.log(`[${name}] Mutation succeeded, killing process...`);
    await stopProcess(child1);

    // Phase 2: Fresh app process on same DB, verify data survived
    const port2 = await findFreePort();
    const baseUrl2 = `http://127.0.0.1:${port2}`;
    console.log(`[${name}] Restarting on port ${port2}...`);
    const child2 = spawnApp(port2, dbPath);
    await waitForPort(port2);
    console.log(`[${name}] Fresh app ready, verifying data...`);

    await verifyFn(baseUrl2, authHeaders);
    console.log(`[${name}] PASS: Data survived crash-recovery`);

    await stopProcess(child2);
    return true;
  } catch (err) {
    console.error(`[${name}] FAIL:`, err.message);
    throw err;
  } finally {
    // Give SQLite a moment to release file handles before cleanup.
    await new Promise((r) => setTimeout(r, 500));
    cleanupDb(dbPath);
  }
}

async function main() {
  console.log("=== Crash-Recovery Subprocess Tests ===\n");

  // Test 1: Document creation
  await runCrashTest("doc-create", async (baseUrl, headers) => {
    const res = await httpRequest("POST", baseUrl, "/api/v1/documents", headers, {
      title: "Crash Test Doc",
      tenantId: "default",
    });
    assert.strictEqual(res.status, 201, "Document creation should return 201");
    assert.ok(res.body.document?.id, "Should return document id");
  }, async (baseUrl, headers) => {
    const res = await httpRequest("GET", baseUrl, "/api/v1/documents", headers);
    assert.strictEqual(res.status, 200);
    assert.ok(res.body.items.length >= 1, "Document should persist");
    assert.ok(res.body.items.some(d => d.title === "Crash Test Doc"), "Document title matches");
  });

  // Test 2: Document metadata update (version creation path)
  await runCrashTest("doc-version", async (baseUrl, headers) => {
    const createRes = await httpRequest("POST", baseUrl, "/api/v1/documents", headers, {
      title: "Version Test Doc",
      tenantId: "default",
    });
    assert.strictEqual(createRes.status, 201);
    const docId = createRes.body.document.id;

    const updateRes = await httpRequest("PATCH", baseUrl, `/api/v1/documents/${docId}/metadata`, headers, {
      metadata: { key: "crash-test-value" },
    });
    assert.strictEqual(updateRes.status, 200, "Metadata update should return 200");
  }, async (baseUrl, headers) => {
    const listRes = await httpRequest("GET", baseUrl, "/api/v1/documents", headers);
    assert.strictEqual(listRes.status, 200);
    const doc = listRes.body.items.find(d => d.title === "Version Test Doc");
    assert.ok(doc, "Document should persist");
    const detailRes = await httpRequest("GET", baseUrl, `/api/v1/documents/${doc.id}`, headers);
    assert.strictEqual(detailRes.status, 200);
    assert.ok(detailRes.body.document.metadata?.key === "crash-test-value", "Metadata should persist");
  });

  // Test 3: Correction creation
  await runCrashTest("correction", async (baseUrl, headers) => {
    const createRes = await httpRequest("POST", baseUrl, "/api/v1/documents", headers, {
      title: "Correction Test Doc",
      tenantId: "default",
    });
    assert.strictEqual(createRes.status, 201);
    const docId = createRes.body.document.id;

    const corrRes = await httpRequest("POST", baseUrl, `/api/v1/documents/${docId}/correct`, headers, {
      type: "text",
      targetId: "t1",
      originalValue: "before",
      correctedValue: "after",
    });
    assert.strictEqual(corrRes.status, 201, "Correction creation should return 201");
    assert.ok(corrRes.body.correction?.id, "Should return correction id");
  }, async (baseUrl, headers) => {
    const listRes = await httpRequest("GET", baseUrl, "/api/v1/documents", headers);
    assert.strictEqual(listRes.status, 200);
    const doc = listRes.body.items.find(d => d.title === "Correction Test Doc");
    assert.ok(doc, "Document should persist");
    const detailRes = await httpRequest("GET", baseUrl, `/api/v1/documents/${doc.id}`, headers);
    assert.strictEqual(detailRes.status, 200);
    const audit = detailRes.body.document.auditTrail || [];
    assert.ok(audit.some(a => a.action === "correction_submitted"), "Correction audit entry should persist");
  });

  // Test 4: Workflow task approval
  await runCrashTest("task-approve", async (baseUrl, headers) => {
    const createRes = await httpRequest("POST", baseUrl, "/api/v1/documents", headers, {
      title: "Task Approve Test Doc",
      tenantId: "default",
    });
    assert.strictEqual(createRes.status, 201);
    const docId = createRes.body.document.id;

    const taskRes = await httpRequest("POST", baseUrl, "/api/v1/review-tasks", headers, {
      documentId: docId,
      reviewer: "default-key",
    });
    assert.strictEqual(taskRes.status, 201, "Task creation should return 201");
    const taskId = taskRes.body.task.id;

    const approveRes = await httpRequest("POST", baseUrl, `/api/v1/review-tasks/${taskId}/approve`, headers, {
      userId: "default-key",
    });
    assert.strictEqual(approveRes.status, 200, "Task approval should return 200");
  }, async (baseUrl, headers) => {
    const taskRes = await httpRequest("GET", baseUrl, "/api/v1/review-tasks", headers);
    assert.strictEqual(taskRes.status, 200);
    const task = taskRes.body.tasks.find(t => t.documentId && t.state === "approved");
    assert.ok(task, "Approved task should persist");
    const detailRes = await httpRequest("GET", baseUrl, `/api/v1/review-tasks/${task.id}`, headers);
    assert.strictEqual(detailRes.status, 200);
    assert.strictEqual(detailRes.body.task.state, "approved", "Task state should be approved");
  });

  // Test 5: Audit-log entries survival
  await runCrashTest("audit-log", async (baseUrl, headers) => {
    const createRes = await httpRequest("POST", baseUrl, "/api/v1/documents", headers, {
      title: "Audit Log Test Doc",
      tenantId: "default",
    });
    assert.strictEqual(createRes.status, 201);
    const docId = createRes.body.document.id;

    await httpRequest("PATCH", baseUrl, `/api/v1/documents/${docId}/metadata`, headers, {
      metadata: { auditTest: "value" },
    });
    await httpRequest("POST", baseUrl, `/api/v1/documents/${docId}/correct`, headers, {
      type: "text",
      targetId: "audit-target",
      originalValue: "old",
      correctedValue: "new",
    });
  }, async (baseUrl, headers) => {
    const listRes = await httpRequest("GET", baseUrl, "/api/v1/documents", headers);
    assert.strictEqual(listRes.status, 200);
    const doc = listRes.body.items.find(d => d.title === "Audit Log Test Doc");
    assert.ok(doc, "Document should persist");
    const detailRes = await httpRequest("GET", baseUrl, `/api/v1/documents/${doc.id}`, headers);
    assert.strictEqual(detailRes.status, 200);
    const audit = detailRes.body.document.auditTrail || [];
    assert.ok(audit.some(a => a.action === "metadata_updated"), "Metadata update audit should persist");
    assert.ok(audit.some(a => a.action === "correction_submitted"), "Correction audit should persist");
  });

  console.log("\n=== All crash-recovery tests passed ===");
}

main().catch(e => { console.error("FAIL:", e); process.exit(1); });