# Phase 4C.1 — Known Limitations and Pre-existing Defects

Honest limits of the foundation phase. Nothing below is hidden; each item
either fails closed, is classified in reports, or is covered by a test
asserting the limitation itself.

## Architectural limitations (L1–L7)

- **L1 — Single serving process.** PostgreSQL mutations are serialized by
  an in-process async mutex; optimistic `row_version` checks catch a
  second writer only as conflicts (409), never as silent overwrites.
  Multi-replica serving needs a reload/notify protocol (future phase).
- **L2 — Missing domain `tenantId`.** `ReviewTask`, `RetentionPolicy`,
  `LegalHold`, and audit entries have no `tenantId` in the frozen domain.
  The adapter attributes them via linked documents. Unreferenced
  policies/holds and document-less audit entries cannot be
  tenant-assigned and fail closed / are classified in migration reports,
  never silently dropped. A domain `tenantId` addition needs separate
  authorization.
- **L3 — Body-tenant fallback.** `POST /documents` falls back to a body
  tenant at `src/modules/document-repository/http-adapter.js:170`
  (pre-existing route behavior, unchanged). The PostgreSQL flush uses the
  authenticated tenant and rejects mismatches; the route is not rewritten
  in this phase.
- **L4 — O(state) snapshot per mutation.** Every PostgreSQL mutation
  snapshots and diffs the full singleton state (foundation cost; measured
  in `PHASE4C_1_TEST_REPORT.md`). Correctness first; incremental diffing
  is future work.
- **L5 — Outside the durability boundary.** Automation registries and
  legacy `/ocr` routes remain outside the boundary exactly as in Phase
  4B.2. No durability coverage is claimed for them in either backend.
- **L6 — `app.modular.js`** wires no persistence today; PostgreSQL support
  is not added there in this phase.
- **L7 — No PITR.** Only logical dump/restore-to-scratch is rehearsed
  (Gate 6). WAL archiving/base backups are documented procedures, not
  configured infrastructure.

## Pre-existing SQLite/domain defects (D1–D8) — frozen, unfixed here

The SQLite pathway and domain classes are intentionally untouched in this
phase. Disposition under PostgreSQL is noted for each:

- **D1** `LegalHold.documentIds` (a `Set`) serializes to `{}` in SQLite
  JSON; SQLite reload throws "object is not iterable". PostgreSQL stores
  membership relationally (`legal_hold_documents`) and round-trips Sets;
  migration of legacy SQLite holds loses membership (classified, Gate 6).
- **D2** SQLite `loadCorrections` does not rebuild `versionMap`/`byType`.
  PostgreSQL restore rebuilds both (Gate 5/6 tests).
- **D3** SQLite `loadWorkflow` does not rebuild `docTasks`/`userTasks`.
  PostgreSQL restore rebuilds both (Gate 5/6 tests).
- **D4** `folders` are never persisted by the SQLite manager. PostgreSQL
  persists folders relationally; legacy SQLite sources have none to migrate.
- **D5** `DocumentRepository.auditLog` is never persisted by the SQLite
  manager. PostgreSQL treats per-document audit as canonical; the
  repository-level log remains memory-only by domain design.
- **D6** SQLite `saveAudit` references global `crypto` without import
  (works on Node ≥19 globals; adapter imports explicitly).
- **D7** SQLite write-through patches only `res.send`/`res.json` — direct
  `res.end`/`res.write` bypass durability. The PostgreSQL boundary gates
  all five methods (Gate 4 tests). SQLite behavior unchanged.
- **D8** Legacy `src/modules/document-repository/migrations/01-schema.sql`
  and `scripts/run-migrations.js` are frozen (historically required absent
  `pg`, non-composite FKs, cascades, ordering defects). The new versioned
  migrations under `backend/migrations/postgres/` supersede them for the
  PostgreSQL path; the legacy files are not executed.

## Revised-C discrepancies (X1–X12)

Rejected architecture proposals are recorded in the implementation plan
(§13 of `PHASE4C_1_IMPLEMENTATION_PLAN.md`): no-rollback delta replay
(X1), disconnect/escape-hatch shortcuts (X2), unpersisted operation ids
(X3), partial-commit success reporting (X4), `MAX(seq)+N` allocation (X5),
index-rebuild claims about frozen loaders (X6), `DATABASE_URL`
auto-selection (X7), migrator-as-server hydration (X8), unset-env rollback
(X9), id-only keys/cascades (X10), implicit crypto (X11), and
`CREATE INDEX CONCURRENTLY` inside transactional migrations (X12).
