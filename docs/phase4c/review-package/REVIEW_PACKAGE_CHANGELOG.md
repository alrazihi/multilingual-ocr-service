# Phase 4C.0C Changelog — Summary of All Changes

## Overview

This changelog summarizes all changes made in Phase 4C.0C — the third revision of the Phase 4C architecture assessment. Implementation remains NOT authorized. Only documentation was modified.

## Scope

- **File modified:** `PHASE4C_ARCHITECTURE.md` (complete rewrite)
- **Files NOT modified:** Any source code, dependencies, migrations, configuration, domain interfaces, tests, database schemas/data, or the frozen Phase 4B.2 commit
- **Frozen commit:** `c3a0c4ccc36b632a2cf6141134e608faee5e5259` (confirmed intact)

## Nine Blocker Resolutions in Revision C

### 1. Legal-hold cross-table CHECK replaced (REMOVED)

**Previous design:** Proposed `CHECK (tenant_id = (SELECT owner_tenant_id FROM legal_holds ...))` — invalid because PostgreSQL CHECK constraints cannot reference other tables, and ordinary roles cannot evaluate subqueries in CHECKs.

**Resolution:** Removed entirely. Legal-hold membership integrity is enforced via:
- Composite foreign key: `legal_hold_documents(tenant_id, legal_hold_id, document_id)` references `legal_holds(tenant_id, id)` and `documents(tenant_id, id)`, guaranteeing same-tenant membership at the database level.
- The `tenant_id` column in `legal_hold_documents` provides defense-in-depth; it is redundant with `legal_holds.owner_tenant_id` but enables queries that join only this table while maintaining tenant scoping.

**Section changed:** §4.1 tables (`legal_holds`, `legal_hold_documents`); §5.3 triggers/permissions

### 2. Composite tenant-aware foreign keys across all relationships

**Previous design:** Some tables had `tenant_id TEXT NOT NULL REFERENCES tenants(id)` but without composite FK matching on `(tenant_id, id)` for parent-child relationships.

**Resolution:** All tenant-scoped tables now use composite FKs where parent tables have `(tenant_id, id)` as a unique target:
- `document_versions(tenant_id, document_id) → documents(tenant_id, id)` — child version can only reference a document of the same tenant
- `review_tasks(tenant_id, document_id) → documents(tenant_id, id)` — task document belongs to same tenant
- `review_assignments(tenant_id, task_id, document_id)` → references `review_tasks(tenant_id, id)` and `documents(tenant_id, id)`
- `review_records(tenant_id, task_id, document_id)` → same pattern
- `corrections(tenant_id, document_id) → documents(tenant_id, id)`
- `audit_log(tenant_id, document_id)` → documents; `(tenant_id, task_id)` → review_tasks
- `legal_hold_documents(tenant_id, legal_hold_id)` → legal_holds; `(tenant_id, document_id)` → documents

**Deletion policies:** `ON DELETE RESTRICT` on parent→child (tenant→documents prevents deleting a tenant with data); `ON DELETE CASCADE` on child→parent (versions→document, assignments→task, records→task, hold_docs→hold/doc). This is justified because child rows lose meaning when their parent is deleted.

**Section changed:** §4.1 table definitions; §4.2 indexes; §9 DDL ordering

### 3. Correction immutability vs. superseded-status lifecycle

**Previous design:** Hand-wavy claim that `original_value` is "never rewritten" without specifying enforcement mechanism.

**Resolution:** Structural enforcement at two levels:
- **Column-level grants:** `ocr_app` role has `UPDATE` only on `status`, `resolved`, `applied_to`, `reason` columns of `corrections`. `original_value`, `corrected_value`, `field_name`, `target_id`, `type`, `created_at`, `corrected_by` have no UPDATE grant — the database rejects any attempt to modify them.
- **Trigger safeguard:** `corrections_immutable` BEFORE UPDATE OR DELETE trigger compares `OLD.*` vs `NEW.*` on all immutable columns; if any differ, raises `SQLSTATE '42501'` and aborts.

**Lifecycle:** `active` → `superseded` → (new row created with incremented `version`). Old row remains read-only in the table (history preserved). `UNIQUE(document_id, target_id, version)` prevents version collision on new rows.

**Section changed:** §4.1 `corrections` table; §5.3 permissions; §5.3 trigger

### 4. Concurrency-safe audit ordering

**Previous design:** Used `MAX(seq)+1` allocation, which is race-prone under concurrent transactions (two transactions could read the same MAX(seq) and insert with duplicate or non-monotonic values).

**Resolution:** Dedicated sequence object `audit_log_seq` with `DEFAULT nextval('audit_log_seq')`:
- Each INSERT into `audit_log` receives `nextval('audit_log_seq')` — monotonic allocation order guaranteed by PostgreSQL's sequence implementation.
- **Honest limitation documented:** A sequence guarantees allocation order but does **not** guarantee transaction commit order. Concurrent transactions may commit in a different order than they allocated seq values.
- **Within-flush ordering:** For a single `saveAll` flush containing N audit entries, the adapter reserves a contiguous block via `SELECT setval('audit_log_seq', COALESCE((SELECT MAX(seq) FROM audit_log), 0) + n)` where n = number of audit entries in this flush, then inserts each entry with explicit `seq` values `start+1` through `start+n`. This guarantees within-flush chronological ordering.
- **Cross-flush ordering:** Follows sequence monotonicity — allocation order, not commit order. This is documented as the correct semantics for append-only history.

**Section changed:** §4.1 `audit_log` table + sequence; §4.3 transaction consistency

### 5. Global singleton restoration, RLS, process topology, cross-process consistency

**Previous design:** Claimed ordinary `ocr_app` connection could execute global `loadAll()` to restore all tenants — incoherent with tenant-scoped RLS (a connection without valid `app.tenant_id` context cannot safely read all tenants' data).

**Resolution:** Two-layer architecture:
- **Layer A — Request-serving (`ocr_app` role):** No `BYPASSRLS`. Each request sets `app.tenant_id` transaction-scoped. `loadAll` is NOT called per-request; only at startup via Layer B. During request serving, application reads/writes only the active tenant.
- **Layer B — Privileged coordination (`ocr_mig` role):** Has `BYPASSRLS` but runs in a separate process with separate credentials (`DATABASE_URL` env segregation). Handles startup restoration (`PHASE4C_STARTUP_MODE=mig`), tenant bootstrap, backup, and migration.
- **Credential isolation:** Node process startup asserts `DATABASE_ROLE !== 'ocr_mig'` in production; ordinary requests cannot use `ocr_mig` credentials.
- **Cross-process consistency:** Per-tenant transactions with `SELECT ... FOR UPDATE` on entity rows inside flush transactions; PostgreSQL MVCC ensures serializable snapshot isolation for cross-process writers.

**Section changed:** §3.1; §3.5 (CRITICAL 2); §5.1 RLS; §8 startup tenant discovery

### 6. Implementable Express durability boundary

**Previous design:** Incorrectly assumed Express `await` properly wraps asynchronous replacements for `res.send()`, `res.json()`, `res.end()` — unsound because Express does not await these methods.

**Resolution:** Post-handler flush checkpoint redesign:
- Middleware registers on mutation routes only (POST, PUT, PATCH, DELETE).
- After handler returns (synchronous mutation of in-memory singletons complete), middleware executes flush checkpoint:
  1. Check `res.writableEnded` → skip flush on client disconnect (no 500 sent)
  2. Check `res.headersSent` → skip flush if headers already sent (escape hatch)
  3. Run `await pm.saveAll()` — async driver but semantic blocking within request thread
  4. On error: set `__durabilityError`, send 500 via `res.status(500).send(...)` if headers not sent
  5. On success: allow original `res.send`/`json`/`end` to proceed (COMMIT already done)
- **Duplicate flush prevention:** `__phase4c_flushed` flag set after first successful flush; subsequent flush attempts are no-ops.
- **Streaming routes:** Explicitly excluded from middleware — they bypass flush (same as frozen SQLite GET/HEAD/OPTIONS bypass).
- **Six test scenarios** defined for validation (res.end bypass, streaming, duplicate flush, headers-sent, client disconnect, commit timeout).

**Section changed:** §3.2 (complete redesign); §3.2 test strategy

### 7. Safe mutation concurrency, idempotency, failed-commit recovery

**Previous design:** Delta-replay model could persist stale/invalid state after failed commit; replayed operations could be invalid because another process changed the database.

**Resolution:** Operation-level consistency protocol:
- **Stable operation IDs:** Each mutation request assigned `operationId` (UUIDv4 + timestamp) included in response; idempotency detected at domain level via entity constraints (not an `operations` table).
- **DB-backed expected-version/state validation before COMMIT:**
  - Documents: `version` column read inside transaction; mismatch → ROLLBACK + 409 Conflict
  - Workflow tasks: `state` + `SELECT ... FOR UPDATE` on task row; state machine checks re-validated under row lock (start requires `pending`, complete requires `in_progress`)
  - Corrections: `UNIQUE(document_id, target_id, version)`; conflict → single retry with incremented version; if still fails → ROLLBACK + 500
  - Assignments: unique constraint `(task_id, assignee, assignment_type)`; conflict → single retry or 409
- **Concurrent workflow approvals:** Two reviewers on same task → `SELECT ... FOR UPDATE` serializes transitions; `approvals` array managed via SQL `array_append`/`array_remove`; task `version` incremented atomically.
- **In-memory state NOT rolled back** on failure (parity with frozen design) — `__durabilityError` gates success path; delta-replay on next flush with validation checks (never silent stale persist).
- **Failed-commit recovery:** `__durabilityError` flag prevents success-payload delegation; next request begins fresh; failed operation not replayed.
- **Process crash:** Same as frozen SQLite — COMMIT before crash = durable; COMMIT not yet done = lost, client retries.
- **No last-write-wins** as workflow correctness policy; **no HTTP 501** as persistence failure response.

**Section changed:** §3.5 (CRITICAL 3); §4.3; §5.6 (schema summary)

### 8. Truthful per-tenant transaction and partial-commit behaviour

**Previous design:** Vague on how separate tenant transactions affect atomicity; claimed partial commits could be silently recovered.

**Resolution:**
- **Per-tenant independent transactions:** `PostgresPersistenceManager.saveAll()` iterates `tenants` Map; for each tenant: check out connection → `set_config('app.tenant_id', tenantId)` → run all four writers in single transaction → COMMIT/ROLLBACK. Returns `{tenants: {success: [...], failed: [...]}}`.
- **Partial commits explicit:** Middleware checks result; if any tenant failed → HTTP 500, suppress payload. No silent recovery.
- **In-memory state always reflects handler mutation** for all domains; delta-replay on next flush persists deltas for tenants that failed.
- **No business operation spans tenants** in normal domain — each mutation affects exactly one tenant (document's tenant_id).
- **Cross-domain atomicity within one tenant preserved:** Four writers (repository → workflow → corrections → audit) run in single PostgreSQL transaction per tenant — direct SQLite `saveAll` analog.
- **Global startup save risk:** `loadAll` at startup rehydrates all singletons; crash during load leaves partially populated singletons — identical to frozen SQLite risk; `PERSISTENCE_REQUIRED=true` throws if database missing/corrupt.

**Section changed:** §6 (new section: Atomicity and partial global saves); §3.5; §8.3

### 9. DDL ordering, versioning, trigger, permission, deletion-policy defects

**Previous design:** Hand-wavy DDL with unclear ordering, invalid CHECK subqueries, incomplete trigger specs.

**Resolution:** Executable DDL in FK-topological order:
1. Enums: `tenant_status`, `document_status`, `ocr_status`, `review_task_state`, `review_assignment_type`, `correction_status`, `audit_action`
2. Tables in FK order: `tenants` → `documents` → `document_versions` → `folders` → `retention_policies` → `legal_holds` → `legal_hold_documents` → `review_tasks` → `review_assignments` → `review_records` → `corrections` → `audit_log` + `audit_log_seq`
3. Triggers: `document_versions_immutable` (BEFORE UPDATE/DELETE, raise if `is_immutable`), `corrections_immutable` (BEFORE UPDATE/DELETE, raise if any immutable column differs)
4. Indexes: per §4.2
5. Grants: `ocr_app` gets SELECT/INSERT on tenant-scoped tables; `ocr_mig` gets full access; `audit_log` append-only (REVOKE UPDATE/DELETE from `ocr_app`)

**Schema versioning:** `schema_migrations(version, applied_at, checksum)` ledger with down-scripts; migrations refuse to run if checksums drift.

**Section changed:** §4.1 tables; §5.3 triggers/permissions; §6 migration tooling; §9 DDL ordering

---

## Files Not Changed

- No source code modified
- No `package.json`, `pnpm-lock.yaml`, or dependency files modified
- No migration SQL files created or modified
- No database schemas or data modified
- No test files modified
- Frozen Phase 4B.2 commit `c3a0c4c` confirmed intact (HEAD)

---

## Approval Required

Independent review of `PHASE4C_ARCHITECTURE.md` must be completed before any Phase 4C.1 implementation work may begin.
