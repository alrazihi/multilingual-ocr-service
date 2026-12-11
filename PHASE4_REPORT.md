# PHASE 4 Report — Authentication, RBAC & SQLite Persistence (Hardened)

## Summary

Phase 4.1 implements production-grade authentication/RBAC (Phase 4A), durable
SQLite persistence (Phase 4B), and hardens the persistence layer (Phase 4B.1)
while preserving all existing interfaces. Final test result: **187/187 pass**

---

## Phase 4A — Authentication & RBAC (Completed)

### Changes

1. **API Key Authentication** (`src/security/auth.js`)
   - `API_KEYS` environment variable required in production (comma-separated)
   - `ALLOW_DEV_AUTH_FALLBACK=true` enables dev fallback key `dev-key-123`
   - JWT Bearer token support (optional)

2. **RBAC Permissions** (`src/security/permissions.js`)
   - Document permissions: `doc:read`, `doc:write`, `doc:delete`, `doc:download`, `doc:metadata`
   - Review permissions: `review:read`, `review:assign`, `review:edit`, `review:approve`, `review:reject`
   - Admin permissions: `admin:*`

3. **Route Guards** (`src/security/middleware.js`)
   - `createSharedAuthMiddleware()` — validates API key/JWT, attaches `req.user`, `req.tenantId`
   - `rbacMiddleware()` — checks role membership, denies by default
   - `requirePerm(perm)` — per-route permission enforcement

4. **Route Mounting** (`app.js`)
   - Document Repository routes mounted under `/api/v1`
   - Review Workstation routes mounted under `/api/v1`
   - Route ordering fixed: `/documents/stats` before `/documents/:id`, same for review-tasks

5. **Approve/Reject Consistency**
   - `approve()` transitions `PENDING` → `APPROVED`
   - `reject()` transitions `PENDING`/`IN_PROGRESS` → `REJECTED` (requires reason)

6. **Tests** (`tests/auth-rbac.test.js`)
   - 14 new tests covering 401/403 responses, route ordering, permission denial

---

## Phase 4B — SQLite Durable Persistence (Completed)

### Changes

1. **Schema & Migrations** (`src/modules/persistence/db.js`)
   - 10 tables: tenants, documents, document_versions, retention_policies, legal_holds,
     review_tasks, review_assignments, review_records, corrections, audit_log
   - `schema_version` table tracks schema version (currently 1)
   - `CREATE TABLE IF NOT EXISTS` — idempotent on startup

2. **Persistence Manager** (`src/modules/persistence/persistence-manager.js`)
   - `SQLitePersistenceManager` — serializes domain singletons to SQLite
   - `saveAll({ repository, workflow, correctionStore, auditTrail })` — snapshot
   - `loadAll({ repository, workflow, correctionStore, auditTrail })` — rehydrate
   - Preserves domain class constructors so methods work after reload
   - Save lock prevents overlapping `saveAll` calls
   - Record validation before rehydration (id/data presence, JSON parseability)

---

## Phase 4B.1 — Hardening (Completed)

### Changes

1. **Atomic persistence**
   - `saveAll` wraps all components in a single `BEGIN IMMEDIATE` / `COMMIT` transaction
   - Any component failure triggers `ROLLBACK` — no partial state
   - Tested: forced component failure leaves state unchanged

2. **Crash and restart safety**
   - `PRAGMA journal_mode = WAL` (write-ahead logging)
   - `PRAGMA synchronous = FULL` (maximum durability)
   - `PRAGMA busy_timeout = 5000` (lock contention handling)
   - `PRAGMA foreign_keys = ON` (FK enforcement)
   - Schema versioned and checked on every open

3. **Concurrency**
   - Save lock (`this.saveLock`) rejects overlapping `saveAll` calls
   - SQLite WAL mode + busy_timeout for cross-connection concurrency
   - Writes during a snapshot are not blocked; the snapshot is a coherent single transaction

4. **Startup lifecycle**
   - `createPersistenceManager({ requirePersistence: true })` opens the DB immediately and throws if it cannot be opened
   - `PERSISTENCE_REQUIRED=true` makes app startup fail hard
   - Disabled mode uses `NullPersistenceManager` (no-op, no side effects)

5. **Database integrity and migrations**
   - `schema_version` table; version checked on open; migration function available for future schema changes
   - `backupDatabase`, `healthCheck`, `databaseExists` utilities exported
   - Corrupt persisted records detected via JSON validation on rehydration

6. **Tenant isolation and audit integrity**
   - Tenant identifiers survive serialization; application-level tenant filtering preserved
   - Audit IDs use `crypto.randomUUID()` — unique across rapid events and restarts
   - Audit entries populate both the per-document map and `globalEntries` on load (matching `AuditTrail.log()` behavior)
   - Original OCR results and correction history preserved (data stored as JSON, re-instantiated via domain constructors)

### New tests

- `tests/hardening-persistence.test.js` — 13 tests covering:
  - Atomic rollback on component failure
  - Crash/restart safety (close/reopen)
  - Multiple consecutive restarts (5 cycles)
  - Repeated saves integrity
  - Overlapping save lock rejection
  - Startup failure (directory as DB path)
  - Schema version detection
  - Corrupt record handling
  - Tenant isolation after restart
  - Audit ID uniqueness
  - NullPersistenceManager no-op
  - Production requirePersistence with valid DB
  - Production requirePersistence failure path

### Documentation updates

- `DATABASE.md` — guarantees, limitations, backup/restore procedures
- `SECURITY.md` — data protection notes for SQLite file permissions
- `PHASE4_REPORT.md` — this report

---

## Test Results

| Suite | Tests | Pass | Fail |
|-------|-------|------|------|
| Authentication & RBAC | 14 | 14 | 0 |
| Automation Platform | 10 | 10 | 0 |
| Document Intelligence | 8 | 8 | 0 |
| Enterprise Document Repository | 15 | 15 | 0 |
| Enterprise Ingestion | 28 | 28 | 0 |
| Multilingual Subsystem | 7 | 7 | 0 |
| Phase 3 Verification | 34 | 34 | 0 |
| OCR Service Regression | 22 | 22 | 0 |
| Review Workstation | 15 | 15 | 0 |
| OCR Service | 1 | 1 | 0 |
| UI Store | 3 | 3 | 0 |
| Screen Module Exports | 4 | 4 | 0 |
| SQLite Persistence (unit) | 8 | 8 | 0 |
| SQLite Persistence (e2e) | 5 | 5 | 0 |
| Persistence Hardening | 13 | 13 | 0 |
| **Total** | **187** | **187** | **0** |

---

## API Reference

All existing endpoints unchanged. See `API_REFERENCE.md` for the full contract.

### Environment Variables

| Variable | Default | Description |
|----------|---------|-------------|
| `PORT` | `5000` | HTTP port |
| `API_KEYS` | *(required)* | Comma-separated API keys (e.g., `key1,key2`) |
| `ALLOW_DEV_AUTH_FALLBACK` | `false` | Allow dev key `dev-key-123` |
| `PERSISTENCE_ENABLED` | `false` | Enable SQLite persistence |
| `DATABASE_PATH` | `:memory:` | SQLite file path |
| `PERSISTENCE_REQUIRED` | `false` | Fail startup if persistence cannot be enabled |
| `CORS_ORIGINS` | `localhost:3000,localhost:5000` | CORS origins |

---

## Backwards Compatibility

- **Zero breaking changes** to public APIs
- All tests pass without modification
- In-memory mode is default (no SQLite dependency unless enabled)
- Storage abstraction preserved (`LocalStorageBackend` → S3-compatible)

---

## Next Steps (Phase 5+)

- [ ] Multi-process safety (file locking or PostgreSQL backend)
- [ ] Automated schema migration framework
- [ ] Prometheus metrics export for persistence health
- [ ] Backup/restore CLI tooling
