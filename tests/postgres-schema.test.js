/**
 * Phase 4C.1 Gate 2 — schema + migration integrity tests (raw SQL as migrator).
 */
const { describe, test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { Client } = require("pg");
const { provision } = require("./helpers/postgres-test-env");
const { runMigrations, getMigrationStatus } = require("../src/modules/persistence/postgres/migrate");

let env;
let mig;

before(async () => {
  env = await provision();
  if (!env.available) return;
  mig = new Client({ connectionString: env.migratorUrl });
  await mig.connect();
  const { appliedNow } = await runMigrations(mig);
  assert.equal(appliedNow.length, 5, `expected 5 migrations, got ${appliedNow.join(",")}`);
});

after(async () => {
  if (mig) { try { await mig.end(); } catch (e) { /* ignore */ } }
  if (env && env.available) await env.cleanup();
});

function requirePg(t) {
  if (!env || !env.available) { t.skip(`PostgreSQL unavailable: ${env ? env.reason : "not provisioned"}`); return false; }
  return true;
}

async function seedTenants(client) {
  await client.query(
    `INSERT INTO tenants (id, name, created_at, updated_at) VALUES
     ('tenant_a', 'A', now(), now()), ('tenant_b', 'B', now(), now())
     ON CONFLICT (id) DO NOTHING`
  );
}

async function seedDoc(client, tenantId, docId, extra = {}) {
  await client.query(
    `INSERT INTO documents (tenant_id, id, title, status, ocr_status, extracted_text, version, created_at, updated_at)
     VALUES ($1, $2, 't', 'active', 'indexed', $3, 1, now(), now())
     ON CONFLICT (tenant_id, id) DO NOTHING`,
    [tenantId, docId, extra.extractedText !== undefined ? extra.extractedText : "raw ocr"]
  );
}

describe("Gate 2: migrations", () => {
  test("re-run is a safe no-op (ledger already complete)", async (t) => {
    if (!requirePg(t)) return;
    const { appliedNow, status } = await runMigrations(mig);
    assert.equal(appliedNow.length, 0);
    assert.equal(status.applied.length, 5);
    assert.equal(status.drifted.length, 0);
    assert.equal(status.unknownApplied.length, 0);
  });

  test("checksum drift in ledger is detected and refused", async (t) => {
    if (!requirePg(t)) return;
    await mig.query("UPDATE schema_migrations SET checksum = 'deadbeef' WHERE version = '0001_tenants_and_globals'");
    try {
      const status = await getMigrationStatus(mig);
      assert.equal(status.drifted.length, 1);
      await assert.rejects(runMigrations(mig), /Checksum drift/);
    } finally {
      const { checksumOf, discoverMigrations } = require("../src/modules/persistence/postgres/migrate");
      const m = discoverMigrations().find((x) => x.version === "0001_tenants_and_globals");
      await mig.query("UPDATE schema_migrations SET checksum = $1 WHERE version = $2", [m.checksum, "0001_tenants_and_globals"]);
    }
  });

  test("unknown applied version in ledger is refused", async (t) => {
    if (!requirePg(t)) return;
    await mig.query("INSERT INTO schema_migrations (version, checksum) VALUES ('9999_bogus', 'x')");
    try {
      await assert.rejects(runMigrations(mig), /unknown applied/);
    } finally {
      await mig.query("DELETE FROM schema_migrations WHERE version = '9999_bogus'");
    }
  });

  test("composite unique (tenant_id,id) targets exist on parents", async (t) => {
    if (!requirePg(t)) return;
    const { rows } = await mig.query(
      `SELECT conname FROM pg_constraint
       WHERE conrelid IN ('documents'::regclass, 'review_tasks'::regclass, 'corrections'::regclass, 'legal_holds'::regclass)
         AND contype IN ('p','u')`
    );
    assert.ok(rows.length >= 4, "parent tables must expose tenant-aware keys");
  });
});

describe("Gate 2: tenant-aware integrity (raw SQL)", () => {
  test("cross-tenant version FK is rejected", async (t) => {
    if (!requirePg(t)) return;
    await seedTenants(mig);
    await seedDoc(mig, "tenant_a", "doc_a1");
    await seedDoc(mig, "tenant_b", "doc_b1");
    await assert.rejects(
      mig.query(`INSERT INTO document_versions (tenant_id, document_id, version, ocr_text) VALUES ('tenant_b', 'doc_a1', 1, 'x')`),
      (e) => e.code === "23503"
    );
  });

  test("missing tenant is rejected", async (t) => {
    if (!requirePg(t)) return;
    await assert.rejects(
      mig.query(`INSERT INTO documents (tenant_id, id, created_at, updated_at) VALUES ('no_such_tenant', 'doc_x', now(), now())`),
      (e) => e.code === "23503"
    );
  });

  test("invalid version numbers rejected; version 0 unrepresentable", async (t) => {
    if (!requirePg(t)) return;
    await assert.rejects(
      mig.query(`INSERT INTO document_versions (tenant_id, document_id, version) VALUES ('tenant_a', 'doc_a1', 0)`),
      (e) => e.code === "23514"
    );
    await assert.rejects(
      mig.query(`INSERT INTO corrections (tenant_id, id, document_id, version) VALUES ('tenant_a', 'c_bad', 'doc_a1', 0)`),
      (e) => e.code === "23514"
    );
  });

  test("duplicate version rejected", async (t) => {
    if (!requirePg(t)) return;
    await mig.query(`INSERT INTO document_versions (tenant_id, document_id, version, ocr_text) VALUES ('tenant_a', 'doc_a1', 1, 'v1') ON CONFLICT DO NOTHING`);
    await assert.rejects(
      mig.query(`INSERT INTO document_versions (tenant_id, document_id, version, ocr_text) VALUES ('tenant_a', 'doc_a1', 1, 'v1dup')`),
      (e) => e.code === "23505"
    );
  });

  test("empty OCR text is representable (documents + versions)", async (t) => {
    if (!requirePg(t)) return;
    await seedDoc(mig, "tenant_a", "doc_empty", { extractedText: "" });
    await mig.query(`INSERT INTO document_versions (tenant_id, document_id, version, ocr_text) VALUES ('tenant_a', 'doc_empty', 1, '')`);
    const { rows } = await mig.query(`SELECT extracted_text FROM documents WHERE tenant_id='tenant_a' AND id='doc_empty'`);
    assert.equal(rows[0].extracted_text, "");
  });

  test("folder parent ownership is tenant-bound", async (t) => {
    if (!requirePg(t)) return;
    await mig.query(`INSERT INTO folders (tenant_id, id, name) VALUES ('tenant_a', 'folder_a', 'FA') ON CONFLICT DO NOTHING`);
    await assert.rejects(
      mig.query(`INSERT INTO folders (tenant_id, id, parent_id, name) VALUES ('tenant_b', 'folder_b_child', 'folder_a', 'FB')`),
      (e) => e.code === "23503"
    );
  });

  test("review-task / document integrity is tenant-bound", async (t) => {
    if (!requirePg(t)) return;
    await assert.rejects(
      mig.query(`INSERT INTO review_tasks (tenant_id, id, document_id, state) VALUES ('tenant_b', 'task_x', 'doc_a1', 'pending')`),
      (e) => e.code === "23503"
    );
    await mig.query(`INSERT INTO review_tasks (tenant_id, id, document_id, state) VALUES ('tenant_a', 'task_a1', 'doc_a1', 'pending') ON CONFLICT DO NOTHING`);
  });

  test("workflow assignment FKs are tenant-bound and RESTRICT on task delete", async (t) => {
    if (!requirePg(t)) return;
    await assert.rejects(
      mig.query(`INSERT INTO review_assignments (tenant_id, task_id, assignee) VALUES ('tenant_b', 'task_a1', 'u1')`),
      (e) => e.code === "23503"
    );
    await mig.query(`INSERT INTO review_assignments (tenant_id, task_id, assignee, assignment_type) VALUES ('tenant_a', 'task_a1', 'u1', 'assign')`);
    await assert.rejects(
      mig.query(`DELETE FROM review_tasks WHERE tenant_id='tenant_a' AND id='task_a1'`),
      (e) => e.code === "23503"
    );
  });

  test("invalid enum values rejected (status/state/action/type)", async (t) => {
    if (!requirePg(t)) return;
    await assert.rejects(
      mig.query(`INSERT INTO documents (tenant_id, id, status, created_at, updated_at) VALUES ('tenant_a', 'doc_badstatus', 'bogus', now(), now())`),
      (e) => e.code === "23514"
    );
    await assert.rejects(
      mig.query(`INSERT INTO review_tasks (tenant_id, id, document_id, state) VALUES ('tenant_a', 'task_badstate', 'doc_a1', 'bogus')`),
      (e) => e.code === "23514"
    );
    await assert.rejects(
      mig.query(`INSERT INTO corrections (tenant_id, id, document_id, status, version) VALUES ('tenant_a', 'c_badstatus', 'doc_a1', 'bogus', 1)`),
      (e) => e.code === "23514"
    );
    await assert.rejects(
      mig.query(`INSERT INTO review_assignments (tenant_id, task_id, assignment_type) VALUES ('tenant_a', 'task_a1', 'bogus')`),
      (e) => e.code === "23514"
    );
    await assert.rejects(
      mig.query(`INSERT INTO retention_policies (tenant_id, id, action) VALUES ('tenant_a', 'pol_bad', 'bogus')`),
      (e) => e.code === "23514"
    );
  });

  test("correction immutability: content UPDATE and DELETE rejected, lifecycle UPDATE allowed", async (t) => {
    if (!requirePg(t)) return;
    await mig.query(
      `INSERT INTO corrections (tenant_id, id, document_id, target_id, original_value, corrected_value, version, status)
       VALUES ('tenant_a', 'corr_1', 'doc_a1', 'field1', '"orig"', '"fixed"', 1, 'active')
       ON CONFLICT (tenant_id, id) DO NOTHING`
    );
    await assert.rejects(
      mig.query(`UPDATE corrections SET original_value = '"tampered"' WHERE tenant_id='tenant_a' AND id='corr_1'`),
      (e) => e.code === "42501"
    );
    await assert.rejects(
      mig.query(`UPDATE corrections SET corrected_value = '"tampered"' WHERE tenant_id='tenant_a' AND id='corr_1'`),
      (e) => e.code === "42501"
    );
    await assert.rejects(
      mig.query(`DELETE FROM corrections WHERE tenant_id='tenant_a' AND id='corr_1'`),
      (e) => e.code === "42501"
    );
    // lifecycle transition (domain supersede) must succeed
    await mig.query(`UPDATE corrections SET status='superseded', resolved=TRUE WHERE tenant_id='tenant_a' AND id='corr_1'`);
    const { rows } = await mig.query(`SELECT status, original_value FROM corrections WHERE tenant_id='tenant_a' AND id='corr_1'`);
    assert.equal(rows[0].status, "superseded");
    assert.equal(rows[0].original_value, "orig");
  });

  test("correction duplicate (document,target,version) rejected incl. NULL target", async (t) => {
    if (!requirePg(t)) return;
    await assert.rejects(
      mig.query(`INSERT INTO corrections (tenant_id, id, document_id, target_id, version) VALUES ('tenant_a', 'corr_dup', 'doc_a1', 'field1', 1)`),
      (e) => e.code === "23505"
    );
    await mig.query(`INSERT INTO corrections (tenant_id, id, document_id, target_id, version) VALUES ('tenant_a', 'corr_null1', 'doc_a1', NULL, 1) ON CONFLICT (tenant_id, id) DO NOTHING`);
    await assert.rejects(
      mig.query(`INSERT INTO corrections (tenant_id, id, document_id, target_id, version) VALUES ('tenant_a', 'corr_null2', 'doc_a1', NULL, 1)`),
      (e) => e.code === "23505"
    );
  });

  test("immutable document version UPDATE/DELETE rejected", async (t) => {
    if (!requirePg(t)) return;
    await assert.rejects(
      mig.query(`UPDATE document_versions SET ocr_text='tampered' WHERE tenant_id='tenant_a' AND document_id='doc_a1' AND version=1`),
      (e) => e.code === "42501"
    );
    await assert.rejects(
      mig.query(`DELETE FROM document_versions WHERE tenant_id='tenant_a' AND document_id='doc_a1' AND version=1`),
      (e) => e.code === "42501"
    );
  });

  test("legal hold: cross-tenant membership rejected; held doc cannot be deleted", async (t) => {
    if (!requirePg(t)) return;
    await mig.query(`INSERT INTO legal_holds (tenant_id, id, name) VALUES ('tenant_a', 'hold_1', 'H1') ON CONFLICT DO NOTHING`);
    await assert.rejects(
      mig.query(`INSERT INTO legal_hold_documents (tenant_id, legal_hold_id, document_id) VALUES ('tenant_a', 'hold_1', 'doc_b1')`),
      (e) => e.code === "23503"
    );
    await mig.query(`INSERT INTO legal_hold_documents (tenant_id, legal_hold_id, document_id) VALUES ('tenant_a', 'hold_1', 'doc_a1') ON CONFLICT DO NOTHING`);
    await assert.rejects(
      mig.query(`DELETE FROM documents WHERE tenant_id='tenant_a' AND id='doc_a1'`),
      (e) => e.code === "23503"
    );
    await assert.rejects(
      mig.query(`DELETE FROM tenants WHERE id='tenant_a'`),
      (e) => e.code === "23503"
    );
  });

  test("audit: sequence monotonic, FK-bound, document delete RESTRICTed by audit evidence", async (t) => {
    if (!requirePg(t)) return;
    await seedDoc(mig, "tenant_a", "doc_audit");
    const { rows } = await mig.query(
      `INSERT INTO audit_log (tenant_id, id, document_id, action, "timestamp", details)
       VALUES ('tenant_a', 'audit_1', 'doc_audit', 'test.action', now(), '{}')
       ON CONFLICT DO NOTHING RETURNING seq`
    );
    await mig.query(
      `INSERT INTO audit_log (tenant_id, id, document_id, action, "timestamp", details)
       VALUES ('tenant_a', 'audit_2', 'doc_audit', 'test.action2', now(), '{}')
       ON CONFLICT DO NOTHING`
    );
    const seqs = await mig.query(`SELECT seq FROM audit_log WHERE tenant_id='tenant_a' AND id IN ('audit_1','audit_2') ORDER BY seq`);
    assert.ok(seqs.rows.length >= 1);
    if (seqs.rows.length === 2) assert.ok(seqs.rows[1].seq > seqs.rows[0].seq, "seq must increase");
    await assert.rejects(
      mig.query(`INSERT INTO audit_log (tenant_id, id, document_id, "timestamp") VALUES ('tenant_a', 'audit_bad', 'doc_b1', now())`),
      (e) => e.code === "23503"
    );
    await assert.rejects(
      mig.query(`DELETE FROM documents WHERE tenant_id='tenant_a' AND id='doc_audit'`),
      (e) => e.code === "23503"
    );
    // no raw api key columns anywhere in tenant schema
    const cols = await mig.query(
      `SELECT column_name FROM information_schema.columns WHERE table_schema='public' AND column_name ILIKE '%api%key%'`
    );
    assert.equal(cols.rows.length, 0, "no raw API key storage columns");
  });

  test("operations table: PK tenant-scoped idempotency record", async (t) => {
    if (!requirePg(t)) return;
    await mig.query(
      `INSERT INTO operations (tenant_id, operation_key, actor_id, request_fingerprint, response_status, response_body)
       VALUES ('tenant_a', 'op-key-1', 'user1', 'fp1', 201, '{}') ON CONFLICT DO NOTHING`
    );
    await assert.rejects(
      mig.query(
        `INSERT INTO operations (tenant_id, operation_key, actor_id, request_fingerprint, response_status)
         VALUES ('tenant_a', 'op-key-1', 'user1', 'fpX', 201)`
      ),
      (e) => e.code === "23505"
    );
    // same key under another tenant is a distinct record
    await mig.query(
      `INSERT INTO operations (tenant_id, operation_key, actor_id, request_fingerprint, response_status)
       VALUES ('tenant_b', 'op-key-1', 'user2', 'fp2', 201)`
    );
  });
});
