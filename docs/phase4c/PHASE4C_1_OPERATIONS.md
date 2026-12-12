# Phase 4C.1 — Operations Runbook (PostgreSQL foundation)

Scope: how to bootstrap, migrate, run, back up, and restore the optional
PostgreSQL backend. Production still runs SQLite in this phase; nothing
here authorizes a production cutover.

## 1. One-time role bootstrap (superuser)

```sql
-- as postgres superuser, passwords supplied per-environment:
\i scripts/postgres-bootstrap-roles.sql
-- or: psql -v app_pw=... -v migrator_pw=... -v backup_pw=... -f scripts/postgres-bootstrap-roles.sql
```

Creates `ocr_app` (serving, `NOBYPASSRLS`, non-owner), `ocr_migrator`
(schema owner), `ocr_backup`. Idempotent; never run with test passwords
outside a disposable cluster.

## 2. Create the database and apply migrations (as migrator)

```bash
createdb -O ocr_migrator multilingual_ocr   # or CREATE DATABASE ... OWNER ocr_migrator
DATABASE_URL_MIGRATOR=postgres://ocr_migrator:<pw>@<host>:5432/multilingual_ocr \
  node scripts/postgres-migrate.js
node scripts/postgres-migrate.js --status-only   # inspect ledger
```

The runner applies `0001`–`0005` transactionally, records checksums, and
refuses to proceed on drift or unknown applied versions.

## 3. Runtime configuration (serving process as ocr_app)

```bash
POSTGRES_ENABLED=true
DATABASE_URL=postgres://ocr_app:<pw>@<host>:5432/multilingual_ocr
# optional: POSTGRES_POOL_MAX, timeouts, POSTGRES_APPLICATION_NAME
# optional: PERSISTENCE_REQUIRED=true  # exit(1) if PG init fails
node app.js
```

`DATABASE_URL` alone never enables PostgreSQL. Initialization is async;
the durable boundary serves 500s until `persistenceReadyPromise` resolves,
and fails closed (409/500 with snapshot restore) rather than accepting
mutations it cannot persist.

## 4. Backup (logical, rehearsed in Gate 6)

```bash
pg_dump -Fc -f multilingual_ocr.dump \
  --dbname=postgres://ocr_backup:<pw>@<host>:5432/multilingual_ocr
sha256sum multilingual_ocr.dump > multilingual_ocr.dump.sha256
```

## 5. Restore drill (to scratch — never over a live database blindly)

```bash
createdb -O ocr_migrator multilingual_ocr_restored
pg_restore --no-owner \
  --dbname=postgres://ocr_migrator:<pw>@<host>:5432/multilingual_ocr_restored \
  multilingual_ocr.dump
# verify: run the app/tests against the restored database, compare counts.
```

Gate 6 (`tests/postgres-migration-rehearsal.test.js`) rehearses exactly
this: dump → fresh database → `pg_restore --no-owner` → full adapter
reload with count/content assertions.

## 6. Point-in-time recovery

Documented procedure only in this phase (L7): no WAL archiving is
configured. A PITR deployment requires `wal_level=replica`, an archive
command/target, and a base-backup schedule — intentionally out of scope
for the foundation phase. Logical dumps are the rehearsed recovery path.

## 7. Rollback honesty (X9)

There is **no** post-cutover rollback to SQLite by unsetting env vars:
once PostgreSQL holds writes, SQLite is stale and cannot honestly resume.
Rollback within this foundation phase is trivial only because PostgreSQL
is never the production store — disable the opt-in and SQLite state (never
touched) continues. Any future cutover needs its own reverse-migration
plan; see `PHASE4C_1_MIGRATION_REHEARSAL.md`.
