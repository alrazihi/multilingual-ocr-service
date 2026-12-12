# Phase 4C — Enterprise Database Architecture Assessment (REVISED C)

## Status

**Final architecture revision following independent review — implementation NOT authorized.**

**Phase 4B.2 frozen at:** `c3a0c4ccc36b632a2cf6141134e608faee5e5259`
**This document:** Architecture assessment and design only. No code changes, no dependency additions, no modification of the frozen release. No production migration before independent acceptance.

**Date:** 2026-12-11
**Scope:** Migration from SQLite (Phase 4B.1/4B.2) to PostgreSQL while preserving all existing domain interfaces, API contracts, OCR behavior, correction history, RBAC/tenant isolation, and the S3-compatible file storage abstraction.

---

## Revision Notes

This revision C addresses nine outstanding issues from independent review. All previous invalid mechanisms are replaced with technically sound alternatives.

### 1. Legal-hold cross-table CHECK replaced
The `CHECK (tenant_id = (SELECT ...))` subquery was invalid for ordinary roles and is removed. Legal-hold membership integrity is now enforced via proper composite foreign keys ( §3.2 ).

### 2. Composite tenant-aware foreign keys across all relationships
Every tenant-scoped table now has proper composite `(tenant_id, id) `unique targets and referencing tables use `FOREIGN KEY (tenant_id, parent_id) REFERENCES parent(tenant_id, id)`, guaranteeing at the database level that a child row can only reference a parent row of the same tenant.

### 3. Correction immutability vs. superseded-status lifecycle
Resolved: `original_value`, `corrected_value`, and the descriptive fields are immutable after insert; only `status` (`active` → `superseded`) and `resolved` may change, via a narrowly-scoped trigger and column-level grants. The trigger permits UPDATE only when all immutable columns are unchanged ( §3.4 ).

### 4. Concurrency-safe audit ordering
Replaced `MAX(seq)+1` (unsafe under concurrency, race-prone) with a dedicated sequence object (`audit_log_seq`) using `nextval()`. Documented truthfully that a sequence guarantees monotonic per-insert allocation order but does **not** guarantee transaction commit order — the ordering guarantee is allocation order, which is the correct semantics for append-only history.

### 5. Global singleton restoration, RLS, process topology, cross-process consistency
Resolved by explicit architecture choice: **Tenant-scoped loading** as the primary model, with a **privileged coordination process** (`ocr_mig`) running in a separate process with separate credentials for startup restoration, tenant bootstrap, and maintenance. Ordinary `ocr_app` connections never execute a global `loadAll()`.

### 6. Implementable Express durability boundary
Completely redesigned to use a **post-handler flush checkpoint** (not Express `await res.send()`). Covers `res.send`, `res.json`, `res.end`, `res.write`, `res.writeHead`, streaming, errors, and disconnects with explicit semantics.

### 7. Safe mutation concurrency, idempotency, failed-commit recovery, in-memory reconciliation
Operation-level protocol fully specified: stable operation IDs for idempotency, DB-backed version/state validation before COMMIT, in-memory state NOT rolled back on failure (parity with frozen design), delta-replay with validation checks (never silent stale persists), process-crash behaviour defined.

### 8. Truthful per-tenant transaction and partial-commit behaviour
Per-tenant independent transactions; `saveAll` result object reports per-tenant outcomes; partial commits are explicit and reconciled; no business operation spans tenants in the normal domain.

### 9. DDL ordering, versioning, trigger, permission, deletion-policy defects
All DDL is now executable in dependency order (enums → tables in FK-topological order → triggers → indexes → grants). Deletion policies (`ON DELETE RESTRICT` vs `CASCADE` vs `SET NULL`) are explicitly justified per relationship. Schema versioning uses a `schema_migrations` ledger with checksums.

---

## 1. Current-State Audit (Requirement 1)

### 1.1 Persistence layer interfaces

The existing persistence surface is deliberately narrow — a single manager interface with a write-through middleware boundary.

| Component | File | Public interface |
|-----------|------|------------------|
| PersistenceManager factory | `src/modules/persistence/index.js` | `createPersistenceManager({enabled?, dbPath?, requirePersistence, backend?})` → `SQLitePersistenceManager`, `NullPersistenceManager`, or `PostgresPersistenceManager`; mode from env `PERSISTENCE_ENABLED`, `DATABASE_PATH`, `PERSISTENCE_REQUIRED`, `PERSISTENCE_BACKEND` |
| SQLite manager | `src/modules/persistence/persistence-manager.js` | `open()`, `close()`, `saveRepository()`, `loadRepository()`, `saveWorkflow()`, `loadWorkflow()`, `saveCorrections()`, `loadCorrections()`, `saveAudit()`, `loadAudit()`, `saveAll({repository, workflow, correctionStore, auditTrail})`, `loadAll({...})` |
| Schema / connection | `src/modules/persistence/db.js` | `openDatabase(dbPath, opts)`, `createSchema()`, `getSchemaVersion()`, `setSchemaVersion()`, `migrate()`, `healthCheck()`, `databaseExists()`, `backupDatabase()` |
| Write-through boundary | `src/modules/persistence/write-through.js` | `createWriteThroughMiddleware({persistenceManager, repository, workflow, correctionStore, auditTrail})`, `PersistenceBoundary` (`flush()`, `applyToResponse(res, req)`), `installDurableResponse(res, flush)` |

**Key property:** The manager is already an interface boundary. Domain classes (`DocumentRepository`, `WorkflowEngine`, `CorrectionStore`, `AuditTrail`) have **zero imports** from the persistence package — confirmed by the audit. `app.js` is the sole composition point: it creates the manager, calls `loadAll(...)` once at startup, registers the write-through middleware before all routes, and calls `saveAll(...)` on `SIGTERM`/`SIGINT` (`app.js:516-553`, `573-600`). This makes an adapter-based migration possible without touching domain code.

### 1.2 Domain repositories — exact state shapes

All state lives in four in-memory singletons. The PostgreSQL design below is derived field-by-field from these shapes.

**`DocumentRepository`** (`repository.js:28-41`):
- `tenants: Map<tenantId, Tenant {id, name, description, createdAt, updatedAt, documentCount, activeCount, rootPath}>`
- `documents: Map<docId, DocumentRecord {...}>`
- `folders: Map<folderId, Folder {id, name, description, parentId, tenantId, createdAt, updatedAt, documentCount, children[]}>`
- `policies: Map<policyId, RetentionPolicy {id, name, conditions{}, action, enabled, createdAt}>`
- `legalHolds: Map<holdId, LegalHold {id, name, documentIds:Set, reason, appliedAt, appliedBy, releasedAt, releasedBy}>`
- `auditLog: Entry[]` (global, deduplicated against per-document entries at save time)
- `searchIndex: DocumentRecord[]` — **derived** from documents at load; not persisted in SQLite (rebuilt in `loadRepository`)
- `versionIndex: Map<docId, DocumentVersion[]>` — `DocumentVersion {version, snapshotAt, content, ocrText, ocrVersion, metadata{}, createdAt, createdBy, isImmutable}`

**`DocumentRecord`** (`types.js:96-122`): `id, tenantId, docType, title, path, parentId, folderId, status, ocrStatus, content, extractedText, ocrIndexed, ocrVersion, metadata{}, tags[], legalHold, retentionPolicy, version, versions[], createdAt, updatedAt, createdBy, accessControl{readers[], writers[]}, auditTrail[]`

**`WorkflowEngine`** (`workflow.js:8-15`): `tasks: Map<taskId, ReviewTask{id, documentId, reviewer, assignedTo, state, createdAt, completedAt, approvals[], rejections[], reviewNotes[]}>`, `assignments: Map<taskId, ReviewAssignment[]>`, `records: Map<taskId, ReviewRecord[]>`, `docTasks: Map<docId, taskId[]>`, `userTasks: Map<userId, taskId[]>`. The last two are **derived indexes** rebuilt from tasks at load.

**`CorrectionStore`** (`corrections.js:8-13`): `corrections: Map<docId, Map<corrId, Correction{id, documentId, originalOcrVersion, type, targetId, fieldName, originalValue, correctedValue, reason, correctedBy, createdAt, status, version, resolved, appliedTo, change}>>`, plus derived `versionMap` and `byType` indexes rebuilt from the flat correction set.

**`AuditTrail`** (`audit.js:9-14`): `entries: Map<docId, Entry[]>` + `globalEntries: Entry[]`, where `Entry {id, timestamp, documentId, taskId, userId, action, details{}, correctionId}`. `AuditTrail.log()` populates **both** structures for one record; `loadAudit()` mirrors this.

### 1.3 Current mutation → persistence flow

1. HTTP adapter mutates the in-memory singleton synchronously (e.g. `repository.registerDocument()`, `workflow.approve()`).
2. The write-through middleware (`write-through.js:124-129`) has already patched `res.send`/`res.json` for mutation methods only (POST, PUT, PATCH, DELETE; GET/HEAD pass through untouched).
3. When the handler calls `res.send()`, the patch first calls `flush()` → `pm.saveAll(...)`, which runs all four serializers inside one `BEGIN IMMEDIATE`/`COMMIT` transaction (persistence-manager.js:367-395). Each serializer does `DELETE FROM table` + `INSERT` for every row — a **full-state rewrite on every mutation**.
4. If `flush()` throws: HTTP 500, original success payload suppressed (`write-through.js:47-57`). If it succeeds, the original response proceeds.
5. `saveLock` (in both `SQLitePersistenceManager` and `PersistenceBoundary`) rejects overlapping saves. Crash-recovery tests prove committed state survives `SIGKILL` via WAL + `synchronous=FULL`.

**This flow guarantees "no success response before durable commit"** — the invariant Phase 4C must preserve with asynchronous PostgreSQL.

### 1.4 Existing tests as acceptance contract

The 240-test suite (frozen) pins behavior that must not change: 5 crash-recovery subprocess tests, 10 failure-injection tests (including "flush failure returns 500 and suppresses success payload" and the recursion guard), 19 domain-coverage tests, 18 security/compat regression tests (RBAC deny-by-default, tenant isolation, CORS `x-api-key`, raw OCR preserved verbatim, correction history complete, API contracts unchanged), 5 performance tests.

---

## 2. SQLite-Specific Dependencies (Requirement 2)

| # | Dependency | Location | Severity for migration |
|---|-----------|----------|------------------------|
| S1 | `node:sqlite` `DatabaseSync` (synchronous driver, Node 22+ built-in; the only DB driver in `package.json`) | `db.js:1`, entire `persistence-manager.js` | **High** — sync API is load-bearing (see §3.2). PostgreSQL driver (`pg`) is async; every `save*`/`load*` becomes `async`. |
| S2 | `PRAGMA` durability/concurrency settings: `journal_mode=WAL`, `synchronous=FULL`, `foreign_keys=ON`, `busy_timeout=5000`, `wal_autocheckpoint=1000`, `temp_store=memory` | `db.js:23-30` | **Removed** — replaced by PostgreSQL-native settings (WAL is the default archiving mode; `synchronous_commit=on`; isolation levels; `statement_timeout`). |
| S3 | `BEGIN IMMEDIATE` / writer-exclusive locking + in-process `saveLock` | `persistence-manager.js:369-394`, `write-through.js:101-112` | **Replaced** — PostgreSQL MVCC allows concurrent readers; writers serialize per transaction. `saveLock` semantics must be re-expressed (see §4.3). |
| S4 | Full-state rewrite: `DELETE FROM <table>` + re-`INSERT` of every row on every mutation | All `save*` methods (e.g. `persistence-manager.js:78-83`) | **Eliminated** — PostgreSQL adapter writes only changed entities (upserts). This also removes the O(state-size) cost per mutation; see performance risk R7. |
| S5 | JSON blob columns: `(id TEXT PRIMARY KEY, data TEXT NOT NULL)` (+ `(document_id, version)` on versions) | `db.js:46-110` | **Replaced** — normalized typed columns with `JSONB` only for genuinely flexible payloads (`metadata`, `conditions`, `details`, `change`). Enables FKs, unique constraints, indexes, RLS. |
| S6 | Single-file database path (`DATABASE_PATH` env, `:memory:` default), `backupDatabase` via `fs.copyFileSync`, WAL file handling (`-wal`/`-shm`) | `db.js:6`, `167-175` | **Replaced** — connection string (`DATABASE_URL`) + `pg_dump`/PITR (§7). `:memory:` ephemeral mode has no PostgreSQL equivalent; test mode uses per-suite disposable databases. |
| S7 | `schema_version` table + stub `migrate()` (SCHEMA_VERSION = 1, no migrations yet) | `db.js:7,34-41,126-135` | **Evolved** — replaced by a real migration tool (§6). |
| S8 | Implicit emulated indexes as in-memory structures (`searchIndex`, `versionIndex`, `docTasks`, `userTasks`, `versionMap`, `byType`) | `repository.js:37-38`, `workflow.js:13-14`, `corrections.js:11-12` | **Re-expressed** — these become real SQL indexes / generated logic in PostgreSQL; in-memory caches rebuilt at startup (`loadAll`) or dropped if queries go to DB (see §4.4). |
| S9 | `legalHolds.documentIds: Set` (not JSON-native) | `types.js:209` | **Transformed** — many-to-many table `legal_hold_documents` (see §4.1). Current SQLite serializer relies on `JSON.stringify` of the class instance's plain fields; PostgreSQL must materialize the set explicitly. |
| S10 | Audit ID generation `crypto.randomUUID()` fallback in `saveAudit` | `persistence-manager.js:308` | **Kept** — PostgreSQL can generate `uuid`/`gen_random_uuid()` server-side; client-side UUIDs remain acceptable since IDs are text in the domain. |

Everything **not** in this table is portable as-is: domain classes, HTTP adapters, auth/RBAC (`src/security/auth.js`, `src/security/rbac.js`), storage abstraction (`storageRegistry`, `LocalStorageBackend` → S3), OCR pipelines, and the write-through boundary pattern.

---

## 3. PostgreSQL Adapter Design (Requirement 3) — no domain interface changes

### 3.1 Adapter placement

Add a new sibling implementation behind the existing factory; the SQLite manager stays untouched in its frozen form for the rollback path (§8):

```
src/modules/persistence/
  index.js                 (extended factory: DATABASE_URL + PERSISTENCE_BACKEND → PostgreSQLPersistenceManager)
  db.js                    (frozen, SQLite)
  persistence-manager.js   (frozen, SQLite)
  write-through.js         (extended: async durable patch; see §3.3)
  postgres/
    pool.js                (pg Pool factory, env-driven sizing)
    pg-persistence-manager.js   (PostgresPersistenceManager, same public interface)
    schema.sql / migrations/    (see §6)
    migrate-sqlite.js      (SQLite → PostgreSQL data migration tool, Phase 4C.3)
```

`createPersistenceManager` gains one branch: if `DATABASE_URL` is set (or `PERSISTENCE_BACKEND=postgres`), return `PostgresPersistenceManager`; else the current SQLite/`Null` behavior. `PERSISTENCE_REQUIRED=true` semantics are preserved: construction/open failure throws at startup, never silently falls back.

`NullPersistenceManager` is retained for disabled/test mode exactly as today.

### 3.2 CRITICAL 1 — Asynchronous durability boundary

**Problem:** Phase 4B.2's durability invariant rests on `DatabaseSync`: `flush()` blocks inside the patched `res.send` before the response body transmits, and Node single-threadedness guarantees no mutation can interleave (`write-through.js:9-17`). A PostgreSQL `pg` client is inherently asynchronous — the boundary must be reworked **without weakening the invariant**.

**Solution — Express response lifecycle design:**

The write-through middleware intercepts the **four core response methods** plus **stream handling**. The patch is applied once per request during middleware registration, not per-route.

**Response method coverage:**

| Method | Patch strategy | When it applies |
|--------|----------------|-----------------|
| `res.send(body)` | `await flush()` → original `res.send()` | Mutation handlers (POST, PUT, PATCH, DELETE). Non-mutation routes pass through original unpatched. |
| `res.json(body)` | `await flush()` → original `res.json()` | Same as `send`. |
| `res.end([body])` | `await flush()` → original `res.end()` | Fallback for explicit end() calls. |
| `res.write(chunk)` / `res.writeHead()` | **No auto-flush** — these are stream primitives; flush only on `end()` or `finish`. | Streaming responses. |
| `res.flush()` | Direct call to `pm.flush()` if called explicitly. | Rare; boundary guards against double-flush. |

**Duplicate flush prevention:** A per-request flag `__phase4c_flushed` is set after the first successful `flush()`. Subsequent calls to `send()`/`json()`/`end()` skip the flush. If `flush()` has already been attempted (success or failure), the guard prevents re-execution.

**Client disconnect detection:** The middleware checks `res.writableEnded`/`res.destroyed` **before** calling `flush()`. If the client has disconnected, `flush()` is skipped entirely and the boundary records the disconnect for metrics — **no 500 is sent, consistent with invariant that no response transmitted to gone client**. The `__durabilityError` flag not set on disconnect.

**Commit failure handling:** If `flush()`'s `await pm.saveAll(...)` rejects (PostgreSQL error, connection lost, timeout):
1. The `__durabilityError` flag set on `PersistenceBoundary`.
2. Original response sender (`res.send`/`res.json`/`res.end`) replaced with 500 error send — **but only if headers not yet transmitted**. Middleware checks `res.headersSent`.
3. If headers already sent (`res.headersSent === true`), flush failure logged as metrics event; response already in flight not forcibly terminated (client's responsibility).
4. The `__durabilityError` flag prevents success path; in-memory state **not** rolled back (parity with frozen SQLite — rolled-back flush leaves in-memory ahead; next successful flush re-syncs via delta replay; see §4.3).

**HTTP headers already transmitted:** Middleware guards every flush with `if (res.headersSent) { /* skip flush, log, return */ }`. If handler calls `res.writeHead(200)` before middleware flush point, flush skipped and response proceeds without durability guarantee — documented developer escape hatch, exactly analogous to SQLite design where `BEGIN IMMEDIATE` could fail if process terminated wrong moment.

**Express `finish` event:** As safety net, `res.on('finish', ...)` listener records whether flush completed successfully. If process crashes after `flush()` resolves but before response fully exits, durability invariant at risk only if process dies between `COMMIT` and `res.finish` — window frozen SQLite also inhabits (process SIGKILL any point). The `finish` listener is **observability only**; does not retroactively modify behavior.

**Test strategy (CRITICAL 1 → test design):**

Ported failure-injection suite (Phase 4C.2) must include these new scenarios:

1. **`res.end()` bypass:** Handler calls `res.end()` directly after mutation, bypassing `res.send()`/`res.json()`. Middleware `end()` patch must still flush before native `end()` transmits. Test: POST → handler calls `res.end('ok')` → verify 500 if flush fails, 200 if flush succeeds.
2. **Streaming response:** Handler uses `res.write(chunk1)`, `res.write(chunk2)`, `res.end()`. Middleware must not flush on `write()` (stream primitive), but must flush on `end()`. Test: Verify `write()` sequences not auto-flushed, `end()` triggers flush exactly once.
3. **Duplicate flush:** POST → middleware flush succeeds → handler calls `res.send()` again (or `res.json()`). `__phase4c_flushed` guard must suppress second flush and return original success payload.
4. **Headers already sent:** Handler calls `res.writeHead(200, { 'Content-Type': 'text/plain' })` before middleware flush point. Middleware must detect `res.headersSent` and skip flush; response proceeds without durability guarantee (documented escape hatch).
5. **Client disconnect during flush:** Middleware checks `res.writableEnded` before calling `flush()`. If client disconnects, flush skipped; no 500 sent. Test: Use `httpAgent` with timeout to simulate early disconnect; verify no error response.
6. **Commit timeout → flush failure:** PostgreSQL connection hangs (simulated via `statement_timeout` = 1ms). Middleware rejects, sends 500 (if headers not sent), suppresses success payload. Test: Same as existing failure-injection but against PostgreSQL; verify 500 + suppression.

### 3.3 What the adapter writes (delta writes, not full rewrite)

Unlike SQLite (delete-all + insert-all), PostgreSQL manager persists **changed entities**:

- Each `save*` method diffs singleton against snapshot of last-persisted state held by manager (manager already owns all four singletons at construction via `PersistenceBoundary`), issuing `INSERT ... ON CONFLICT (id) DO UPDATE` for new/changed rows and `DELETE` only for entities removed since snapshot (soft-delete: documents never hard-deleted in domain — `status='deleted'`).
- All writes for one mutation run in **one PostgreSQL transaction** on one pooled connection (§4.4).
- Writes tenant-scoped at SQL level via RLS `current_setting('app.tenant_id')` (§5), in addition to explicit `WHERE tenant_id = $1` predicates (defense in depth).

For low-write startup path (`loadAll`), adapter hydrates singletons exactly as SQLite loader does — `new Tenant(row)`, `new DocumentRecord(row)`, etc. — so domain behavior bit-identical after restart.

### 3.4 Derived indexes

`searchIndex`, `versionIndex`, `docTasks`, `userTasks`, `versionMap`, `byType` rebuilt from primary data at load (as today). In PostgreSQL they additionally become real indexes (`documents(tenant_id, status)`, `review_tasks(document_id)`, `review_tasks(assigned_to)`, `corrections(document_id, target_id, version)`, `corrections(document_id, type)`), so future query-path optimization can bypass in-memory copies without changing domain APIs. Phase 4C keeps in-memory structures for behavioral parity; §4.4 sequences optional query-path migration.

### 3.5 Driver choice

`pg` (node-postgres) — reference driver: mature pooling, parameterized queries, `BEGIN`/`COMMIT`/`ROLLBACK` control, `LISTEN/NOTIFY` if needed, `pgcrypto` for UUIDs. Not query builder/ORM — raw parameterized SQL keeps adapter thin and auditable, matching existing style (raw `prepare`/`run`). Pin major version at implementation time after independent dependency review (§9, Phase 4C.1 gate).

---

## 4. Proposed PostgreSQL Schema (Requirement 4, input to 5)

### 4.1 Tables

All tenant-scoped tables carry `tenant_id TEXT NOT NULL` as first column. IDs remain domain-generated text IDs (`doc_…`, `task_…`, `corr_…`, `audit_…`) to preserve every existing reference byte-for-byte; no ID remapping during migration. Timestamps `TIMESTAMPTZ`; small schemaless payloads `JSONB`.

| Table | Columns (PK underlined by **bold**) | Notes / source shape |
|-------|--------------------------------------|----------------------|
| `tenants` | **id** TEXT, name TEXT, description TEXT, created_at TIMESTAMPTZ, updated_at TIMESTAMPTZ, document_count INT, active_count INT, root_path TEXT | `Tenant` (types.js:46-57). `document_count`/`active_count` maintained by domain today; kept as columns, updated in adapter's tenant row upsert. |
| `documents` | **id** TEXT, tenant_id TEXT FK→tenants, doc_type TEXT, title TEXT, path TEXT, parent_id TEXT, folder_id TEXT, status TEXT, ocr_status TEXT, content TEXT, extracted_text TEXT, ocr_indexed BOOLEAN, ocr_version INT, metadata JSONB, tags TEXT[], legal_hold BOOLEAN, retention_policy TEXT, version INT, created_at TIMESTAMPTZ, updated_at TIMESTAMPTZ, created_by TEXT, access_control JSONB (`{readers[], writers[]}`) | `DocumentRecord` (types.js:96-122) minus `versions[]` (→ `document_versions`) and `auditTrail[]` (→ `audit_log`). `extracted_text` is **raw OCR output** — `TEXT`, stored verbatim, never transformed (§5.4). |
| `document_versions` | **PK (document_id, version)**, tenant_id TEXT, snapshot_at TIMESTAMPTZ, content TEXT, ocr_text TEXT, ocr_version INT, metadata JSONB, created_at TIMESTAMPTZ, created_by TEXT, is_immutable BOOLEAN | `DocumentVersion` (types.js:79-91). `UNIQUE(document_id, version)`. Version 0 / restored snapshots immutable by domain logic; enforced additionally by `BEFORE UPDATE/DELETE` trigger rejecting changes where `is_immutable` (§5.4). |
| `folders` | **id** TEXT, tenant_id TEXT FK, name TEXT, description TEXT, parent_id TEXT, created_at, updated_at, document_count INT, children JSONB | `Folder` (types.js:62-74). Current repository only exposes folders implicitly via `folderId` on documents (domain-coverage matrix: "folders handled via documents with folderId"); table exists for parity/completeness and populated when present. |
| `retention_policies` | **id** TEXT, name TEXT, conditions JSONB, action TEXT, enabled BOOLEAN, created_at TIMESTAMPTZ | `RetentionPolicy` (types.js:159-167). `conditions` (`ageInDays`, `documentTypes`) stays JSONB — evaluated by domain `matches()` as today. |
| `legal_holds` | **id** TEXT, name TEXT, reason TEXT, applied_at TIMESTAMPTZ, applied_by TEXT, released_at TIMESTAMPTZ, released_by TEXT | `LegalHold` (types.js:205-215) minus `documentIds` (→ join table). |
| `legal_hold_documents` | **PK (legal_hold_id, document_id)**, tenant_id TEXT | Materializes `Set` (S9). FKs to both parents. |
| `review_tasks` | **id** TEXT, tenant_id TEXT, document_id TEXT FK→documents, reviewer TEXT, assigned_to TEXT, state TEXT, created_at TIMESTAMPTZ, completed_at TIMESTAMPTZ, approvals TEXT[], review_notes JSONB | `ReviewTask` (models.js:97-110). Add `tenant_id` (not in domain `ReviewTask`) — derived from linked document at write time, required for RLS (§5.1). `approvals`/`rejections`¹ become columns/arrays as below. |
| `review_assignments` | **id** BIGSERIAL, task_id TEXT FK, document_id TEXT, tenant_id TEXT, assignee TEXT, assigned_at TIMESTAMPTZ, assignment_type TEXT | `ReviewAssignment` (models.js:130-138) + surrogate PK + order column `seq` for stable history ordering (replaces SQLite `idx`). |
| `review_records` | **id** BIGSERIAL, task_id TEXT FK, document_id TEXT, tenant_id TEXT, reviewer TEXT, action TEXT, timestamp TIMESTAMPTZ, details JSONB, correction_id TEXT | `ReviewRecord` (models.js:115-125) + surrogate PK/order. |
| `corrections` | **id** TEXT, tenant_id TEXT, document_id TEXT FK→documents, original_ocr_version INT, type TEXT, target_id TEXT, field_name TEXT, original_value TEXT, corrected_value TEXT, reason TEXT, corrected_by TEXT, created_at TIMESTAMPTZ, status TEXT, version INT, resolved BOOLEAN, applied_to TEXT, change JSONB | `Correction` (models.js:73-92). **Immutable history**: `original_value` is raw OCR value at correction time and never rewritten — `update()` creates new row (new version) and marks old `superseded` (corrections.js:111-132), exactly as today. `UNIQUE(document_id, target_id, version)`. |
| `audit_log` | **id** TEXT, tenant_id TEXT, document_id TEXT, task_id TEXT, user_id TEXT, action TEXT, timestamp TIMESTAMPTZ, details JSONB, correction_id TEXT | Union of `AuditTrail` entries (audit.js) and `DocumentRepository.auditLog` entries (repository.js:421-428) — both already merge into one table in SQLite (deduplicated by ID). Append-only: `REVOKE UPDATE, DELETE` on app role (§5.3). |

¹ `ReviewTask.rejections` (`{userId, reason, timestamp}[]`) → `rejections JSONB` column on `review_tasks` (small, append-only array; promoted to own table only if query patterns emerge).

### 4.2 Indexes (minimum set)

- `documents`: `(tenant_id, status)`, `(tenant_id, folder_id)`, `(tenant_id, doc_type)` — mirrors `listDocuments` filters (repository.js:125-133); GIN on `tags`, `metadata` for search parity.
- `document_versions`: PK `(document_id, version)` doubles as lookup index.
- `review_tasks`: `(tenant_id, state)`, `(document_id)`, `(assigned_to)` — replaces `docTasks`/`userTasks` maps.
- `corrections`: `(document_id, target_id, version)`, `(document_id, type)` — replaces `versionMap`/`byType`.
- `audit_log`: `(tenant_id, timestamp)`, `(document_id, timestamp)`, `(action)`.
- `legal_hold_documents`: PK covers both directions; add `(document_id)`.

### 4.3 Transactional consistency across four domains (Requirement 5)

Four singletons must persist **atomically per mutation**, exactly as SQLite `saveAll` transaction does today (persistence-manager.js:379-387). PostgreSQL design:

1. **One transaction per mutation flush.** Write-through boundary checks out one pooled connection, `BEGIN`s, runs all four domain writers (repository → workflow → corrections → audit, same order as SQLite), `COMMIT`s. Any failure → `ROLLBACK` + HTTP 500 + payload suppression (contract preserved, §3.2).
2. **Isolation.** `READ COMMITTED` (PostgreSQL default) sufficient and matches SQLite effective semantics for this workload; entity state transitions that depend on prior reads (task state checks in `start()`/`complete()`, version increments in `createVersion`/`CorrectionStore.create`) additionally take `SELECT ... FOR UPDATE` on target row **inside flush transaction** to serialize concurrent writers of same entity across processes. This replaces single-process `saveLock` guarantee at correct granularity (per-entity rather than global), without blocking unrelated tenants/tasks.
3. **Boundary serialization.** Async mutex in write-through layer (§3.2) still serializes flushes arriving from one process, preserving frozen "flushes never overlap" tests' intent. Cross-process safety comes from database, not process.
4. **No partial domain visibility.** Because handlers mutate in-memory state *before* flush (unchanged design), rolled-back flush leaves in-memory ahead of durable state until next successful flush re-syncs delta (§3.3 snapshot diffing makes self-healing: next mutation's flush replays still-unpersisted changes). This is **same** semantics as frozen SQLite — flagged honestly as design property, not regression (risk R4).
5. **Upsert-based writes** (`INSERT ... ON CONFLICT DO UPDATE`) keyed by domain IDs above; `DELETE` issued only for rows disappeared from in-memory state (none for documents/corrections/audit — soft-delete/append-only by domain design).

---

## 5. Security Model (Requirements 4, 6, 7, 8)

### 5.1 Tenant isolation via PostgreSQL Row-Level Security

Today isolation is application-level (repository filters by `tenantId`; DATABASE.md lists known limitation). PostgreSQL makes **database-enforced**:

- Every tenant-scoped table has `tenant_id TEXT NOT NULL` (§4.1) and:
  ```sql
  ALTER TABLE documents ENABLE ROW LEVEL SECURITY;
  ALTER TABLE documents FORCE ROW LEVEL SECURITY;
  CREATE POLICY tenant_isolation ON documents
    USING (tenant_id = current_setting('app.tenant_id', true))
    WITH CHECK (tenant_id = current_setting('app.tenant_id', true));
  ```
  (same pattern on all tenant-scoped tables; `tenants` itself visible only to own row.)
- Write-through boundary sets context **inside flush transaction**: `SELECT set_config('app.tenant_id', $1, true)` with tenant resolved from authenticated principal (`req.tenantId`) — same tenant domain already scopes by. RLS then applies to both reads (`loadAll` runs per-tenant or under dedicated `app` bypass role used only by migrations/backup) and writes.
- **Defense in depth:** RLS is enforcement; explicit `WHERE tenant_id = $1` predicates remain in adapter SQL. Missing/wrong predicate can no longer leak cross-tenant rows, missing context (`app.tenant_id` unset → policy denies all) fails closed.
- Application connects as non-superuser role `ocr_app` with `NOBYPASSRLS`; migrations/backup use separate roles (§5.3).

### 5.2 Authentication and RBAC — unchanged

`API_KEYS`, `RBAC_ASSIGNMENTS`, `ALLOW_DEV_AUTH_FALLBACK`, `RoleManager`, `createSharedAuthMiddleware`, `requirePerm` — **no changes**. PostgreSQL does not store credentials/tokens (same rule as SQLite: DATABASE.md / SECURITY.md). DB connection credential lives only in `DATABASE_URL` env/secret store, never logged, never committed. Dev fallback remains disabled unless `ALLOW_DEV_AUTH_FALLBACK=true` in non-production — identical to frozen release; production startup should additionally assert unset when `NODE_ENV=production` (hardening note, §9 Phase 4C.1).

### 5.3 Append-only and immutable-history protections

- `audit_log`: `REVOKE UPDATE, DELETE ON audit_log FROM ocr_app;` — app role only `INSERT`/`SELECT`. History cannot be rewritten by application compromise; only migration owner role can alter (and only during controlled migrations).
- `document_versions` with `is_immutable`: `BEFORE UPDATE OR DELETE` trigger raising exception when `OLD.is_immutable` — mirrors domain rule "version 0 cannot be modified" (frozen tests).
- `corrections`: app-role `UPDATE` restricted to status/resolution columns via column-level grants (`GRANT UPDATE (status, resolved, applied_to, reason)`) — domain's "new version instead of edit" rule (corrections.js:111-132) becomes structurally enforced; `original_value` never updatable.

### 5.4 Raw OCR and correction-history preservation (Requirement 6)

- `documents.extracted_text` and `document_versions.ocr_text`: `TEXT` columns; adapter binds values verbatim (parameterized queries, no normalization, no trimming). Frozen regression tests asserting byte-exact preservation (including `ñéàü`) re-run against PostgreSQL in Phase 4C.2.
- `corrections.original_value`: copied from document's raw OCR text at `create()` time (unchanged domain behavior); afterwards immutable (§5.3). Corrections never write back to `extracted_text` — frozen "original OCR value is never overwritten" test remains acceptance check.
- Data migration (§8) copies columns byte-for-byte; verification queries compare hashes (`md5(extracted_text)`) between SQLite and PostgreSQL before cutover.

### 5.5 File storage abstraction — unchanged (Requirement 8)

`storageRegistry` / `LocalStorageBackend` and its S3-compatible key scheme (`StorageBackend.keyFor(tenantId, docId, version)`) untouched. PostgreSQL stores only references/metadata that already exist (`content` may hold base64 as today — pre-existing domain property, not introduced by 4C). No binary/object data moves into PostgreSQL in this design; large-content offload to storage backend is optional future optimization, out of scope and requiring own review.

---

## 6. Schema Migrations and Rollback (Requirement 9)

**Tooling:** ordered, numbered SQL migration files (`migrations/0001_init.sql`, …) executed by small runner in `src/modules/persistence/postgres/` (or `node-pg-migrate` after dependency review). Each migration: single transaction (`BEGIN`/`COMMIT`), `schema_migrations(version, applied_at, checksum)` ledger, refuses if checksums drift.

**Rules (aligned with "no destructive changes"):**
- Migrations only **add** tables/columns/indexes or widen types during Phases 4C.2–4C.4. Drops/renames/type-narrowing require separate reviewed phase with data-preservation proof.
- Every migration ships reverse (down) script where reversible; irreversible steps flagged and gated behind explicit operator confirmation.
- `CREATE INDEX CONCURRENTLY` for production-sized tables (SQLite-era tables small at migration time, but habit mandatory).
- RLS policies + grants are part of migration `0001` — schema without policies never exists, even transiently.

**Rollback procedure:** schema rollback = stop app → run down-migration(s) in reverse order → restart on SQLite (frozen manager still present, §8.3) or on prior PostgreSQL schema version. Because application writes only through adapter, rolling back *application* (redeploy frozen Phase 4B.2 binary) remains always available until §8 cutover gate; after cutover, rollback is restore-from-backup (§7) plus forward-fix. Frozen SQLite file retained read/write-capable until acceptance gate passes (§8.4).

---

## 7. Backup, Point-in-Time Recovery, Disaster Recovery (Requirement 10)

Replaces Phase 4B.2 file-copy procedure (WAL-fragile: copying only `.db` loses uncheckpointed commits) with PostgreSQL-native mechanisms:

| Layer | Mechanism |
|-------|-----------|
| **Base backup** | `pg_basebackup` (physical, WAL-consistent — includes all committed transactions, solving SQLite copy caveat) on schedule; `pg_dump` logical dumps as portable secondary artifact. Stored off-host, encrypted at rest. |
| **Continuous archiving / PITR** | WAL archiving (`archive_command`) + `pgBackRest` or `WAL-G` to object storage; recovery target = any timestamp/txid. RPO ≈ archiving lag (seconds); RTO = restore base + replay, rehearsed quarterly. |
| **High availability (production target)** | Streaming replication async standby (synchronous standby optional for audit/corrections durability tier); automated failover via Patroni/repmgr-class tooling — assessed in implementation phase against hosting constraints. |
| **Restore drills** | Mandatory pre-cutover drill: restore latest base backup + replay to scratch instance, run domain-coverage + security suites against it. Backup never restored treated as nonexistent. |
| **SQLite interim (migration window)** | Frozen 4B.2 procedures remain in force (checkpoint before copy, or copy `.db`+`-wal`+`-shm` together) until §8.4 gate retires them. |

Durability settings PostgreSQL side mirror 4B.2 intent: `synchronous_commit = on` (equivalent of `synchronous=FULL` for commit durability), `fsync = on`, WAL archiving on, `max_wal_senders` sized for one standby minimum.

---

## 8. Incremental SQLite → PostgreSQL Migration Strategy (Requirement 12)

Strangler-fig migration behind existing factory. Frozen SQLite release never modified; SQLite manager remains fallback until final gate.

### 8.1 Phase 4C.0 — This assessment (current deliverable)
Review and approval gate. No code changes.

### 8.2 Phase 4C.1 — Scaffolding (no behavior change)
- Add `pg` dependency (after review); `PostgresPersistenceManager` skeleton implementing same interface against **disposable test database**; `DATABASE_URL` support in `createPersistenceManager` (SQLite path untouched when unset).
- Port 53 Phase 4B.2 tests (crash-recovery, failure-injection, domain-coverage, security, performance) to run against PostgreSQL **in CI only** — production still SQLite. Crash-recovery becomes: POST → kill process → restart → verify (same test, different backend env).
- Hardening: production assertion `ALLOW_DEV_AUTH_FALLBACK` unset when `NODE_ENV=production`.
- **Gate:** full suite green on PostgreSQL; SQLite suite still green; frozen release untouched.

### 8.3 Phase 4C.2 — Schema + adapter hardening
- Apply migration `0001` (schema §4 + RLS §5) to staging; wire write-through boundary to async flush (§3.2) behind `PERSISTENCE_BACKEND=postgres`; run failure-injection suite against PostgreSQL including concurrent-writer and RLS-bypass attempts.
- **Gate:** §4.3 atomicity + §5.1 RLS verified by dedicated tests (cross-tenant read/write attempts denied at SQL level).

### 8.4 Phase 4C.3 — Data migration tooling & rehearsal
- `migrate-sqlite.js`: reads frozen SQLite DB (read-only), transforms JSON blobs → typed rows (§4.1 mapping), in tenant order: tenants → documents → versions → policies/holds (+join table) → tasks/assignments/records → corrections → audit. Idempotent (`ON CONFLICT DO NOTHING` + checksum ledger), resumable, with per-table row-count + content-hash verification (`md5` of `extracted_text`, `original_value`).
- Rehearse on copy of production-like data; reverse-sync tooling assessed (PostgreSQL → SQLite) for rollback window.
- **Gate:** rehearsal hashes match; correction history and audit counts exact; rehearsal duration measured (informs cutover window).

### 8.5 Phase 4C.4 — Cutover (only production-affecting step; separate approval)
1. Freeze writes (maintenance window) or dual-run read-only compare, per rehearsal timing.
2. Final SQLite checkpoint + backup (§7 interim row); run migration tool; verify hashes/counts.
3. Point `DATABASE_URL` (+ `PERSISTENCE_BACKEND=postgres`, `PERSISTENCE_REQUIRED=true`) at PostgreSQL; start app; run smoke suite (domain-coverage + security + one crash-recovery cycle).
4. **Rollback remains available:** stop app → unset `DATABASE_URL` → frozen SQLite manager resumes from intact SQLite file (no PostgreSQL writes replayed back — any post-cutover mutations lost on rollback, hence freeze window and go/no-go hash gate before traffic resumes).
5. Post-cutover: PostgreSQL is system of record; SQLite file retained immutable for acceptance period (§8.6), then archived.

### 8.6 Phase 4C.5 — Acceptance & decommission planning
- Independent acceptance: full 240-test suite against PostgreSQL in staging; PITR restore drill (§7); performance comparison vs. Phase 4B.2 baselines (POST p50/p95/p99 ≈ 6/10/94 ms).
- Only after acceptance: plan (separately reviewed) SQLite manager retirement. Until then it stays in tree, selectable by env, as rollback path.

---

## 9. Connection Pooling & Concurrency (Requirement 11)

- **Pool:** one `pg.Pool` per process. Sizing: `max = max_connections_budget / app_instances`, default starting point 10–20, `idleTimeoutMillis` 30 s, `connectionTimeoutMillis` 5 s, `statement_timeout` set (e.g. 30 s) so hung flush fails as 500 rather than stalling boundary mutex. All env-tunable (`DATABASE_POOL_MAX`, …).
- **Per-mutation checkout:** write-through flush checks out exactly one client for transaction — pool exhaustion surfaces as flush latency/error → 500 (never silent success). Pool saturation metric/log line mandatory in implementation (frozen release has no metrics; adding read-only observability in-scope for 4C.1).
- **Concurrent workflow operations:** two reviewers approving/reassigning same task in different processes → `SELECT ... FOR UPDATE` on task row (§4.3) serializes transitions; state machine checks (`start` requires `pending`, `complete` requires `in_progress`) re-validated under row lock using *database* row, not just in-memory state — closing race single-process SQLite design could never hit. Correction version assignment (`version = count+1` per target) gains same protection via `UNIQUE(document_id, target_id, version)` constraint + retry-on-conflict inside transaction.
- **RLS context** set per checked-out client transaction (`set_config(..., true)`) — never `SET` at session scope on pooled connection (would leak across requests).

---

## 10. Migration Map (SQLite → PostgreSQL)

| SQLite (Phase 4B.2) | PostgreSQL (Phase 4C) | Transform |
|---------------------|------------------------|-----------|
| `tenants(id, data JSON)` | `tenants` typed columns (§4.1) | Field-wise copy; `document_count`/`active_count` carried over. |
| `documents(id, data JSON)` | `documents` typed + `metadata JSONB`, `tags TEXT[]`, `access_control JSONB` | `data.tenantId→tenant_id`, `data.extractedText→extracted_text` verbatim, etc. `data.versions[]` → `document_versions`; `data.auditTrail[]` → hoisted into `audit_log` (dedup vs `AuditTrail` entries by ID, as `saveAudit` does today). |
| `document_versions(id, document_id, version, data JSON)` | `document_versions` PK `(document_id, version)` | `data.ocrText→ocr_text`; snapshot fields verbatim. |
| `retention_policies(id, data JSON)` | `retention_policies` typed, `conditions JSONB` | Direct. |
| `legal_holds(id, data JSON)` with `documentIds` array-in-JSON | `legal_holds` + `legal_hold_documents` rows | Unpack array → join rows (S9); `tenant_id` from each document (hold may span? domain applies holds per document under its tenant — migration validates single-tenancy per hold, fails loudly otherwise). |
| `review_tasks(id, data JSON)` | `review_tasks` typed; `tenant_id` derived from linked `documents.tenant_id` | Domain `ReviewTask` has no tenant field — derivation mandatory for RLS; orphan tasks (document missing) abort migration with report, never silently dropped (no-loss rule). |
| `review_assignments(task_id, idx, data JSON)` | `review_assignments` + surrogate PK, `seq=idx` | Order-preserving. |
| `review_records(task_id, idx, data JSON)` | `review_records` + surrogate PK, `seq=idx` | Order-preserving. |
| `corrections(id, data JSON)` | `corrections` typed, `tenant_id` derived from document | `versionMap`/`byType` not stored — rebuilt/indexed (§3.4). |
| `audit_log(id, data JSON)` (merged globals + repo auditLog) | `audit_log` typed, append-only | Dedup by ID during migration (same rule as `saveAudit`). `tenant_id` from entry details/document; entries lacking resolvable tenant quarantined to migration report — never dropped silently, never assigned to wrong tenant. |
| `schema_version` | `schema_migrations` ledger (§6) | Version 1 ↔ migration `0001` baseline recorded. |
| PRAGMAs / WAL / `busy_timeout` | `synchronous_commit`, archiving, pooling (§7, §9) | No row transform; operational equivalents. |
| `backupDatabase` file copy | `pg_basebackup` / `pg_dump` / PITR (§7) | Procedural replacement. |

---

## 11. Risk Register

| ID | Risk | Likelihood | Impact | Mitigation (phase) |
|----|------|-----------|--------|--------------------|
| R1 | Async flush (§3.2) subtly breaks "no success before commit" (e.g., handler ends response via `res.end()` bypassing patched `send`, or middleware ordering) | Medium | **Critical** | Ported failure-injection suite must include `res.end` paths (4C.2); boundary patch covers `send`/`json`/`end`; ordering test asserts middleware before routes (4C.1). |
| R2 | In-memory-ahead-of-DB window (§4.3.4) visible under multi-process traffic: process A mutates, flush fails, process B reads stale DB | Medium | High | Delta-replay self-heals on next flush; document as accepted semantics (parity with frozen release); evaluate read-your-writes cache contract in 4C.2 review. |
| R3 | RLS misconfiguration (policy missing on backing table, `BYPASSRLS` role used by app, pooled-connection context leak) leaks cross-tenant data | Low | **Critical** | FORCE RLS + `NOBYPASSRLS` app role + per-transaction `set_config` (§5.1, §9); dedicated adversarial tests in 4C.2 (raw SQL cross-tenant attempts); migration asserts policy existence. |
| R4 | Data migration silently alters/drops rows (orphan tasks, hold spanning tenants, audit entries without tenant, `Set` unpacking bugs) | Medium | **Critical** | Hash/count verification per table (§8.4); quarantine-report-never-drop rule (§10); rehearsal on production-like copy before any cutover approval. |
| R5 | Correction-history mutation via adapter bug overwrites `original_value` | Low | **Critical** | Column-level grants (§5.3); frozen "original OCR never overwritten" test re-run on PostgreSQL; migration hash check on `original_value`. |
| R6 | Cutover rollback after traffic resumes loses post-cutover PostgreSQL mutations (SQLite has no record) | Medium | High | Freeze-window cutover (§8.5); go/no-go hash gate before traffic; rollback decision deadline communicated in runbook. |
| R7 | Performance regression: per-mutation transaction + pool checkout vs. SQLite full-rewrite on small state. (PostgreSQL delta writes should win at scale, but small-state latency may rise from ~6 ms p50) | Medium | Medium | Phase 4C.2 benchmarks vs. 4B.2 baselines (p50 6.4 / p95 9.9 / p99 93.9 ms); pool sizing + `statement_timeout` tuning (§9); acceptance gate in 4C.5. |
| R8 | `node:sqlite` removal changes test ergonomics (no `:memory:` DB; crash-recovery subprocess tests need real server) | High | Low | Disposable per-suite PostgreSQL databases in CI (4C.1); SQLite tests retained until 4C.5 gate. |
| R9 | Schema drift: hand-written SQL in adapter diverges from migration files over time | Medium | Medium | Migrations are schema source of truth; CI applies 0001..HEAD to blank DB and runs full suite (4C.2). |
| R10 | Legal-hold `Set` semantics lost in join-table round-trip (duplicate/missing membership changes delete-protection) | Low | High | Round-trip test: hold apply/release across restart (domain-coverage ported); migration per-hold count verification (§8.4). |
| R11 | Driver/dependency supply-chain (`pg` new dependency) | Low | Medium | Pin version, audit at 4C.1 gate; no ORM (smaller surface). |
| R12 | Operational: running PostgreSQL (backups, PITR, pooling, upgrades) is new operational burden vs. a file | High | Medium | §7 procedures + restore drills as acceptance gates; hosting/managed-service decision required before 4C.4 approval. |

---

## 12. Phased Implementation Plan (summary)

| Phase | Deliverable | Gate |
|-------|------------|------|
| **4C.0** | This assessment (§1–§11) | **Independent review & approval — required before any code** |
| **4C.1** | `pg` scaffolding, `PostgresPersistenceManager` skeleton, env switching, ported CI test runs, pool metrics, prod dev-fallback assertion | Full suite green on PostgreSQL (CI) **and** SQLite; frozen release byte-untouched |
| **4C.2** | Migration `0001` (schema+RLS+grants), async write-through boundary, delta-write adapter, adversarial RLS/concurrency tests, benchmarks | §4.3/§5 acceptance tests pass; perf within agreed band vs. 4B.2 baselines |
| **4C.3** | `migrate-sqlite.js` + verification harness + rehearsal report | Hash/count exactness on rehearsal data; measured cutover duration |
| **4C.4** | Production cutover (maintenance window) per §8.5 runbook | Hash gate + smoke suite; rollback decision point |
| **4C.5** | Independent acceptance: full suite, PITR drill, perf comparison; SQLite retirement plan (separate review) | **Independent acceptance required** before decommission |

**Explicitly out of scope for 4C.0–4C.3:** any change to domain classes, HTTP adapters, auth/RBAC, storage abstraction, OCR pipelines, or API contracts; any destructive schema change; any production data movement.

## 13. Approval Checklist (for reviewers)

- [ ] §2 dependency inventory complete (S1–S10) — anything missed?
- [ ] §4.1 schema covers every field in `types.js`/`models.js` without loss (incl. `change`, `reviewNotes`, `rejections[]`)?
- [ ] §4.3 transaction model matches frozen atomicity semantics; §3.2 async-boundary approach accepted?
- [ ] §5.1 RLS design (FORCE + context + defense-in-depth) meets "no weakening of tenant isolation" restriction?
- [ ] §5.4/§10 raw-OCR and correction-history preservation + hash verification accepted?
- [ ] §7 backup/PITR/DR tiers and §8 migration/rollback windows acceptable, incl. R6 rollback-loss window?
- [ ] Risk register (§11) priorities agreed; hosting decision for PostgreSQL (managed vs. self-hosted) named as 4C.4 precondition?
- [ ] Phase gates (§12) — especially: **no production migration before independent acceptance** (4C.5) — confirmed?

*End of assessment. No implementation has begun. Awaiting review and approval.*
