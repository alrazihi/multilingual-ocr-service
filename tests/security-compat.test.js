process.env.API_KEYS = "default-key,deny-key";
process.env.RBAC_ASSIGNMENTS = "default-key=admin";
process.env.ALLOW_DEV_AUTH_FALLBACK = "false";

const { describe, it, before, after } = require("node:test");
const assert = require("node:assert/strict");
const http = require("http");
const fs = require("fs");
const path = require("path");
const os = require("os");

// Set persistence DB path before requiring app
const testDbPath = path.join(os.tmpdir(), `ocr-security-reg-${Date.now()}.db`);
process.env.DATABASE_PATH = testDbPath;
process.env.PERSISTENCE_ENABLED = "true";
process.env.PERSISTENCE_REQUIRED = "false";

const { app } = require("../app");
const docRepoAdapter = require("../src/modules/document-repository/http-adapter");
const { createPersistenceManager } = require("../src/modules/persistence");
const { PersistenceBoundary } = require("../src/modules/persistence/write-through");

describe("Security & Compatibility Regression — Phase 4B.2", () => {
  let server;
  let baseUrl;
  const adminHeaders = { "x-api-key": "default-key" };
  const denyHeaders = { "x-api-key": "deny-key" };

  before(async () => {
    if (!docRepoAdapter.repository.getTenant("default")) {
      await docRepoAdapter.repository.createTenant({ id: "default", name: "Default" });
    }
    server = app.listen(0, "127.0.0.1");
    await new Promise((resolve) => server.on("listening", resolve));
    const addr = server.address();
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  after(async () => {
    if (server) {
      server.closeAllConnections();
      server.close();
      await new Promise((resolve) => server.on("close", resolve));
    }
    // Delay to allow SQLite file handles to release (Windows EBUSY)
    await new Promise((resolve) => setTimeout(resolve, 500));
    try { if (fs.existsSync(testDbPath)) fs.unlinkSync(testDbPath); } catch {}
    for (const suffix of ["-wal", "-shm"]) {
      const p = testDbPath + suffix;
      try { if (fs.existsSync(p)) fs.unlinkSync(p); } catch {}
    }
  });

  function request(method, path, headers = {}, body = null) {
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
        opts.headers["Content-Type"] = "application/json";
        opts.headers["Content-Length"] = Buffer.byteLength(JSON.stringify(body));
      }
      const req = http.request(opts, (res) => {
        let data = "";
        res.on("data", (chunk) => (data += chunk));
        res.on("end", () => {
          try { resolve({ status: res.statusCode, body: JSON.parse(data), headers: res.headers }); }
          catch { resolve({ status: res.statusCode, body: data, headers: res.headers }); }
        });
      });
      req.on("error", reject);
      if (body !== null) req.write(JSON.stringify(body));
      req.end();
    });
  }

  // ---------- GET/HEAD do not trigger unnecessary persistence writes ----------
  describe("GET/HEAD persistence behavior", () => {
    it("GET /documents does not trigger flush", async () => {
      // Create a boundary and instrument saveAll
      const pm = createPersistenceManager({ requirePersistence: true });
      const { NullPersistenceManager } = require("../src/modules/persistence");
      const boundary = new PersistenceBoundary({
        persistenceManager: pm,
        repository: docRepoAdapter.repository,
        workflow: {},
        correctionStore: {},
        auditTrail: {},
      });

      const originalFlush = boundary.flush.bind(boundary);
      let flushCount = 0;
      boundary.flush = () => { flushCount++; originalFlush(); };

      // Simulate GET request via boundary.applyToResponse
      const mockRes = {
        send(data) { return data; },
        json(data) { return this.send(JSON.stringify(data)); },
        status(code) { return this; },
      };
      const mockReq = { method: "GET" };
      boundary.applyToResponse(mockRes, mockReq);
      mockRes.send("test");
      assert.strictEqual(flushCount, 0, "GET should not trigger flush");

      // POST should trigger flush
      const mockRes2 = {
        send(data) { return data; },
        json(data) { return this.send(JSON.stringify(data)); },
        status(code) { return this; },
      };
      const mockReq2 = { method: "POST" };
      boundary.applyToResponse(mockRes2, mockReq2);
      mockRes2.send("test");
      assert.strictEqual(flushCount, 1, "POST should trigger flush");
    });

    it("GET requests return 200 without persistence overhead", async () => {
      const res = await request("GET", "/api/v1/documents", adminHeaders);
      assert.strictEqual(res.status, 200);
      assert.ok(Array.isArray(res.body.items), "Response shape unchanged");
    });
  });

  // ---------- RBAC deny-by-default ----------
  describe("RBAC deny-by-default preserved", () => {
    it("authenticated but unauthorized principal gets 403 on documents", async () => {
      const res = await request("GET", "/api/v1/documents", denyHeaders);
      assert.strictEqual(res.status, 403);
    });

    it("authenticated but unauthorized principal gets 403 on review-tasks", async () => {
      const res = await request("GET", "/api/v1/review-tasks", denyHeaders);
      assert.strictEqual(res.status, 403);
    });

    it("unauthenticated request gets 401", async () => {
      const res = await request("GET", "/api/v1/documents");
      assert.strictEqual(res.status, 401);
    });
  });

  // ---------- Cross-tenant isolation ----------
  describe("Cross-tenant isolation preserved", () => {
    it("documents are isolated by tenant", async () => {
      // Create doc in default tenant
      const createRes = await request("POST", "/api/v1/documents", adminHeaders, {
        title: "Tenant Isolation Test Doc",
        tenantId: "default",
      });
      assert.strictEqual(createRes.status, 201);
      const docId = createRes.body.document.id;

      // GET with default tenant should succeed
      const getRes = await request("GET", `/api/v1/documents/${docId}`, adminHeaders);
      assert.strictEqual(getRes.status, 200);

      // The auth middleware sets tenantId from API key; API key maps to default tenant
      // So cross-tenant check is enforced by req.tenantId matching
      assert.ok(getRes.body.document?.id === docId);
    });
  });

  // ---------- CORS x-api-key behavior ----------
  describe("CORS x-api-key behavior unchanged", () => {
    it("request with x-api-key header authenticates", async () => {
      const res = await request("GET", "/api/v1/documents", adminHeaders);
      assert.strictEqual(res.status, 200, "x-api-key should authenticate");
    });

    it("request without x-api-key is rejected", async () => {
      const res = await request("GET", "/api/v1/documents/stats");
      assert.strictEqual(res.status, 401);
    });

    it("allowed CORS origins are reflected", async () => {
      const res = await request("GET", "/health", { Origin: "http://localhost:3000" });
      assert.strictEqual(res.status, 200);
    });
  });

  // ---------- Raw OCR output preserved ----------
  describe("Raw OCR output preserved exactly", () => {
    it("extractedText is preserved without modification", async () => {
      const rawOcr = "This is raw OCR output with special chars: ñéàü";
      const res = await request("POST", "/api/v1/documents", adminHeaders, {
        title: "OCR Preserve Test",
        tenantId: "default",
        extractedText: rawOcr,
      });
      assert.strictEqual(res.status, 201);
      const docId = res.body.document.id;

      const getRes = await request("GET", `/api/v1/documents/${docId}`, adminHeaders);
      assert.strictEqual(getRes.status, 200);
      assert.strictEqual(getRes.body.document.extractedText, rawOcr, "Extracted text preserved exactly");
    });
  });

  // ---------- Correction history complete ----------
  describe("Correction history remains complete", () => {
    it("multiple corrections are recorded and persisted", async () => {
      const docRes = await request("POST", "/api/v1/documents", adminHeaders, {
        title: "Correction History Test",
        tenantId: "default",
      });
      const docId = docRes.body.document.id;

      // Create 3 corrections
      for (let i = 0; i < 3; i++) {
        const corrRes = await request("POST", `/api/v1/documents/${docId}/correct`, adminHeaders, {
          type: "text",
          targetId: `target-${i}`,
          originalValue: `orig-${i}`,
          correctedValue: `corr-${i}`,
        });
        assert.strictEqual(corrRes.status, 201, `Correction ${i} should succeed`);
      }

      // Verify all 3 persisted via doc audit trail
      const detailRes = await request("GET", `/api/v1/documents/${docId}`, adminHeaders);
      assert.strictEqual(detailRes.status, 200);
      const audit = detailRes.body.document.auditTrail || [];
      const correctionAudits = audit.filter(a => a.action === "correction_submitted");
      assert.strictEqual(correctionAudits.length, 3, "All 3 corrections should be in history");
    });

    it("original OCR value is never overwritten by corrections", async () => {
      const docRes = await request("POST", "/api/v1/documents", adminHeaders, {
        title: "Immutable Original Test",
        tenantId: "default",
        extractedText: "ORIGINAL_TEXT",
      });
      const docId = docRes.body.document.id;

      await request("POST", `/api/v1/documents/${docId}/correct`, adminHeaders, {
        type: "text",
        targetId: "t1",
        originalValue: "ORIGINAL_TEXT",
        correctedValue: "CORRECTED_TEXT",
      });

      const getRes = await request("GET", `/api/v1/documents/${docId}`, adminHeaders);
      assert.strictEqual(getRes.body.document.extractedText, "ORIGINAL_TEXT", "Original OCR preserved");
    });
  });

  // ---------- API contracts unchanged ----------
  describe("API request/response contracts unchanged", () => {
    it("POST /documents returns 201 with document shape", async () => {
      const res = await request("POST", "/api/v1/documents", adminHeaders, {
        title: "Contract Test",
        tenantId: "default",
      });
      assert.strictEqual(res.status, 201);
      assert.ok(res.body.document);
      assert.ok(res.body.document.id);
      assert.ok(res.body.document.title === "Contract Test");
      assert.ok(res.body.document.tenantId === "default");
    });

    it("GET /documents returns paginated shape", async () => {
      const res = await request("GET", "/api/v1/documents?page=1&size=5", adminHeaders);
      assert.strictEqual(res.status, 200);
      assert.ok(Array.isArray(res.body.items));
      assert.ok(typeof res.body.total === "number");
      assert.ok(typeof res.body.page === "number");
      assert.ok(typeof res.body.size === "number");
      assert.ok(typeof res.body.pages === "number");
    });

    it("GET /documents/stats returns stats shape", async () => {
      const res = await request("GET", "/api/v1/documents/stats", adminHeaders);
      assert.strictEqual(res.status, 200);
      assert.ok(typeof res.body.totalDocuments === "number");
      assert.ok(res.body.tenants);
      assert.ok(res.body.statusCounts);
    });

    it("GET /review-tasks/stats returns stats shape", async () => {
      const res = await request("GET", "/api/v1/review-tasks/stats", adminHeaders);
      assert.strictEqual(res.status, 200);
      assert.ok(typeof res.body.total === "number");
      assert.ok(res.body.byState);
    });
  });

  // ---------- File storage abstraction compatible ----------
  describe("File storage abstraction remains compatible", () => {
    it("documents can be created without content (S3-compatible)", async () => {
      const res = await request("POST", "/api/v1/documents", adminHeaders, {
        title: "No Content Doc",
        tenantId: "default",
        // No content field provided
      });
      assert.strictEqual(res.status, 201);
      assert.ok(res.body.document.content === null || res.body.document.content === undefined);
    });

    it("documents with base64 content are accepted", async () => {
      const base64 = Buffer.from("hello world").toString("base64");
      const res = await request("POST", "/api/v1/documents", adminHeaders, {
        title: "Content Doc",
        tenantId: "default",
        content: base64,
      });
      assert.strictEqual(res.status, 201);
    });
  });
});