/**
 * Phase 4C.1 Gate 1 — PostgreSQL infrastructure tests.
 * Connection lifecycle, failure classification, timeouts, exhaustion,
 * shutdown/reconnect, rollback, ambiguous-commit classification, redaction.
 */
const { describe, test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { Client, Pool } = require("pg");
const { provision } = require("./helpers/postgres-test-env");
const { loadPostgresConfig, redactConnectionString, redactSecrets } = require("../src/modules/persistence/postgres/config");
const { createPostgresPool } = require("../src/modules/persistence/postgres/pool");
const { classifyPgError } = require("../src/modules/persistence/postgres/errors");

let env;

before(async () => {
  env = await provision();
});

after(async () => {
  if (env && env.available) await env.cleanup();
});

function requirePg(t) {
  if (!env || !env.available) {
    t.skip(`PostgreSQL unavailable: ${env ? env.reason : "not provisioned"}`);
    return false;
  }
  return true;
}

describe("Gate 1: configuration + redaction (no server needed)", () => {
  test("defaults: pool bounds and timeouts", () => {
    const cfg = loadPostgresConfig({});
    assert.equal(cfg.enabled, false);
    assert.equal(cfg.poolMax, 10);
    assert.equal(cfg.poolMin, 0);
    assert.equal(cfg.connectionTimeoutMs, 5000);
    assert.equal(cfg.queryTimeoutMs, 30000);
  });

  test("POSTGRES_ENABLED=true without DATABASE_URL fails closed", () => {
    assert.throws(() => loadPostgresConfig({ POSTGRES_ENABLED: "true" }), /DATABASE_URL/);
  });

  test("invalid DATABASE_URL scheme fails closed when enabled", () => {
    assert.throws(
      () => loadPostgresConfig({ POSTGRES_ENABLED: "true", DATABASE_URL: "mysql://u:p@h/db" }),
      /postgres/
    );
  });

  test("invalid pool bounds are rejected", () => {
    assert.throws(() => loadPostgresConfig({ POSTGRES_POOL_MAX: "0" }), /POSTGRES_POOL_MAX/);
    assert.throws(
      () => loadPostgresConfig({ POSTGRES_POOL_MIN: "5", POSTGRES_POOL_MAX: "2" }),
      /POOL_MIN.*exceeds/
    );
    assert.throws(() => loadPostgresConfig({ POSTGRES_ENABLED: "yes" }), /POSTGRES_ENABLED/);
  });

  test("valid explicit config parses", () => {
    const cfg = loadPostgresConfig({
      POSTGRES_ENABLED: "true",
      DATABASE_URL: "postgres://ocr_app:x@127.0.0.1:5432/db",
      POSTGRES_POOL_MAX: "4",
      POSTGRES_POOL_MIN: "1",
      POSTGRES_APPLICATION_NAME: "test-app",
    });
    assert.equal(cfg.enabled, true);
    assert.equal(cfg.poolMax, 4);
    assert.equal(cfg.applicationName, "test-app");
  });

  test("connection string redaction hides password", () => {
    const redacted = redactConnectionString("postgres://ocr_app:s3cr3tpw@db.example:5432/ocr?sslmode=require&password=hunter2");
    assert.ok(!redacted.includes("s3cr3tpw"), redacted);
    assert.ok(!redacted.includes("hunter2"), redacted);
    assert.ok(redacted.includes("ocr_app"), redacted);
    assert.ok(redacted.includes("***"), redacted);
  });

  test("secret redaction scrubs free-form error text", () => {
    const out = redactSecrets("connect failed postgres://u:p4ssw0rd@h/db password=abc123 token=xyz");
    assert.ok(!out.includes("p4ssw0rd"), out);
    assert.ok(!out.includes("abc123"), out);
    assert.ok(!out.includes("token=xyz"), out);
  });

  test("error classification: SQLSTATEs map to stable kinds", () => {
    assert.equal(classifyPgError({ code: "28P01", message: "password authentication failed" }).kind, "invalid_credentials");
    assert.equal(classifyPgError({ code: "23505", message: "dup" }).kind, "unique_violation");
    assert.equal(classifyPgError({ code: "23503", message: "fk" }).kind, "foreign_key_violation");
    assert.equal(classifyPgError({ code: "57014", message: "statement timeout" }).kind, "query_timeout");
    assert.equal(classifyPgError({ code: "ECONNREFUSED", message: "refused" }, "connect").kind, "unavailable");
    assert.equal(classifyPgError({ code: "40001", message: "ser" }).kind, "serialization");
  });

  test("error classification: COMMIT-phase connection loss is ambiguous, never retryable", () => {
    const e = classifyPgError({ code: "ECONNRESET", message: "reset" }, "commit");
    assert.equal(e.kind, "ambiguous_commit");
    assert.equal(e.retryableIdempotent, false);
    const q = classifyPgError({ code: "ECONNRESET", message: "reset" }, "query");
    assert.notEqual(q.kind, "ambiguous_commit");
  });

  test("classified errors never carry raw passwords", () => {
    const e = classifyPgError({ code: "28P01", message: "password authentication failed for postgres://u:sekrit@h/db" });
    assert.ok(!e.message.includes("sekrit"), e.message);
  });
});

describe("Gate 1: pool lifecycle against isolated database", () => {
  test("valid connection + health check", async (t) => {
    if (!requirePg(t)) return;
    const cfg = loadPostgresConfig({ POSTGRES_ENABLED: "true", DATABASE_URL: env.appUrl });
    const pool = createPostgresPool(cfg);
    try {
      assert.equal(await pool.healthCheck(), true);
      const { rows } = await pool.query("SELECT current_user AS u");
      assert.equal(rows[0].u, "ocr_app");
    } finally {
      await pool.close();
    }
  });

  test("invalid credentials / nonexistent role are classified invalid_credentials", async (t) => {
    if (!requirePg(t)) return;
    // NOTE: the local development cluster uses trust auth, where a wrong
    // password for an existing role still connects. A nonexistent role fails
    // authentication on every cluster (SQLSTATE 28000) and exercises the same
    // classification path as 28P01 (bad password under scram in CI).
    const bad = env.appUrl.replace("ocr_app", "ocr_no_such_role");
    const cfg = loadPostgresConfig({ POSTGRES_ENABLED: "true", DATABASE_URL: bad, POSTGRES_CONNECTION_TIMEOUT_MS: "3000" });
    const pool = createPostgresPool(cfg);
    let leaked = null;
    try {
      try {
        leaked = await pool.connect({ retries: 0 });
      } catch (e) {
        assert.equal(e.kind, "invalid_credentials", `expected invalid_credentials, got ${e.kind}: ${e.message}`);
      }
      assert.equal(leaked, null, "connecting as a nonexistent role must fail");
      assert.equal(await pool.healthCheck(), false);
    } finally {
      if (leaked) leaked.release();
      await pool.close();
    }
  });

  test("database unavailable (dead port) fails fast as unavailable/timeout", async (t) => {
    if (!requirePg(t)) return;
    const dead = env.appUrl.replace(/:\d+\//, ":59999/");
    const cfg = loadPostgresConfig({ POSTGRES_ENABLED: "true", DATABASE_URL: dead, POSTGRES_CONNECTION_TIMEOUT_MS: "1500" });
    const pool = createPostgresPool(cfg);
    try {
      const start = Date.now();
      await assert.rejects(pool.connect({ retries: 0 }), (e) => ["unavailable", "connection_timeout"].includes(e.kind));
      assert.ok(Date.now() - start < 10000, "must fail fast, not hang");
    } finally {
      await pool.close();
    }
  });

  test("query timeout via statement_timeout surfaces as query_timeout", async (t) => {
    if (!requirePg(t)) return;
    const cfg = loadPostgresConfig({
      POSTGRES_ENABLED: "true", DATABASE_URL: env.appUrl, POSTGRES_QUERY_TIMEOUT_MS: "300",
    });
    const pool2 = createPostgresPool(cfg);
    try {
      await assert.rejects(pool2.query("SELECT pg_sleep(2)"), (e) => e.kind === "query_timeout");
    } finally {
      await pool2.close();
    }
  });

  test("transaction rollback: failed fn leaves no row", async (t) => {
    if (!requirePg(t)) return;
    const cfg = loadPostgresConfig({ POSTGRES_ENABLED: "true", DATABASE_URL: env.migratorUrl });
    const pool = createPostgresPool(cfg);
    try {
      await pool.query("CREATE TABLE IF NOT EXISTS gate1_probe (id int primary key)");
      await assert.rejects(
        pool.withTransaction(async (client) => {
          await client.query("INSERT INTO gate1_probe VALUES (1)");
          throw new Error("boom");
        }),
        /boom/
      );
      const { rows } = await pool.query("SELECT count(*)::int AS n FROM gate1_probe");
      assert.equal(rows[0].n, 0);
    } finally {
      await pool.close();
    }
  });

  test("pool exhaustion: max=1 second checkout times out instead of hanging", async (t) => {
    if (!requirePg(t)) return;
    const cfg = loadPostgresConfig({
      POSTGRES_ENABLED: "true", DATABASE_URL: env.appUrl,
      POSTGRES_POOL_MAX: "1", POSTGRES_CONNECTION_TIMEOUT_MS: "800",
    });
    const pool = createPostgresPool(cfg);
    const c1 = await pool.connect({ retries: 0 });
    try {
      await assert.rejects(pool.connect({ retries: 0 }), (e) => e.kind === "connection_timeout" || e.kind === "unavailable");
    } finally {
      c1.release();
      await pool.close();
    }
  });

  test("shutdown then reuse is refused; reconnect after close requires new pool", async (t) => {
    if (!requirePg(t)) return;
    const cfg = loadPostgresConfig({ POSTGRES_ENABLED: "true", DATABASE_URL: env.appUrl });
    const pool = createPostgresPool(cfg);
    assert.equal(await pool.healthCheck(), true);
    await pool.close();
    assert.equal(await pool.healthCheck(), false);
    await assert.rejects(pool.withTransaction(async () => {}), (e) => e.kind === "unavailable");
    const pool2 = createPostgresPool(cfg);
    try {
      assert.equal(await pool2.healthCheck(), true);
    } finally {
      await pool2.close();
    }
  });

  test("reconnection: terminated idle backend is replaced transparently", async (t) => {
    if (!requirePg(t)) return;
    const cfg = loadPostgresConfig({ POSTGRES_ENABLED: "true", DATABASE_URL: env.migratorUrl, POSTGRES_POOL_MIN: "1" });
    const pool = createPostgresPool(cfg);
    try {
      const c = await pool.connect({ retries: 0 });
      const { rows } = await c.query("SELECT pg_backend_pid() AS pid");
      const pid = rows[0].pid;
      c.release();
      const admin = new Client({ connectionString: env.adminUrl });
      await admin.connect();
      await admin.query("SELECT pg_terminate_backend($1)", [pid]);
      await admin.end();
      // pool must recover (new backend) within a few attempts
      let ok = false;
      for (let i = 0; i < 5 && !ok; i++) {
        ok = await pool.healthCheck();
        if (!ok) await new Promise((r) => setTimeout(r, 300));
      }
      assert.equal(ok, true);
    } finally {
      await pool.close();
    }
  });

  test("raw pg Pool is never exposed with credentials in stats/logs surface", async (t) => {
    if (!requirePg(t)) return;
    const cfg = loadPostgresConfig({ POSTGRES_ENABLED: "true", DATABASE_URL: env.appUrl });
    const pool = createPostgresPool(cfg);
    try {
      const stats = pool.stats();
      assert.equal(stats.max, cfg.poolMax);
      assert.ok(!JSON.stringify(stats).includes("phase4c"), "stats must not leak credentials");
    } finally {
      await pool.close();
    }
  });
});
