# Phase 4C.1 — Implementation Plan (Gate 0)

**Baseline:** frozen commit `c3a0c4ccc36b632a2cf6141134e608faee5e5259` (see `PHASE4C_1_BASELINE.md`)
**Branch:** `phase4c/4c1-postgresql-foundation`
**Status:** Gate 0 plan. No production cutover is authorized by this phase. SQLite
remains the production persistence backend; PostgreSQL is opt-in via explicit
configuration and is exercised only against isolated test databases.

This plan is grounded in inspection of the actual repository at the frozen commit.
Where `PHASE4C_ARCHITECTURE.md` (Revised C) or the `REVIEW_PACKAGE_*` extracts
disagree with the code or with the Phase 4C.1 execution order, the execution order
wins and the discrepancy is listed in §13.

---

## 1. Current persistence architecture

Four in-memory domain singletons hold all state; a persistence manager snapshots
them into `node:sqlite` JSON-blob tables. Domain classes have **zero imports**
from the persistence package (verified by grep) — the manager is a clean adapter
boundary, which is what makes a second adapter possible without domain changes.

| Component | File | Role |
|---|---|---|
| Factory | `src/modules/persistence/index.js` | `createPersistenceManager({enabled?, dbPath?, requirePersistence})` → `SQLitePersistenceManager` or `NullPersistenceManager`. Enabled iff `PERSISTENCE_ENABLED=true` or `DATABASE_PATH` set. `PERSISTENCE_REQUIRED=true` fails fast at open. |
| SQLite connection/schema | `src/modules/persistence/db.js` | `DatabaseSync`, WAL + `synchronous=FULL`, `foreign_keys=ON`, `CREATE TABLE IF NOT EXISTS` blob schema, `schema_version` stub (v1, no real migrations) |
| SQLite manager | `src/modules/persistence/persistence-manager.js` | `saveRepository/saveWorkflow/saveCorrections/saveAudit`, `load*`, `saveAll` (single `BEGIN IMMEDIATE` transaction, `saveLock`), `loadAll`. Each `save*` does `DELETE FROM table` + re-`INSERT` of **all** rows (full-state rewrite). |
| Write-through boundary | `src/modules/persistence/write-through.js` | Patches `res.send`/`res.json` for mutation methods; runs synchronous `flush()` before bytes transmit; on failure sends 500 and suppresses the success payload. |
| Composition point | `app.js:516-600` | Creates manager, `loadAll()` at startup into the four singletons, mounts write-through middleware before `/api/v1` routers, `saveAll()` on SIGTERM/SIGINT. |

Domain state shapes (verified in code):

- **`DocumentRepository`** (`repository.js:28-41`): `tenants`, `documents`,
  `folders` (dead — see Baseline D4), `policies`, `legalHolds`, `auditLog[]`
  (never persisted — D5), `searchIndex[]` (derived), `versionIndex`.
  `DocumentRecord` (`types.js:96-122`) carries `tenantId`, raw OCR in
  `extractedText`, embedded `auditTrail[]`, `versions[]` (domain code maintains
  `versionIndex`, not the embedded array). **Version numbering starts at 1**
  (`data.version || 1` in both `DocumentVersion` and `DocumentRecord`); version 0
  is unrepresentable. Empty OCR text is a valid outcome (`updateOcrResult`
  stores `ocrResult.text || ""`).
- **`WorkflowEngine`** (`workflow.js:8-15`): `tasks`, `assignments`, `records`,
  derived `docTasks`/`userTasks`. **`ReviewTask` has no `tenantId`** — tenant is
  only derivable via its document. The review list route currently returns tasks
  across tenants (admitted in-code at `review-workstation/http-adapter.js:78-80`);
  that is a pre-existing domain-route behavior this phase does not change.
- **`CorrectionStore`** (`corrections.js:8-13`): `corrections` (docId → corrId →
  `Correction`), derived `versionMap`/`byType`. `update()` creates a new version
  row and marks the old one `superseded`; `apply()`/`reject()` mutate
  `status`/`resolved`/`appliedTo`/`reason` in place. This dictates the coherent
  correction model in §5/Gate 2: immutable content columns + controlled lifecycle
  columns. Correction `originalValue`/`correctedValue` are untyped (route bodies
  may carry strings, numbers, or objects) — the schema must preserve the JSON type.
- **`AuditTrail`** (`audit.js:9-14`): `entries` (docId → entries[]) +
  `globalEntries[]`; entries carry `documentId` but **no tenantId** — tenant is
  derivable via the document. Entries without a `documentId` exist in the type
  (workstation logging) and cannot be tenant-assigned without fabrication.

Auth/RBAC (unchanged by this phase): API-key/JWT middleware
(`src/modules/automation/auth.js`) maps API keys to tenants and sets
`req.tenantId = apiKeys[apiKey]` (or JWT `tenantId`, else `"default"`). RBAC is
deny-by-default (`src/security/middleware.js`). Known pre-existing issue:
`POST /documents` falls back to `req.body.tenantId`
(`document-repository/http-adapter.js:170`), letting a caller name an arbitrary
tenant when `req.tenantId` is unset; with auth guards mounted `req.tenantId` is
normally set from the key. The PostgreSQL boundary derives tenant **only** from
the authenticated request context at flush time and never trusts a body tenant
for its transaction context (§7).

## 2. Existing write and response lifecycle

1. Route handler mutates a singleton synchronously (e.g. `registerDocument`).
2. Handler calls `res.json(...)` / `res.send(...)`.
3. The patched send first runs `flush()` → `pm.saveAll(...)` — one SQLite
   transaction rewriting all four subsystems. Node single-threadedness +
   synchronous driver ⇒ no interleaving; success bytes cannot precede COMMIT.
4. On flush failure: 500, success payload suppressed. **But** the in-memory
   mutation is *not* rolled back in the frozen design — it remains and the next
   successful flush (full rewrite) silently persists it. This is precisely what
   execution-order Gate 4 STOP conditions 5–6 prohibit for PostgreSQL.
5. `res.end()`/`res.write()` bypass the patch entirely (D7).
6. Routes defined in `app.js` *before* the durability middleware (`/ocr`,
   `/ocr/batch`, `/text/*`) and `app.modular.js` (which wires no persistence at
   all) are outside the boundary; automation routes (`/pipelines`, `/execute`,
   `/webhooks/*`) mutate their own registries, which neither SQLite nor this
   phase persist. These are pre-existing scope facts, restated honestly in §12.

## 3. Exact adapter integration points

| Point | Change in this phase |
|---|---|
| `src/modules/persistence/index.js` | Add explicit backend selection (§11). SQLite/`Null` behavior byte-identical when PostgreSQL is not explicitly selected. |
| New `src/modules/persistence/postgres/` | `config.js` (env parsing/redaction), `pool.js` (pool + error classification), `migrate.js` (versioned runner), `pg-persistence-manager.js` (tenant-slice adapter), `serialize.js`/`snapshot.js` (state ↔ rows, snapshot/restore), `durable-boundary.js` (Gate 4 Express boundary). |
| `app.js` (persistence init ~516–553, shutdown ~573–600 only) | PG-gated branches: async init + readiness, PostgreSQL boundary instead of SQLite write-through, async graceful shutdown. SQLite path unchanged. |
| `backend/migrations/postgres/*.sql` | New versioned migrations (execution order §6 path). Legacy `src/modules/document-repository/migrations/` untouched (D8). |
| `package.json` / lockfile | Add pinned `pg` driver (Gate 1). No other dependency changes. |
| `.env.example`, `.github/workflows/ci.yml`, `.gitignore` | Document PG variables; provision PostgreSQL service in CI; ignore local DB artifacts. |

Explicitly **not** changed: domain classes (`DocumentRepository`,
`WorkflowEngine`, `CorrectionStore`, `AuditTrail`, all `types`/`models`), HTTP
adapters/routes, auth/RBAC, storage abstraction, SQLite manager/`db.js`/
`write-through.js`, legacy migrations, `app.modular.js`.

## 4. Proposed PostgreSQL connection topology

- One `pg.Pool` per process in the serving process, connecting as **`ocr_app`**
  (`NOBYPASSRLS`, non-owner). Migrations run as **`ocr_migrator`** (schema owner)
  via a separate CLI process/connection string. **`ocr_backup`** is defined for
  `pg_dump`/base backup with only the needed privileges. Roles are created by a
  bootstrap SQL script run once as superuser (`scripts/postgres-bootstrap-roles.sql`);
  the app process never creates roles.
- Serving process startup hydration: enumerate tenant IDs through a
  `SECURITY DEFINER` function granted only to `ocr_app` (returns IDs only), then
  load each tenant slice in its own transaction with transaction-local tenant
  context into the singletons — the same end state as SQLite `loadAll`, without
  any bypass role in the serving process (§7).
- **Topology limitation (L1):** the singleton design supports one serving
  process, exactly like the frozen SQLite design (single-writer file). A second
  serving process would hold stale memory; the adapter detects this fail-safe
  via optimistic entity-version checks at flush (§8) — conflict ⇒ rollback +
  tenant reload + 409 — never silent overwrite. Multi-replica serving requires a
  later authorized phase (no process-local mutex is ever claimed as cross-process
  control).

## 5. Transaction boundaries

- **One logical mutation = one PostgreSQL transaction for exactly one tenant**,
  containing: the tenant slice upserts (tenants/documents/versions/folders/
  policies/holds+memberships/tasks/assignments/records/corrections/lifecycle
  updates/audit inserts) **and** the idempotency `operations` row. Cross-domain
  atomicity within the tenant is preserved (the SQLite `saveAll` analog);
  cross-tenant atomicity is explicitly **not** claimed.
- A request whose diff touches **more than one tenant is rejected before COMMIT**
  (500 + memory restore, §10) — prohibited rather than partially committed
  (execution order §9.1 allows this explicit choice).
- Shutdown flush (no request context) persists dirty tenants **sequentially,
  one transaction each**, and returns a per-tenant result object; partial
  completion is reported as failure, never as ambiguous success. Normal request
  flow always flushes per-request, so shutdown normally has nothing dirty.
- `READ COMMITTED` (server default) + explicit row locks / optimistic checks
  (§8). `SET LOCAL statement_timeout` and `set_config('app.tenant_id', …, true)`
  are established inside the transaction.

## 6. Tenant context lifecycle

1. Authentication (existing middleware) sets `req.tenantId` from the API key/JWT —
   this phase adds no auth logic and never derives tenant from request body.
2. At response-flush time the boundary reads the authenticated tenant from the
   request and verifies it matches the tenant(s) touched by the mutation diff.
3. The flush transaction begins, then `SELECT set_config('app.tenant_id', $1, true)`
   (transaction-local). Pooled connections therefore cannot leak context:
   `SET LOCAL` semantics die with the transaction. FORCE RLS on every
   tenant-owned table denies all rows when context is absent (fail closed).
4. Defense in depth: every adapter statement also carries explicit
   `WHERE tenant_id = $1` predicates.

## 7. Concurrency strategy

- **In-process:** an async mutex serializes PostgreSQL-mode mutation requests
  from snapshot capture until flush/restore completes, making snapshot–restore
  safe (single-threaded interleavings at `await` points are excluded).
- **Cross-process (fail-safe):** documents and review tasks carry the domain
  `version` plus enforcement in the flush transaction — the adapter re-reads the
  current database row (`SELECT … FOR UPDATE`) for changed entities and compares
  the persisted version with the snapshot base version. Mismatch ⇒ rollback,
  restore snapshot, reload the tenant slice from the database, respond 409.
  Correction versions are protected by `UNIQUE(tenant_id, document_id, target_id, version)`
  (conflict ⇒ rollback + restore + reload + 409; never silent renumbering after
  an uncertain outcome). Legal-hold membership is protected by PK + composite FKs.
- No claim is made that the process-local mutex replaces database concurrency.

## 8. Idempotency strategy

- Client supplies optional `Idempotency-Key` header (server-generated operation
  IDs alone are *not* idempotency — Revised C §1.2/§3 contradicts execution
  order §8.3 and is not followed here).
- Persisted `operations` table: PK `(tenant_id, operation_key)`; columns
  `actor_id`, `request_fingerprint` (SHA-256 over method + path + canonical
  body), `status` (`committed` — inserted in the same transaction as the
  mutation, so presence ⇒ committed), `response_status`, `response_body`,
  `created_at`, retained indefinitely in this phase (retention policy review is
  a later-phase decision, documented in the durability doc).
- Reused key + same fingerprint + same actor ⇒ stored response replayed, handler
  mutation discarded via snapshot restore, database untouched. Reused key with
  different fingerprint or actor ⇒ 409. Retry after **ambiguous commit** is
  resolved by querying `operations` before any re-execution is acknowledged.
- COMMIT is **never blindly retried** (§9).

## 9. Failure recovery behavior

- Disconnect/timeout **before** COMMIT outcome is known ⇒ ambiguous: query
  `operations` by key on a fresh connection. Committed ⇒ success may be
  reconciled (memory already holds the mutation; verify slice hash matches
  snapshot state, then send). Not committed ⇒ restore snapshot, 500.
  Undeterminable ⇒ restore snapshot, 500; client retries with the same key.
- Definite failure (constraint, FK, timeout, serialization) ⇒ rollback, restore
  pre-request snapshot (§10), generic 500 without internal details.
- Process crash: COMMIT-before-crash is durable; crash-before-COMMIT loses only
  the in-flight mutation (client retries with its idempotency key). Startup
  hydration reloads committed state (Gate 5 restart test).
- Connection error during COMMIT is classified distinctly from statement errors
  (see Gate 1 error taxonomy) and routed to the ambiguous path above.

## 10. In-memory consistency (Gate 4 mechanism)

Chosen strategy: **snapshot and reliably restore** (execution order §8.4).

- Before the handler runs (PostgreSQL mutation requests only), the boundary
  deep-serializes the four singletons (the same plain-object shapes the SQLite
  loader rehydrates from, including `Set` materialization for legal holds).
- On flush failure/conflict/ambiguity-not-committed: singletons are cleared and
  rehydrated from the snapshot, with **all derived indexes rebuilt**
  (`searchIndex`, `versionIndex`, `docTasks`, `userTasks`, `versionMap`,
  `byType` — fixing Baseline D2/D3/D4-class loss in the PostgreSQL loader).
  A later request can therefore never persist a rejected mutation.
- On success nothing is restored; memory and database agree by construction
  (single transaction, single tenant).

Snapshot cost is O(state) per mutation — the same order as the frozen full
rewrite, acceptable for a foundation phase; delta-detection for *writes* (§5)
still applies. Recorded as a known performance characteristic (§12/L4).

## 11. SQLite compatibility strategy

- Backend selection is explicit and fail-closed:
  1. `opts.backend` / `PERSISTENCE_BACKEND=postgres|sqlite|null` if set;
  2. else `POSTGRES_ENABLED=true` ⇒ postgres;
  3. else legacy behavior (`PERSISTENCE_ENABLED`/`DATABASE_PATH` ⇒ SQLite, else Null).
- `PERSISTENCE_BACKEND=postgres` without `POSTGRES_ENABLED=true`, or with a
  missing/invalid `DATABASE_URL`, **throws at startup** (never falls back to
  SQLite — no dual-write path can exist because exactly one manager instance is
  constructed and the other adapter is never opened).
- `DATABASE_URL` alone never selects PostgreSQL. PostgreSQL is never the
  production default in this phase; production continues on SQLite.
- SQLite code paths, schema, and tests remain untouched; 240/240 must stay green.

## 12. Testing strategy & known architectural limitations

Testing (details in `PHASE4C_1_TEST_REPORT.md` as gates complete): disposable
per-suite PostgreSQL databases provisioned by a test harness
(`tests/helpers/postgres-test-env.js`); migration idempotency/checksum drift;
schema integrity (cross-tenant FKs, version rules, correction immutability,
legal hold, audit append-only); RLS as `ocr_app` (missing/malformed/mismatched
context, pool reuse, join/subquery/prepared paths); real-HTTP durability
(response-only-after-commit, direct `res.end`/`res.write`/`writeHead` cannot
bypass, forced failure ⇒ 500 + no success payload + no memory leak into later
persistence, disconnect, ambiguous commit, idempotent retry, reused-key
conflict, concurrent update conflicts); adapter round-trips incl. restart;
SQLite-rehearsal migration with hash/count verification; recovery (outage,
backend termination mid-transaction, subprocess kill after commit); benchmarks
vs. the 240-test SQLite baseline methodology.

Known limitations (honest, deferred — not hidden):

- **L1** Single serving process (§4). Multi-replica needs reload/notify protocol.
- **L2** `ReviewTask`, `RetentionPolicy`, `LegalHold`, `AuditTrail` entries lack
  `tenantId` in the domain. Adapter derives tenant via linked documents;
  policies/holds are persisted per-tenant when referenced/membered (duplicated
  definition rows per tenant; load merges hold memberships). Unreferenced
  policies/holds and document-less audit entries cannot be tenant-assigned in
  PostgreSQL mode and fail closed rather than being silently dropped or
  mis-filed (domain `tenantId` addition requires separate authorization).
- **L3** `POST /documents` body-tenant fallback (pre-existing route behavior,
  §1) — PostgreSQL flush uses the authenticated tenant and rejects mismatches;
  the route itself is not rewritten in this phase.
- **L4** O(state) snapshot per PostgreSQL mutation (foundation-phase cost).
- **L5** Automation registries and legacy `/ocr` routes remain outside the
  durability boundary exactly as in Phase 4B.2; no coverage is claimed for them.
- **L6** `app.modular.js` wires no persistence today; PostgreSQL is not added
  there in this phase.
- **L7** PITR/backup are documented procedures; only restore-to-scratch from a
  logical dump is rehearsed (no WAL archiving is configured in this phase).

## 13. Discrepancies: Revised C architecture vs. repository and execution order

| # | Revised C claim | Reality / execution order | Resolution in this plan |
|---|---|---|---|
| X1 | In-memory state "NOT rolled back" on failure; delta-replay self-heals (§3.2/§4.3.4) | Execution order Gate 4 STOP 6 forbids failed mutations lingering in memory | **Rejected.** Snapshot–restore (§10). |
| X2 | `res.writableEnded` = disconnect proof; `headersSent` skip-flush "escape hatch" (§3.2) | Execution order §8 forbids both | **Rejected.** All response methods gated (§12 tests); disconnect handled via close events + ambiguous-commit reconciliation. |
| X3 | Operation IDs request-scoped, "not stored in database" (DESIGNS §1.2/§3) | Execution order §8.3 requires persisted server-validated operation records | **Rejected.** `operations` table (§8). |
| X4 | Per-tenant `saveAll` partial commits reported in result object (§6) | Execution order §8.1/§9.1: no ambiguous success; multi-tenant requests must be explicitly prohibited or protocolized | Single-tenant request transactions only; multi-tenant diff rejected pre-commit (§5). Shutdown flush is sequential + explicitly reported. |
| X5 | `setval(MAX(seq)+N)` audit block allocation (BLOCKER_RESPONSE 4) | Execution order §6.5 forbids `MAX(seq)+1` allocation | Plain `nextval` default; documented allocation-order semantics (§5 schema). |
| X6 | `loadWorkflow`/`loadCorrections` rebuild derived indexes (§1.2) | False for frozen SQLite (Baseline D2/D3) | PostgreSQL loader rebuilds all derived indexes; SQLite untouched. |
| X7 | Factory gains `PERSISTENCE_BACKEND`/`DATABASE_URL` auto-selection (§3.1) | Execution order §5.2: URL alone must not select PostgreSQL | Explicit fail-closed selection (§11). |
| X8 | `ocr_mig` process restores global singletons at startup (§5.2/DESIGNS §2) | Execution order §9 forbids privileged role as serving-process global authority | App-role per-tenant hydration via definer function (§4/§6); migrator used only by migration/backup tooling. |
| X9 | Rollback to SQLite after cutover by unsetting env (§8.5) | Execution order §10: SQLite is not an honest post-cutover rollback target | No cutover in this phase; rollback honesty stated in recovery doc. |
| X10 | Schema tables keyed by `id` alone; FK `ON DELETE CASCADE` from documents (DDL pkg) | Execution order §6.1/§6.4 requires composite `(tenant_id,id)` keys and forbids cascades destroying held/history/audit data | Composite PKs/FKs; `RESTRICT` on parents of history/audit/versions/corrections (§5 schema docs). |
| X11 | "240-test suite pins … `crypto.randomUUID()` fallback kept" (§1.4/S10) | `crypto` is not imported (Baseline D6) | Adapter imports explicitly; SQLite untouched. |
| X12 | `CREATE INDEX CONCURRENTLY` inside migration transactions (§6) | Impossible inside a transaction block | Plain indexes inside transactional migrations (small foundation schema); concurrent rebuilds are an ops procedure, documented. |

## 14. Files expected to change

New: `backend/migrations/postgres/0001–0005_*.sql` (+ gated `.down.sql`),
`src/modules/persistence/postgres/{config,pool,migrate,pg-persistence-manager,serialize,durable-boundary}.js`,
`scripts/postgres-bootstrap-roles.sql`, `scripts/postgres-migrate.js`,
`scripts/postgres-migrate-sqlite.js`, `scripts/postgres-bench.js`,
`tests/helpers/postgres-test-env.js`, `tests/postgres-*.test.js`,
`docs/phase4c/*.md` (9 files).

Modified (surgical): `package.json`+lock (`pg`), `src/modules/persistence/index.js`
(factory branch), `app.js` (PG-gated init/shutdown/boundary only), `.env.example`,
`.github/workflows/ci.yml` (PostgreSQL service), `.gitignore` (DB artifacts).

Untouched: all domain classes/routes/auth, SQLite persistence files, legacy
migrations, `app.modular.js`, frozen commit history.

## Gate 0 exit criteria

Baseline verified ✓ · domain interfaces inspected ✓ · integration points
identified ✓ · no destructive operations proposed ✓ · plan documented ✓ ·
240/240 baseline recorded ✓. Proceeding to Gate 1.
