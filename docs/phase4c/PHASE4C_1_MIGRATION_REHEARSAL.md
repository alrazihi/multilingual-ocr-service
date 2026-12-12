# Phase 4C.1 — SQLite → PostgreSQL Migration Rehearsal

Tool: `scripts/postgres-migrate-sqlite.js` (Gate 6).
This is a **rehearsal** against a generated disposable database
(`ocr_migrate_<pid>_<rand>`); it is not a production cutover and never
touches the source file or an existing database.

## Procedure

1. Stop/quiesce the application (a live WAL copy can tear).
2. Copy the SQLite trio (`<db>`, `<db>-wal`, `<db>-shm`) to a scratch dir;
   record byte counts + SHA-256 per copied file. The source is never opened.
3. Open only the copy: `PRAGMA quick_check` must be `ok` and
   `schema_version` must equal `1`, else refuse.
4. Read all id+JSON tables (`tenants`, `documents`, `document_versions`,
   `retention_policies`, `legal_holds`, `review_tasks`,
   `review_assignments`, `review_records`, `corrections`, `audit_log`)
   into the adapter plain-state shape and restore into fresh singletons
   through the unchanged domain constructors.
5. Provision the target database (owner `ocr_migrator`), apply migrations
   `0001`–`0005`, persist via `PostgresPersistenceManager.saveAll`.
6. Reload through a fresh manager + fresh singletons (restart simulation).
7. Verify per-collection counts and canonical SHA-256 hashes (dates
   normalized; per-document embedded versions/audit excluded — they are
   compared as their own collections), plus raw PostgreSQL table counts.
8. Write a JSON report and a `<report>.sha256` sidecar covering the exact
   report bytes. Drop the target database unless `--keep-db`.

```bash
node scripts/postgres-migrate-sqlite.js --sqlite <path-to.db> \
  [--admin-url <url>] [--report <path>] [--copy-dir <dir>] [--keep-db]
# exit 0 = PASS / PASS_WITH_KNOWN_DEFECTS, 2 = FAIL, 1 = error
```

## Known-defect handling (classified, never silent)

- **D1** — `LegalHold.documentIds` is a `Set`; SQLite JSON stored it as
  `{}`. Membership is irrecoverable from the source: normalized to `[]`
  with a warning. A hold with no member documents has no tenant
  attribution and is not persisted (mismatch classified `D1/L2`).
- **D4** — folders are never persisted by the SQLite manager; none migrate.
- **D5** — `DocumentRepository.auditLog` is never persisted by SQLite.
- **L1** — audit entries without `documentId` cannot be tenant-attributed;
  classified mismatch when present.
- **L2** — retention policies not referenced by any document cannot be
  tenant-attributed; classified mismatch when present.

## Verified result (Gate 6 test, seeded domain state)

Seeded through the unchanged domain classes and saved via the frozen
SQLite manager (1 tenant, 2 documents, 1 version, referenced + orphan
policies, 1 legal hold, 1 correction, 1 task with assignment/record,
document audit + one unattributable audit):

- `tenants/documents/versions/tasks/assignments/records/corrections`:
  counts **and** canonical hashes equal after the PostgreSQL round-trip.
- Only `holds`, `policies`, `auditEntries` differ — each exactly the
  classified D1/L2/L1 cases above → result `PASS_WITH_KNOWN_DEFECTS`.
- Source file SHA-256 unchanged before/after (copy-only access proven).
- Restart reload from the kept migrated database returns the document
  with verbatim extracted text, correction, task, and rebuilt indexes.
- `pg_dump -Fc` → `pg_restore --no-owner` into a fresh database reloads
  identical counts/content (see `PHASE4C_1_OPERATIONS.md` §5).
- CLI end-to-end smoke (2 documents): `PASS`, exit 0, sidecar verifies.

Test evidence: `tests/postgres-migration-rehearsal.test.js` (5/5).
