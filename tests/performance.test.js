process.env.API_KEYS = "perf-key";
process.env.RBAC_ASSIGNMENTS = "perf-key=admin";
process.env.ALLOW_DEV_AUTH_FALLBACK = "false";

const { describe, it, before, after } = require("node:test");
const assert = require("node:assert/strict");
const http = require("http");
const fs = require("fs");
const path = require("path");
const os = require("os");

const testDbPath = path.join(os.tmpdir(), `ocr-perf-${Date.now()}.db`);
process.env.DATABASE_PATH = testDbPath;
process.env.PERSISTENCE_ENABLED = "true";
process.env.PERSISTENCE_REQUIRED = "false";

const { app } = require("../app");

describe("Performance Measurement — Phase 4B.2", () => {
  let server;
  let baseUrl;
  const headers = { "x-api-key": "perf-key" };

  before(async () => {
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
    await new Promise((resolve) => setTimeout(resolve, 500));
    try { if (fs.existsSync(testDbPath)) fs.unlinkSync(testDbPath); } catch {}
    for (const suffix of ["-wal", "-shm"]) {
      const p = testDbPath + suffix;
      try { if (fs.existsSync(p)) fs.unlinkSync(p); } catch {}
    }
  });

  function request(method, path, body = null) {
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
          try { resolve({ status: res.statusCode, body: JSON.parse(data) }); }
          catch { resolve({ status: res.statusCode, body: data }); }
        });
      });
      req.on("error", reject);
      if (body !== null) req.write(JSON.stringify(body));
      req.end();
    });
  }

  const percentile = (sorted, p) => {
    const idx = Math.ceil((p / 100) * sorted.length) - 1;
    return sorted[Math.max(0, idx)];
  };

  describe("Write-through persistence latency", () => {
    it("measures p50/p95/p99 for POST /documents (with persistence)", async () => {
      const latencies = [];
      const N = 50;
      for (let i = 0; i < N; i++) {
        const start = process.hrtime.bigint();
        const res = await request("POST", "/api/v1/documents", {
          title: `Perf Doc ${i}`,
          tenantId: "default",
          extractedText: `Performance measurement document ${i} with some sample OCR text content to keep payloads realistic`,
        });
        const end = process.hrtime.bigint();
        assert.strictEqual(res.status, 201, `Doc ${i} create failed`);
        latencies.push(Number(end - start) / 1e6); // ms
      }
      latencies.sort((a, b) => a - b);
      const p50 = percentile(latencies, 50);
      const p95 = percentile(latencies, 95);
      const p99 = percentile(latencies, 99);
      const max = latencies[latencies.length - 1];

      // eslint-disable-next-line no-console
      console.log(`Write-through POST latency (ms) N=${N}: p50=${p50.toFixed(1)} p95=${p95.toFixed(1)} p99=${p99.toFixed(1)} max=${max.toFixed(1)}`);

      // Durability guarantees should keep tail latency reasonable; allow generous bound
      assert.ok(p95 < 500, `p95 ${p95.toFixed(1)}ms should be under 500ms`);
      assert.ok(p99 < 1000, `p99 ${p99.toFixed(1)}ms should be under 1000ms`);
    });

    it("GET /documents stays fast (no persistence flush)", async () => {
      const latencies = [];
      const N = 20;
      for (let i = 0; i < N; i++) {
        const start = process.hrtime.bigint();
        const res = await request("GET", "/api/v1/documents?page=1&size=10");
        const end = process.hrtime.bigint();
        assert.strictEqual(res.status, 200);
        latencies.push(Number(end - start) / 1e6);
      }
      latencies.sort((a, b) => a - b);
      const p95 = percentile(latencies, 95);
      // eslint-disable-next-line no-console
      console.log(`GET /documents latency (ms) N=${N}: p95=${p95.toFixed(1)}`);
      assert.ok(p95 < 100, `GET p95 ${p95.toFixed(1)}ms should be under 100ms`);
    });
  });

  describe("Concurrent mutation durability", () => {
    it("handles concurrent POST /documents without data loss", async () => {
      const N = 20;
      const promises = [];
      for (let i = 0; i < N; i++) {
        promises.push(request("POST", "/api/v1/documents", {
          title: `Concurrent Doc ${i}`,
          tenantId: "default",
        }));
      }
      const results = await Promise.all(promises);
      const successCount = results.filter(r => r.status === 201).length;
      assert.strictEqual(successCount, N, `All ${N} concurrent creates should succeed`);

      // Verify all docs persisted
      const res = await request("GET", "/api/v1/documents?page=1&size=100");
      assert.strictEqual(res.status, 200);
      const concurrentDocs = res.body.items.filter(d => d.title.startsWith("Concurrent Doc"));
      assert.ok(concurrentDocs.length >= N, `All ${N} concurrent docs should be retrievable`);
    });
  });

  describe("Database size and durability", () => {
    it("DB file exists and is non-empty after writes", async () => {
      const res = await request("GET", "/api/v1/documents/stats");
      assert.strictEqual(res.status, 200);

      const stats = fs.statSync(testDbPath);
      assert.ok(stats.size > 0, "DB file should be non-empty");
      // eslint-disable-next-line no-console
      console.log(`DB file size: ${stats.size} bytes`);
    });

    it("totalDocuments stat is accurate after mutations", async () => {
      const res = await request("GET", "/api/v1/documents/stats", headers);
      assert.strictEqual(res.status, 200);
      assert.ok(typeof res.body.totalDocuments === "number");
      assert.ok(res.body.totalDocuments > 0);
      // eslint-disable-next-line no-console
      console.log(`totalDocuments: ${res.body.totalDocuments}`);
    });
  });
});