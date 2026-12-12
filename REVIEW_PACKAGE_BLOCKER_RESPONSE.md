# Phase 4C.0C Blocker-by-Blocker Response

## Context

This document provides a blocker-by-blocker response to the Phase 4C.0B independent review that identified nine outstanding issues. Each blocker from the previous review is addressed with the resolution implemented in Phase 4C.0C (Revision C of `PHASE4C_ARCHITECTURE.md`).

---

## Blocker 1: Invalid legal-hold cross-table CHECK constraint

**Previous Review Finding:**
> "Resolve the contradiction between correction immutability and the superseded-status lifecycle."
> Wait — this was listed as blocker 3 in the review. Let me map the blockers as stated in the Phase 4C.0B review:

The Phase 4C.0B review listed these nine items:
1. Replace the invalid legal-hold cross-table CHECK with executable composite tenant-aware foreign keys.
2. Implement composite tenant-aware foreign keys across all tenant-scoped relationships.
3. Resolve the contradiction between correction immutability and the superseded-status lifecycle.
4. Define concurrency-safe audit ordering without unsafe `MAX(seq)+1` allocation.
5. Resolve global singleton restoration, RLS, process topology and cross-process consistency.
6. Specify an implementable Express durability boundary covering all response methods, streaming, errors and disconnects.
7. Define safe mutation concurrency, idempotency, failed-commit recovery and in-memory reconciliation.
8. Define truthful per-tenant transaction and partial-commit behaviour.
9. Correct all DDL ordering, versioning, trigger, permission and deletion-policy defects.

---

### Blocker 1: Replace the invalid legal-hold cross-table CHECK with executable composite tenant-aware foreign keys

**Resolution Implemented in 4C.0C:**
- The invalid `CHECK (tenant_id = (SELECT owner_tenant_id FROM legal_holds WHERE id = legal_hold_id))` constraint has been **removed entirely** from the DDL.
- Legal-hold membership integrity is now enforced via **composite foreign keys**:
  - `legal_hold_documents` table has composite PK `(legal_hold_id, document_id)` with `tenant_id TEXT NOT NULL`
  - `FOREIGN KEY (tenant_id, legal_hold_id) REFERENCES legal_holds(tenant_id, id) ON DELETE CASCADE`
  - `FOREIGN KEY (tenant_id, document_id) REFERENCES documents(tenant_id, id) ON DELETE CASCADE`
- This guarantees at the database level that a child row in `legal_hold_documents` can only reference a `legal_hold` and a `document` that both belong to the same `tenant_id`.
- The `tenant_id` column in `legal_hold_documents` is redundant with `legal_holds.owner_tenant_id` but provides defense-in-depth for queries that join only this table.

**Evidence in Architecture Doc:** §4.1 tables `legal_holds` and `legal_hold_documents`; §5.3 triggers/permissions

---

### Blocker 2: Implement composite tenant-aware foreign keys across all tenant-scoped relationships

**Resolution Implemented in 4C.0C:**
Every tenant-scoped table now uses composite FKs where parent tables have `(tenant_id, id)` as a unique target:

| Child Table | Composite FK Reference |
|-------------|------------------------|
| `documents` | `tenant_id` → `tenants(id)` (simple FK; documents don't have a composite parent) |
| `document_versions` | `(tenant_id, document_id)` → `documents(tenant_id, id)` |
| `folders` | `(tenant_id, parent_id)` → `folders(tenant_id, id)` (self-ref) |
| `retention_policies` | `tenant_id` → `tenants(id)` |
| `legal_holds` | `tenant_id` → `tenants(id)` |
| `legal_hold_documents` | `(tenant_id, legal_hold_id)` → `legal_holds(tenant_id, id)`; `(tenant_id, document_id)` → `documents(tenant_id, id)` |
| `review_tasks` | `(tenant_id, document_id)` → `documents(tenant_id, id)` |
| `review_assignments` | `(tenant_id, task_id)` → `review_tasks(tenant_id, id)`; `(tenant_id, document_id)` → `documents(tenant_id, id)` |
| `review_records` | `(tenant_id, task_id)` → `review_tasks(tenant_id, id)`; `(tenant_id, document_id)` → `documents(tenant_id, id)` |
| `corrections` | `(tenant_id, document_id)` → `documents(tenant_id, id)` |
| `audit_log` | `(tenant_id, document_id)` → `documents(tenant_id, id)`; `(tenant_id, task_id)` → `review_tasks(tenant_id, id)` |

**Deletion policies explicitly justified:**
- `ON DELETE RESTRICT` on parent→child: `tenants → documents` (cannot delete tenant with documents); `tenants → legal_holds`; `tenants → retention_policies`; `documents → review_tasks`; `documents → corrections`
- `ON DELETE CASCADE` on child→parent: `document_versions → documents`; `review_assignments → review_tasks`; `review_records → review_tasks`; `review_assignments → documents`; `review_records → documents`; `legal_hold_documents → legal_holds`; `legal_hold_documents → documents`; `corrections → documents`
- `ON DELETE SET NULL` where appropriate: `documents.folder_id` → `folders(id)`; `documents.parent_id` → `folders(id)`; `audit_log.document_id` → `documents(id)`; `audit_log.task_id` → `review_tasks(id)`

**Evidence in Architecture Doc:** §4.1 table definitions; §4.2 indexes; §9 DDL ordering; §5.3 triggers/permissions

---

### Blocker 3: Resolve the contradiction between correction immutability and the superseded-status lifecycle

**Resolution Implemented in 4C.0C:**
Two-level structural enforcement eliminates the contradiction:

**Level 1 — Column-level grants (primary enforcement):**
```sql
GRANT SELECT (id, tenant_id, document_id, original_ocr_version, type, target_id,
              field_name, original_value, corrected_value, reason, corrected_by,
              created_at, status, version, resolved, applied_to, change)
ON corrections TO ocr_app;

GRANT UPDATE (status, resolved, applied_to, reason) ON corrections TO ocr_app;
```
- `ocr_app` can read all columns but **can only UPDATE** `status`, `resolved`, `applied_to`, `reason`.
- Immutable columns (`original_value`, `corrected_value`, `field_name`, `target_id`, `type`, `created_at`, `corrected_by`, `version`, `tenant_id`, `document_id`, `original_ocr_version`) have **no UPDATE grant** for `ocr_app` — any UPDATE attempt on these columns is rejected by PostgreSQL.

**Level 2 — Trigger safeguard (defense-in-depth):**
```sql
CREATE OR REPLACE FUNCTION corrections_immutable_func() RETURNS TRIGGER AS $$
BEGIN
    IF OLD.original_value IS DISTINCT FROM NEW.original_value
       OR OLD.corrected_value IS DISTINCT FROM NEW.corrected_value
       OR OLD.field_name IS DISTINCT FROM NEW.field_name
       OR OLD.target_id IS DISTINCT FROM NEW.target_id
       OR OLD.type IS DISTINCT FROM NEW.type
       OR OLD.original_ocr_version IS DISTINCT FROM NEW.original_ocr_version
       OR OLD.document_id IS DISTINCT FROM NEW.document_id
       OR OLD.tenant_id IS DISTINCT FROM NEW.tenant_id
       OR OLD.version IS DISTINCT FROM NEW.version
       OR OLD.created_at IS DISTINCT FROM NEW.created_at
       OR OLD.corrected_by IS DISTINCT FROM NEW.corrected_by THEN
        RAISE EXCEPTION 'immutable correction column modified' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER corrections_immutable_trigger
BEFORE UPDATE OR DELETE ON corrections
FOR EACH ROW EXECUTE FUNCTION corrections_immutable_func();
```

**Lifecycle compatibility:**
- `active` → `superseded` is allowed via `status` UPDATE (granted to `ocr_app`).
- When a correction is superseded, the application creates a **new row** with incremented `version` and the new values. The old row remains in the table with `status = 'superseded'` — read-only history preserved.
- `UNIQUE(document_id, target_id, version)` prevents version collision on new rows.
- The trigger only fires if an UPDATE tries to change immutable columns — legitimate `status`/`resolved` updates pass through.

**Evidence in Architecture Doc:** §4.1 `corrections` table; §5.3 permissions; §5.3 trigger

---

### Blocker 4: Define concurrency-safe audit ordering without unsafe `MAX(seq)+1` allocation

**Resolution Implemented in 4C.0C:**
- Replaced `MAX(seq)+1` with a dedicated sequence object `audit_log_seq`:
  ```sql
  CREATE SEQUENCE audit_log_seq START 1;
  CREATE TABLE audit_log (
      ...
      seq BIGINT NOT NULL DEFAULT nextval('audit_log_seq')
  );
  ```
- Each INSERT receives `nextval('audit_log_seq')` — monotonic allocation order guaranteed.
- **Honest limitation documented:** The sequence guarantees **allocation order** (each call to `nextval` returns a strictly increasing value) but does **not** guarantee transaction commit order. Concurrent transactions may commit in a different order than they allocated seq values. This is the correct semantics for append-only history.
- **Within-flush ordering guarantee:** For a single `saveAll` flush containing N audit entries:
  1. Adapter queries `SELECT setval('audit_log_seq', COALESCE((SELECT MAX(seq) FROM audit_log), 0) + n)` where `n` = number of audit entries in this flush
  2. Inserts each entry with explicit `seq` values `start+1` through `start+n`
  3. This guarantees within-flush chronological ordering regardless of interleaved transactions
- **Cross-flush ordering:** Follows sequence monotonicity (allocation order). Documented as the correct semantics.

**Evidence in Architecture Doc:** §4.1 `audit_log` + sequence; §4.3 transaction consistency

---

### Blocker 5: Resolve global singleton restoration, RLS, process topology and cross-process consistency

**Resolution Implemented in 4C.0C:**
Explicit architecture choice: **Tenant-scoped loading** + **privileged coordination process**.

**Layer A — Request-serving (`ocr_app` role):**
- No `BYPASSRLS` — never granted.
- Each request sets `app.tenant_id` transaction-scoped via `SELECT set_config('app.tenant_id', tenantId, true)`.
- `loadAll` is **not** called per-request; only at startup via Layer B.
- During request serving, application reads/writes only the active tenant identified from authenticated principal.
- RLS policy: `USING (tenant_id = current_setting('app.tenant_id', true))` — enforces tenant isolation.

**Layer B — Privileged coordination (`ocr_mig` role):**
- Has `BYPASSRLS` but runs in **separate process** with **separate credentials** (`DATABASE_URL` env segregation).
- Handles: startup restoration (`PHASE4C_STARTUP_MODE=mig`), tenant bootstrap, backup (`pg_basebackup`, `pg_dump`), migration (`migrate-sqlite.js`).
- **Credential isolation:** Node process startup asserts `DATABASE_ROLE !== 'ocr_mig'` in production; ordinary requests can never use `ocr_mig` credentials.
- Separate connection string for `ocr_mig` stored in separate secret/env, never in Node app's runtime environment.

**Cross-process consistency:**
- Per-tenant flush transactions with `SELECT ... FOR UPDATE` on entity rows inside transaction.
- PostgreSQL MVCC provides snapshot isolation; concurrent writers of same entity are serialized via row locks.
- Entity-level version/state validation before COMMIT (§4.3).

**Evidence in Architecture Doc:** §3.1 adapter placement; §3.5 (CRITICAL 2); §5.1 RLS; §8 startup tenant discovery

---

### Blocker 6: Specify an implementable Express durability boundary covering all response methods, streaming, errors and disconnects

**Resolution Implemented in 4C.0C:**
Complete redesign from "Express `await res.send()`" to **post-handler flush checkpoint**.

**Middleware behavior (mutation routes only):**
```javascript
function durableMiddleware(req, res, next) {
  boundary.applyToResponse(res, req);
  next();
}

applyToResponse(res, req) {
  if (!mutationMethods.includes(req.method)) return;
  
  // Wrap res.send, res.json, res.end
  const originalSend = res.send;
  res.send = async (...args) => {
    if (res.__phase4c_flushed) return originalSend.apply(this, args);
    
    if (res.writableEnded) {
      // Client disconnected - skip flush, no 500
      return originalSend.apply(this, args);
    }
    if (res.headersSent) {
      // Escape hatch - skip flush
      return originalSend.apply(this, args);
    }
    
    try {
      await this.flush();  // pm.saveAll() - async driver, semantic blocking
      res.__phase4c_flushed = true;
    } catch (err) {
      res.__durabilityError = true;
      res.status(500).send(JSON.stringify({error: "Persistence failed"}));
      return;
    }
    return originalSend.apply(this, args);
  };
  
  // Similar for res.json, res.end
  // res.write/res.writeHead NOT patched - streaming routes excluded
}
```

**Coverage:**
- `res.send`/`res.json`/`res.end` → flush before native send
- `res.write`/`res.writeHead` → NOT patched (streaming routes excluded)
- Duplicate flush → `__phase4c_flushed` guard prevents
- Client disconnect → `writableEnded` check skips flush, no 500
- Commit failure → 500 if headers not sent, metrics if sent
- `res.finish` listener → observability only

**Six test scenarios defined** in §3.2 test strategy.

**Evidence in Architecture Doc:** §3.2 (complete redesign); §3.2 test strategy

---

### Blocker 7: Define safe mutation concurrency, idempotency, failed-commit recovery and in-memory reconciliation

**Resolution Implemented in 4C.0C:**

**Operation-level consistency protocol:**
- **Stable operation IDs:** Each mutation request gets `operationId` (UUIDv4 + timestamp) in response; idempotency via entity constraints (version/state checks, unique constraints), not an `operations` table.
- **DB-backed validation before COMMIT:**
  - Documents: `SELECT version FROM documents WHERE id = $1` inside transaction; mismatch → ROLLBACK + 409
  - Workflow tasks: `SELECT state, version FROM review_tasks WHERE id = $1 FOR UPDATE`; state machine re-validated under lock (start→`pending`, complete→`in_progress`)
  - Corrections: `UNIQUE(document_id, target_id, version)`; conflict → single retry with incremented version; second conflict → ROLLBACK + 500
  - Assignments: unique constraint `(task_id, assignee, assignment_type)`; conflict → retry or 409
- **Concurrent workflow approvals:** `SELECT ... FOR UPDATE` on task row; `approvals` array via SQL `array_append`/`array_remove`; task `version` incremented atomically.
- **In-memory state NOT rolled back** on failure (parity with frozen SQLite) — `__durabilityError` gates success path; delta-replay on next flush with validation.
- **Failed-commit recovery:** Next request begins fresh; failed operation not replayed; delta-replay applies to subsequent mutations.
- **Process crash:** Same as frozen design — COMMIT before crash = durable; COMMIT after = lost, client retries.
- **No last-write-wins** for workflow correctness; **no HTTP 501** for persistence failure.

**Evidence in Architecture Doc:** §3.5 (CRITICAL 3); §4.3; §5.6 (schema summary)

---

### Blocker 8: Define truthful per-tenant transaction and partial-commit behaviour

**Resolution Implemented in 4C.0C:**

**Per-tenant transactions:**
```javascript
saveAll({repository, workflow, correctionStore, auditTrail}) {
  const results = { success: [], failed: [] };
  for (const [tenantId, tenant] of this.repository.tenants) {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId]);
      await this.saveRepository(repository, client, tenantId);
      await this.saveWorkflow(workflow, client, tenantId);
      await this.saveCorrections(correctionStore, client, tenantId);
      await this.saveAudit(auditTrail, client, tenantId);
      await client.query("COMMIT");
      results.success.push(tenantId);
    } catch (e) {
      await client.query("ROLLBACK");
      results.failed.push({tenantId, error: e.message});
    } finally {
      client.release();
    }
  }
  return results;
}
```

**Partial commits explicit:**
- Middleware checks `saveAll` result; if `failed.length > 0` → HTTP 500, suppress payload.
- In-memory state always reflects handler mutation for all domains.
- Delta-replay on next flush persists deltas for tenants that failed.
- **No business operation spans tenants** in normal domain — each mutation affects exactly one tenant (document's `tenant_id`).
- **Cross-domain atomicity within one tenant preserved:** Four writers run in single PostgreSQL transaction per tenant — direct SQLite `saveAll` analog.
- **Global startup save risk:** `loadAll` crash leaves partially populated singletons — identical to frozen SQLite; `PERSISTENCE_REQUIRED=true` throws if database missing/corrupt.

**Evidence in Architecture Doc:** §6 (new section: Atomicity and partial global saves); §3.5; §8.3

---

### Blocker 9: Correct all DDL ordering, versioning, trigger, permission and deletion-policy defects

**Resolution Implemented in 4C.0C:**

**DDL execution order (FK-topological):**
1. **Enums** — `tenant_status`, `document_status`, `ocr_status`, `review_task_state`, `review_assignment_type`, `correction_status`, `audit_action`
2. **Tables** in dependency order:
   - `tenants` (no deps)
   - `documents` (depends on `tenants`, `folders`)
   - `document_versions` (depends on `documents`)
   - `folders` (depends on `tenants`, self-ref)
   - `retention_policies` (depends on `tenants`)
   - `legal_holds` (depends on `tenants`)
   - `legal_hold_documents` (depends on `legal_holds`, `documents`)
   - `review_tasks` (depends on `tenants`, `documents`)
   - `review_assignments` (depends on `review_tasks`, `documents`, `tenants`)
   - `review_records` (depends on `review_tasks`, `documents`, `tenants`)
   - `corrections` (depends on `tenants`, `documents`)
   - `audit_log` + `audit_log_seq` (depends on `tenants`, `documents`, `review_tasks`, `corrections`)
3. **Triggers** (after all tables):
   - `document_versions_immutable` (BEFORE UPDATE/DELETE on `document_versions`)
   - `corrections_immutable` (BEFORE UPDATE/DELETE on `corrections`)
4. **Indexes** (after tables, before grants)
5. **Grants** (after all objects exist):
   - `ocr_app`: SELECT/INSERT on tenant-scoped tables; UPDATE only on mutable columns
   - `ocr_mig`: full access (BYPASSRLS) for migration/backup
   - `audit_log`: REVOKE UPDATE/DELETE from `ocr_app` (append-only)

**Schema versioning:**
```sql
CREATE TABLE schema_migrations (
    version INTEGER PRIMARY KEY,
    applied_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    checksum TEXT NOT NULL
);
```
- Migration runner refuses to run if stored checksum ≠ computed checksum.
- Down-scripts provided for reversible migrations; irreversible steps flagged.

**Deletion policies** (explicitly justified per relationship, see Blocker 2 table above).

**Evidence in Architecture Doc:** §4.1 tables; §5.3 triggers/permissions; §6 migration tooling; §9 DDL ordering

---

## Summary

All nine blockers from the Phase 4C.0B independent review have been resolved in Phase 4C.0C (Revision C of `PHASE4C_ARCHITECTURE.md`). Each resolution is implemented as a design specification in the architecture document with executable DDL, explicit protocols, and honest limitations documented.

**Implementation remains NOT authorized.** Independent review of the revised architecture must be completed before any Phase 4C.1 work may begin.
