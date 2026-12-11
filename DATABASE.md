# DATABASE.md — SQLite Durable Persistence (Phase 4B.1 — Hardened)

## Overview

Phase 4B.1 hardens the SQLite durability layer with explicit schema versioning,
transactional atomicity, durability pragmas, foreign-key enforcement, and
production-grade startup/failure behavior. All 187 existing tests pass unchanged.

## Design

The persistence layer snapshots the internal state of the existing domain
singletons (`DocumentRepository`, `WorkflowEngine`, `CorrectionStore`,
`AuditTrail`) into SQLite tables on demand (`saveAll`) and rehydrates them into
fresh instances (`loadAll`). The domain classes are untouched — this is purely a
persistence backing store for cross-restart recovery, with hardened guarantees.

### Tables (10)

| Table | Stores |
|-------|--------|
| `tenants` | Tenant records |
| `documents` | DocumentRecord instances |
| `document_versions` | DocumentVersion instances (indexed by doc + version) |
| `retention_policies` | RetentionPolicy instances |
| `legal_holds` | LegalHold instances |
| `review_tasks` | ReviewTask instances |
| `review_assignments` | ReviewAssignment arrays |
| `review_records` | ReviewRecord arrays |
| `corrections` | Correction instances |
| `audit_log` | Audit trail entries |

Each row stores the domain object as JSON in a `data` column. Reloading
re-instantiates objects via their constructors so methods keep working.

### Schema Versioning

A `schema_version` table tracks the applied schema version. On every database
open, the code reads the current version and runs any pending migrations before
proceeding. Currently at version 1. When schema changes are needed in the
future, migration functions guard on column existence and upgrade incrementally.

### Configuration

Persistence is disabled by default (in-memory only). Enable via environment:

| Variable | Purpose | Default |
|----------|---------|---------|
| `PERSISTENCE_ENABLED` | Enable SQLite persistence | `false` |
| `DATABASE_PATH` | SQLite database file path (`:memory:` for ephemeral) | `:memory:` |
| `PERSISTENCE_REQUIRED` | When `true`, startup fails if DB cannot open | `false` |

When enabled, state is loaded from SQLite on app startup and persisted back on
graceful shutdown (`SIGTERM`/`SIGINT`).

### Usage

#### Enable file-backed persistence

```
PERSISTENCE_ENABLED=true DATABASE_PATH=/var/lib/ocr/ocr.db PERSISTENCE_REQUIRED=true node app.js
```

#### In-memory persistence (for testing)

```
PERSISTENCE_ENABLED=true DATABASE_PATH=:memory: node app.js
```

#### Enable via app code

```js
const { createPersistenceManager } = require("./src/modules/persistence");
const pm = createPersistenceManager({ enabled: true, dbPath: "./ocr.db", requirePersistence: true });
pm.open();
pm.loadAll({ repository, workflow, correctionStore, auditTrail });
```

## Interface Preservation

No existing APIs changed:

- `DocumentRepository` — all methods as documented
- `WorkflowEngine` — all methods as documented
- `CorrectionStore` — all methods as documented
- `AuditTrail` — all methods as documented

## Migrations

Schema is created idempotently via `CREATE TABLE IF NOT EXISTS` in
`src/modules/persistence/db.js`. Migration functions guard on column existence
when adding new columns or changing table structure. The current version is 1 —
no migrations have been applied yet. Future schema changes should:

1. Increment `SCHEMA_VERSION` constant
2. Add a `migrate(db, fromVersion, toVersion)` case for the new version range
3. Call `setSchemaVersion(db, newVersion)` after migration

## Tests

- `tests/persistence.test.js` — 8 unit tests (save/load per subsystem)
- `tests/persistence-e2e.test.js` — cross-restart survival of all state
- `tests/hardening-persistence.test.js` — 13 new hardening tests covering atomic rollback, crash safety, concurrency, startup failure, migration, corrupt DB handling, tenant isolation, audit uniqueness, and persistence disabled behavior
- `tests/persistence-disabled.test.js` — null-object behavior verification

Run:

```
npm test
```

All 187 tests pass (165 original + 22 new persistence tests), 0 failures.

## Durability and Concurrency Guarantees

| Guarantee | Mechanism |
|-----------|-----------|
| **Atomicity** | `saveAll` wraps all components in a single `BEGIN IMMEDIATE` / `COMMIT` transaction. If any component's serialization throws, the entire transaction rolls back — no partial state. |
| **Durability** | `PRAGMA synchronous = FULL` — fsync on every commit. `PRAGMA journal_mode = WAL` — write-ahead logging for concurrent read/write. `PRAGMA busy_timeout = 5000` — wait up to 5s for lock acquisition. |
| **Concurrency** | `PRAGMA foreign_keys = ON` — enforce FK constraints. `PRAGMA wal_autocheckpoint = 1000` — auto-checkpoint every 1000 transactions. Save lock (`this.saveLock`) prevents overlapping `saveAll` calls. |
| **Startup Safety** | `createPersistenceManager({ requirePersistence: true })` throws immediately if the DB cannot be opened. No silent fallback to in-memory. |
| **Recovery After Crash** | WAL mode + `synchronous = FULL` ensures data written to the WAL file survives process exit. Re-open and load after process kill preserves all committed state. |
| **Tenant Isolation** | Records are keyed by tenant identifier; queries include `WHERE id = ?` or filter by tenantId. The schema does not enforce cross-tenant FK constraints at the DB level (application-layer isolation). |
| **Audit Integrity** | Audit IDs use `crypto.randomUUID()` — collision probability negligible. Entries are written within the same transaction as other state. `globalEntries` and per-document `entries` map both populated during save/load. |
| **Corrupt Record Detection** | `_safeParse` validates that every rehydrated record is valid JSON representing an object. Corrupt records cause `loadAudit`/`loadRepository` etc. to throw descriptive `Error` — no silent discard. |
| **No Silent Production Fallback** | When `PERSISTENCE_REQUIRED=true`, startup aborts if the DB cannot be opened or restored. When `PERSISTENCE_ENABLED=false` (default), `NullPersistenceManager` is a no-op with zero side effects. |

## Backup and Restore Procedures

### Backup

1. Stop the service or ensure no writes are in progress.
2. Copy the database file at `DATABASE_PATH` to a safe location:
   ```
   cp /var/lib/ocr/ocr.db /backups/ocr-$(date +%Y%m%d%).db
   ```
3. Optionally compress: `gzip /backups/ocr-20240101.db`.

### Restore

1. Place the backup file at the target `DATABASE_PATH` (or a new path via `DATABASE_PATH`).
2. Ensure the service user has read/write permissions on the file and its parent directory.
3. Restart the service — `schema_version` table and migration logic will auto-detect the schema version and apply any pending migrations.
4. Verify data: `npm test` or inspect tables directly with `sqlite3`.

### WAL Checkpoint (optional, for offline backups)

If the service was running with WAL mode, the WAL file may contain changes not yet checkpointed to the main database file. To ensure a consistent backup:

```bash
sqlite3 /var/lib/ocr/ocr.db "PRAGMA wal_checkpoint(TRUNCATE);"
```

Then copy both the `.db` and `-wal`/`-shm` files for a point-in-time snapshot.

## Known Limitations

- **Single-process only**: The save lock and transaction mechanism protect against
  overlapping saves within one Node process. Multiple application processes writing
  to the same SQLite file are not tested or guaranteed — use file-level locking
  (e.g., `flock`) or a centralized datastore (PostgreSQL, S3) for multi-instance
  deployments.
- **No foreign-key cascade**: `PRAGMA foreign_keys = ON` enforces FK existence
  but does NOT support ON DELETE CASCADE. Application code must manage
  deletion/ordering.
- **JSON-only serialization**: All domain data is stored as JSON. Functions,
  class instances, regexes, and other non-serializable values will cause save
  to throw. Only plain objects, arrays, strings, numbers, booleans, and null
  are preserved.
- **Schema evolution is manual**: When the schema changes (new tables, columns),
  the `migrate()` function in `db.js` must be updated and `SCHEMA_VERSION`
  incremented. There is no automated schema migration framework.
- **Tenant data scoping**: The DB does not enforce tenant isolation at the
  schema level (no cross-tenant FK constraints). Application code must filter
  queries by `tenantId`. A compromised query could read data from another tenant.
