process.env.API_KEYS = "default-key,deny-key";
process.env.RBAC_ASSIGNMENTS = "default-key=admin";

const { describe, it, before, after } = require("node:test");
const assert = require("node:assert/strict");
const http = require("http");

const { app } = require("../app");
const docRepoAdapter = require("../src/modules/document-repository/http-adapter");

async function setup() {
  const repo = docRepoAdapter.repository;
  if (!repo.getTenant("default")) {
    await repo.createTenant({ id: "default", name: "Default" });
  }
}

describe("Authentication & RBAC — Phase 4A", () => {
  let server;
  let baseUrl;

  before(async () => {
    await setup();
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
          try {
            resolve({ status: res.statusCode, body: JSON.parse(data) });
          } catch {
            resolve({ status: res.statusCode, body: data });
          }
        });
      });
      req.on("error", reject);
      if (body !== null) req.write(JSON.stringify(body));
      req.end();
    });
  }

  describe("Unauthenticated requests receive 401", () => {
    it("GET /api/v1/documents without API key", async () => {
      const res = await request("GET", "/api/v1/documents");
      assert.strictEqual(res.status, 401);
      assert.ok(res.body.error);
    });

    it("GET /api/v1/review-tasks without API key", async () => {
      const res = await request("GET", "/api/v1/review-tasks");
      assert.strictEqual(res.status, 401);
      assert.ok(res.body.error);
    });

    it("GET /api/v1/documents/stats without API key", async () => {
      const res = await request("GET", "/api/v1/documents/stats");
      assert.strictEqual(res.status, 401);
      assert.ok(res.body.error);
    });

    it("POST /api/v1/review-tasks without API key", async () => {
      const res = await request("POST", "/api/v1/review-tasks", {}, { documentId: "doc-1" });
      assert.strictEqual(res.status, 401);
    });
  });

  describe("Authenticated principal with admin role can access all routes", () => {
    const apiKeyHeaders = { "x-api-key": "default-key" };

    it("GET /api/v1/documents/stats returns 200", async () => {
      const res = await request("GET", "/api/v1/documents/stats", apiKeyHeaders);
      assert.strictEqual(res.status, 200);
      assert.ok(res.body.totalDocuments !== undefined);
    });

    it("GET /api/v1/review-tasks/stats returns 200 (route ordering fix)", async () => {
      const res = await request("GET", "/api/v1/review-tasks/stats", apiKeyHeaders);
      assert.strictEqual(res.status, 200);
      assert.ok(res.body.total !== undefined);
      assert.ok(res.body.byState !== undefined);
    });

    it("POST /api/v1/documents returns 201", async () => {
      const res = await request("POST", "/api/v1/documents", apiKeyHeaders, {
        title: "RBAC test document",
        tenantId: "default",
      });
      assert.strictEqual(res.status, 201);
    });
  });

  describe("Route ordering verification", () => {
    const apiKeyHeaders = { "x-api-key": "default-key" };

    it("/review-tasks/stats does not match /review-tasks/:id", async () => {
      const res = await request("GET", "/api/v1/review-tasks/stats", apiKeyHeaders);
      assert.strictEqual(res.status, 200);
      assert.notStrictEqual(res.body.error, "Review task not found");
    });

    it("/documents/stats does not match /documents/:id", async () => {
      const res = await request("GET", "/api/v1/documents/stats", apiKeyHeaders);
      assert.strictEqual(res.status, 200);
      assert.notStrictEqual(res.body.error, "Document not found");
    });
  });

  describe("RBAC permission denial", () => {
    const denyKeyHeaders = { "x-api-key": "deny-key" };

    it("GET /api/v1/documents returns 403 for authenticated but unauthorized principal", async () => {
      const res = await request("GET", "/api/v1/documents", denyKeyHeaders);
      assert.strictEqual(res.status, 403);
      assert.ok(res.body.error);
    });

    it("GET /api/v1/review-tasks returns 403 for authenticated but unauthorized principal", async () => {
      const res = await request("GET", "/api/v1/review-tasks", denyKeyHeaders);
      assert.strictEqual(res.status, 403);
      assert.ok(res.body.error);
    });

    it("GET /api/v1/documents/stats returns 403 for authenticated but unauthorized principal", async () => {
      const res = await request("GET", "/api/v1/documents/stats", denyKeyHeaders);
      assert.strictEqual(res.status, 403);
      assert.ok(res.body.error);
    });

    it("GET /api/v1/review-tasks/stats returns 403 for authenticated but unauthorized principal", async () => {
      const res = await request("GET", "/api/v1/review-tasks/stats", denyKeyHeaders);
      assert.strictEqual(res.status, 403);
      assert.ok(res.body.error);
    });
  });

  describe("Token auth via Bearer header", () => {
    it("rejects invalid JWT with 401", async () => {
      const res = await request("GET", "/api/v1/documents/stats", {
        authorization: "Bearer invalid-token",
      });
      assert.strictEqual(res.status, 401);
    });
  });
});
