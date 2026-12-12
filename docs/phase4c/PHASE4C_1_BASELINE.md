# Phase 4C.1 — Baseline Record (Gate 0)

**Recorded:** 2026-12-11 (local inspection, pre-implementation)
**Repository:** `C:\gitproject\multilingual-ocr-service`
**Instruction baseline:** Phase 4B.2 frozen commit `c3a0c4ccc36b632a2cf6141134e608faee5e5259`

## 1. Git verification (executed, not assumed)

| Check | Result |
|---|---|
| `git rev-parse HEAD` | `c3a0c4ccc36b632a2cf6141134e608faee5e5259` — **exactly the frozen commit** |
| Frozen commit exists | `git cat-file -t` → `commit`; subject `Phase 4B.2 Durability Hardening and Production Verification`, 2026-12-11 22:30:49 +0100 |
| Tracked working tree | Clean. `git diff <frozen>..HEAD` empty |
| Branch at inspection start | `main` tracking `origin/main` at the frozen commit |
| Remote | `origin https://github.com/alrazihi/multilingual-ocr-service.git` |
| Other branches | `feature/image-format-validation` (unrelated, untouched); `origin/add-license-1` (untouched) |
| Implementation branch created | `phase4c/4c1-postgresql-foundation` from frozen HEAD via `git switch -c` |

### Working-tree discrepancy (recorded, not destructive)

Eight **untracked** files are present at the repository root. They are the Phase 4C
review inputs named in the execution order §4 and were **preserved untracked** (not
deleted, not committed as part of baseline):

- `PHASE4C_ARCHITECTURE.md` (Revised C assessment)
- `REVIEW_PACKAGE_DDL.md`, `REVIEW_PACKAGE_DESIGNS.md`, `REVIEW_PACKAGE_RISKS.md`
- `REVIEW_PACKAGE_BLOCKER_RESPONSE.md`, `REVIEW_PACKAGE_INDEX.md`
- `REVIEW_PACKAGE_CHECKLIST.md`, `REVIEW_PACKAGE_CHANGELOG.md`

No tracked file was modified before Gate 0 inspection. No database files exist in
the repository tree (verified: no `*.db`/`*.sqlite*` outside `node_modules`).

## 2. Runtime / tooling baseline

| Tool | Version |
|---|---|
| Node.js | v24.14.0 (`node:sqlite` available — SQLite adapter depends on it) |
| npm | 11.9.0 |
| PostgreSQL server (local, for isolated tests only) | 16.14, service `postgresql-x64-16` **Running**, accepting connections on 5432 |
| `psql` client | 16.14 |
| Docker | **Not available** on this host (`docker` not recognized) — isolated PostgreSQL test databases are provisioned on the local PostgreSQL 16 cluster instead; CI uses a service container |
| `pg` npm driver | **Not installed** (Gate 1 adds it; `scripts/run-migrations.js` currently requires it and is therefore broken — see §5) |

No production credentials were used. `DATABASE_URL` / `POSTGRES_ENABLED` are **not
set** in the environment. All PostgreSQL use in this phase is against disposable,
locally-created test databases only.

## 3. Existing test baseline (executed)

```
npm test   (node --test tests/*.test.js, 20 test files)
→ tests 240 · suites 69 · pass 240 · fail 0 · skipped 0 · duration ~25.8 s
```

This **matches** the historical Phase 4B.2 baseline of 240/240 cited in the
execution order §12. There is no baseline drift to explain.

CI at baseline (`.github/workflows/ci.yml`): single job, `ubuntu-latest`,
Node 20, `npm install && npm test`. No PostgreSQL service exists yet.

## 4. Production behavior frozen by this baseline

- Default persistence with no env configuration: `NullPersistenceManager`
  (in-memory only). SQLite is enabled only when `PERSISTENCE_ENABLED=true` or
  `DATABASE_PATH` is set (`src/modules/persistence/index.js:20-22`).
- PostgreSQL must **not** become default merely because `DATABASE_URL` exists
  (execution order §5.2). The plan (§11 of the implementation plan) preserves this.

## 5. Pre-existing defects found during Gate 0 inspection (frozen code, unchanged)

These were verified empirically with throwaway in-memory reproductions. They are
**not fixed in the SQLite adapter** (frozen); the PostgreSQL adapter is designed
to avoid them and the differences are documented in the implementation plan.

| # | Defect | Evidence |
|---|---|---|
| D1 | `LegalHold.documentIds` is a `Set`; `JSON.stringify` produces `{}`, and rehydrating `new LegalHold({documentIds:{}})` throws `object is not iterable`. Any persisted legal hold therefore breaks `loadRepository` on restart. | Reproduced in §Gate 0 session against `types.js:209` + SQLite JSON blob |
| D2 | `loadCorrections` does not clear the store and does not rebuild `versionMap`/`byType`; after restart `getByTarget`/`getByType`/`getLatest` return empty. | Reproduced (`persistence-manager.js:283-297`) |
| D3 | `loadWorkflow` does not rebuild derived indexes `docTasks`/`userTasks`; after restart `getTasksByDocument`/`getTasksByUser` return empty. | Reproduced (`persistence-manager.js:223-261`) |
| D4 | `folders` map is never persisted by the SQLite manager and is otherwise unused anywhere in `src/` (only its declaration matches). | `grep '\.folders'` → single hit (declaration) |
| D5 | `DocumentRepository.auditLog` (global entries) is never persisted; only `AuditTrail` entries and per-document `auditTrail[]` embedded in document JSON survive. | `persistence-manager.js:301-349` |
| D6 | `saveAudit` uses bare `crypto.randomUUID()` without importing `crypto` (`persistence-manager.js:308`); works on Node ≥19 only via the global. Fragile, not currently failing. | Code inspection; reproduced as non-failing on Node 24 |
| D7 | SQLite write-through patches only `res.send`/`res.json` (`write-through.js`). Direct `res.end()`/`res.write()` bypass durability in SQLite mode. Pre-existing; Gate 4 requires the PostgreSQL boundary to cover all response methods. | `write-through.js:33-72` |
| D8 | Legacy `src/modules/document-repository/migrations/01-schema.sql`…`04-*.sql` and `scripts/run-migrations.js` reference the missing `pg` driver, use `CREATE TABLE IF NOT EXISTS` without version validation, simple (non-composite) tenant FKs, `ON DELETE CASCADE` from tenants, and `01-schema.sql` references `retention_policies` before creating it. Frozen and untouched; the new versioned migrations live separately under `backend/migrations/postgres/`. | File inspection |

## 6. Gate 0 exit statement

Baseline verified: HEAD is the frozen commit, tracked tree clean, 240/240 tests
passing, domain/persistence/routes/auth inspected (see implementation plan).
No destructive operations proposed. Proceeding to Gate 1 only with the design
constraints recorded in `PHASE4C_1_IMPLEMENTATION_PLAN.md`.
