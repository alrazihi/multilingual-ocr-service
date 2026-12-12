/**
 * Phase 4C.1 Gate 3 — tenant isolation + RLS tests, executed as ocr_app
 * (never the owner). Covers SELECT/INSERT/UPDATE/DELETE/JOIN/subquery/FK
 * paths, missing/malformed/mismatched context, prepared statements, and
 * pooled-connection context leakage.
 */
const { describe, test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { Client } = require("pg");
const { provision } = require("./helpers/postgres-test-env");
const { runMigrations } = require("../src/modules/persistence/postgres/migrate");
const { loadPostgresConfig } = require("../src/modules/persistence/postgres/config");
const { createPostgresPool } = require("../src/modules/persistence/postgres/pool");

let env;
let mig;
let app;

before(async () => {
  env = await provision();
  if (!env.available) return;
  mig = new Client({ connectionString: env.migratorUrl });
  await mig.connect();
  await runMigrations(mig);
  app = new Client({ connectionString: env.appUrl });
  await app.connect();
  // Seed as migrator (BYPASSRLS owner process): two tenants with data.
  await mig.query(`INSERT INTO tenants (id, name, created_at, updated_at) VALUES ('rls_a','A',now(),now()),('rls_b','B',now(),now()) ON CONFLICT DO NOTHING`);
  await mig.query(`INSERT INTO documents (tenant_id,id,title,status,ocr_status,extracted_text,created_at,updated_at) VALUES ('rls_a','doc_a','ta','active','indexed','A-OCR',now(),now()),('rls_b','doc_b','tb','active','indexed','B-OCR',now(),now()) ON CONFLICT DO NOTHING`);
  await mig.query(`INSERT INTO document_versions (tenant_id,document_id,version,ocr_text) VALUES ('rls_a','doc_a',1,'A-v1'),('rls_b','doc_b',1,'B-v1') ON CONFLICT DO NOTHING`);
  await mig.query(`INSERT INTO review_tasks (tenant_id,id,document_id,state) VALUES ('rls_a','task_a','doc_a','pending'),('rls_b','task_b','doc_b','pending') ON CONFLICT DO NOTHING`);
  await mig.query(`INSERT INTO corrections (tenant_id,id,document_id,target_id,corrected_value,version) VALUES ('rls_a','corr_a','doc_a','f1','"x"',1),('rls_b','corr_b','doc_b','f1','"y"',1) ON CONFLICT DO NOTHING`);
});

after(async () => {
  if (app) { try { await app.end(); } catch (e) { /* ignore */ } }
  if (mig) { try { await mig.end(); } catch (e) { /* ignore */ } }
  if (env && env.available) await env.cleanup();
});

function requirePg(t) {
  if (!env || !env.available) { t.skip(`PostgreSQL unavailable: ${env ? env.reason : "not provisioned"}`); return false; }
  return true;
}

async function inTenant(client, tenantId, fn) {
  await client.query("BEGIN");
  try {
    if (tenantId !== null) await client.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId]);
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  }
}

describe("Gate 3: RLS as ocr_app", () => {
  test("app role cannot bypass RLS and is not owner/superuser", async (t) => {
    if (!requirePg(t)) return;
    const { rows } = await app.query(
      `SELECT rolbypassrls, rolsuper FROM pg_roles WHERE rolname = current_user`
    );
    assert.equal(rows[0].rolbypassrls, false);
    assert.equal(rows[0].rolsuper, false);
    assert.equal((await app.query("SELECT current_user AS u")) .rows[0].u, "ocr_app");
    // cannot assume migrator role
    await assert.rejects(app.query("SET ROLE ocr_migrator"), (e) => e.code === "42501");
    await app.query("RESET ROLE");
  });

  test("missing tenant context denies everything (fail closed)", async (t) => {
    if (!requirePg(t)) return;
    await inTenant(app, null, async (c) => {
      for (const tbl of ["documents", "document_versions", "review_tasks", "corrections", "audit_log", "operations", "legal_hold_documents"]) {
        const { rows } = await c.query(`SELECT count(*)::int AS n FROM ${tbl}`);
        assert.equal(rows[0].n, 0, `${tbl} must be empty without tenant context`);
      }
    });
  });

  test("malformed (empty) tenant context matches nothing", async (t) => {
    if (!requirePg(t)) return;
    await inTenant(app, "", async (c) => {
      const { rows } = await c.query("SELECT count(*)::int AS n FROM documents");
      assert.equal(rows[0].n, 0);
    });
  });

  test("SELECT/JOIN/subquery are tenant-scoped", async (t) => {
    if (!requirePg(t)) return;
    await inTenant(app, "rls_a", async (c) => {
      const docs = await c.query("SELECT id FROM documents ORDER BY id");
      assert.deepEqual(docs.rows.map((r) => r.id), ["doc_a"]);
      const joined = await c.query(
        `SELECT d.id AS doc, v.version FROM documents d JOIN document_versions v ON v.tenant_id=d.tenant_id AND v.document_id=d.id`
      );
      assert.deepEqual(joined.rows.map((r) => r.doc), ["doc_a"]);
      const sub = await c.query(
        `SELECT id FROM documents WHERE id IN (SELECT document_id FROM review_tasks)`
      );
      assert.deepEqual(sub.rows.map((r) => r.id), ["doc_a"]);
      const corr = await c.query("SELECT id FROM corrections");
      assert.deepEqual(corr.rows.map((r) => r.id), ["corr_a"]);
    });
    await inTenant(app, "rls_b", async (c) => {
      const docs = await c.query("SELECT id FROM documents ORDER BY id");
      assert.deepEqual(docs.rows.map((r) => r.id), ["doc_b"]);
    });
  });

  test("INSERT with mismatched tenant is rejected by WITH CHECK", async (t) => {
    if (!requirePg(t)) return;
    await assert.rejects(
      inTenant(app, "rls_a", async (c) => {
        await c.query(`INSERT INTO documents (tenant_id,id,created_at,updated_at) VALUES ('rls_b','doc_evil',now(),now())`);
      }),
      (e) => e.code === "42501"
    );
  });

  test("UPDATE cross-tenant affects zero rows; DELETE privilege denied outright", async (t) => {
    if (!requirePg(t)) return;
    await inTenant(app, "rls_a", async (c) => {
      const upd = await c.query(`UPDATE documents SET title='hacked' WHERE tenant_id='rls_b' AND id='doc_b'`);
      assert.equal(upd.rowCount, 0);
    });
    // ocr_app has no DELETE privilege on documents at all: denial is stronger
    // than rowCount=0 and proves DELETE cannot cross (or touch) any tenant.
    await assert.rejects(
      inTenant(app, "rls_a", async (c) => {
        await c.query(`DELETE FROM documents WHERE tenant_id='rls_b' AND id='doc_b'`);
      }),
      (e) => e.code === "42501"
    );
    const { rows } = await mig.query(`SELECT title FROM documents WHERE tenant_id='rls_b' AND id='doc_b'`);
    assert.equal(rows[0].title, "tb");
  });

  test("FK path: inserting child for other tenant's parent fails (composite FK)", async (t) => {
    if (!requirePg(t)) return;
    await assert.rejects(
      inTenant(app, "rls_a", async (c) => {
        await c.query(`INSERT INTO document_versions (tenant_id,document_id,version,ocr_text) VALUES ('rls_a','doc_b',7,'evil')`);
      }),
      (e) => e.code === "23503"
    );
  });

  test("audit_log is append-only for ocr_app (no UPDATE/DELETE privilege)", async (t) => {
    if (!requirePg(t)) return;
    // Each expected failure gets its own transaction (errors abort the txn).
    await inTenant(app, "rls_a", async (c) => {
      await c.query(`INSERT INTO audit_log (tenant_id,id,document_id,action,"timestamp") VALUES ('rls_a','audit_rls_1','doc_a','x',now())`);
    });
    await assert.rejects(
      inTenant(app, "rls_a", async (c) => {
        await c.query(`UPDATE audit_log SET action='y' WHERE id='audit_rls_1'`);
      }),
      (e) => e.code === "42501"
    );
    await assert.rejects(
      inTenant(app, "rls_a", async (c) => {
        await c.query(`DELETE FROM audit_log WHERE id='audit_rls_1'`);
      }),
      (e) => e.code === "42501"
    );
  });

  test("corrections lifecycle-only UPDATE privilege for ocr_app", async (t) => {
    if (!requirePg(t)) return;
    await assert.rejects(
      inTenant(app, "rls_a", async (c) => {
        await c.query(`UPDATE corrections SET corrected_value='"evil"' WHERE id='corr_a'`);
      }),
      (e) => e.code === "42501"
    );
    await inTenant(app, "rls_a", async (c) => {
      const ok = await c.query(`UPDATE corrections SET status='superseded' WHERE id='corr_a'`);
      assert.equal(ok.rowCount, 1);
      await c.query(`UPDATE corrections SET status='active', resolved=FALSE WHERE id='corr_a'`);
    });
  });

  test("tenants table: own row only; list_tenant_ids() returns IDs only", async (t) => {
    if (!requirePg(t)) return;
    await inTenant(app, "rls_a", async (c) => {
      const { rows } = await c.query("SELECT id FROM tenants ORDER BY id");
      assert.deepEqual(rows.map((r) => r.id), ["rls_a"]);
    });
    const ids = await app.query("SELECT list_tenant_ids() AS id");
    const list = ids.rows.map((r) => r.id).sort();
    assert.ok(list.includes("rls_a") && list.includes("rls_b"), `list_tenant_ids -> ${list}`);
  });

  test("pooled connection reuse does not leak tenant context", async (t) => {
    if (!requirePg(t)) return;
    const cfg = loadPostgresConfig({
      POSTGRES_ENABLED: "true", DATABASE_URL: env.appUrl, POSTGRES_POOL_MAX: "1", POSTGRES_POOL_MIN: "1",
    });
    const pool = createPostgresPool(cfg);
    try {
      await pool.withTransaction(async (c) => {
        await c.query("SELECT set_config('app.tenant_id', 'rls_a', true)");
        const { rows } = await c.query("SELECT id FROM documents");
        assert.deepEqual(rows.map((r) => r.id), ["doc_a"]);
      });
      // same physical client, next transaction WITHOUT set_config
      await pool.withTransaction(async (c) => {
        const setting = await c.query("SELECT current_setting('app.tenant_id', true) AS v");
        assert.ok(setting.rows[0].v === null || setting.rows[0].v === "", `context leaked: ${setting.rows[0].v}`);
        const { rows } = await c.query("SELECT count(*)::int AS n FROM documents");
        assert.equal(rows[0].n, 0, "tenant context leaked across pooled transactions");
      });
      // and with the other tenant
      await pool.withTransaction(async (c) => {
        await c.query("SELECT set_config('app.tenant_id', 'rls_b', true)");
        const { rows } = await c.query("SELECT id FROM documents");
        assert.deepEqual(rows.map((r) => r.id), ["doc_b"]);
      });
    } finally {
      await pool.close();
    }
  });

  test("prepared statements respect RLS per transaction", async (t) => {
    if (!requirePg(t)) return;
    const client = new Client({ connectionString: env.appUrl });
    await client.connect();
    try {
      await client.query("PREPARE gate3_docs AS SELECT id FROM documents ORDER BY id");
      await client.query("BEGIN");
      await client.query("SELECT set_config('app.tenant_id', 'rls_a', true)");
      const a = await client.query("EXECUTE gate3_docs");
      assert.deepEqual(a.rows.map((r) => r.id), ["doc_a"]);
      await client.query("COMMIT");
      await client.query("BEGIN");
      await client.query("SELECT set_config('app.tenant_id', 'rls_b', true)");
      const b = await client.query("EXECUTE gate3_docs");
      assert.deepEqual(b.rows.map((r) => r.id), ["doc_b"]);
      await client.query("COMMIT");
      await client.query("DEALLOCATE gate3_docs");
    } finally {
      await client.end();
    }
  });

  test("SQL injection probe is treated as data, not code", async (t) => {
    if (!requirePg(t)) return;
    await inTenant(app, "rls_a", async (c) => {
      const evil = "doc_a' OR '1'='1";
      const { rows } = await c.query("SELECT id FROM documents WHERE id = $1", [evil]);
      assert.equal(rows.length, 0);
      const { rows: rows2 } = await c.query("SELECT id FROM documents WHERE id = $1", ["doc_a"]);
      assert.equal(rows2.length, 1);
    });
  });
});
