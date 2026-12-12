# Changelog

All notable changes to this project are documented here.
Format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/);
versioning follows [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Fixed

- **OCR execution in the default entry point (`app.js`)** — two
  pre-existing defects fixed with regression tests
  (`tests/ocr-pipeline.test.js`, real HTTP requests):
  image OCR returned HTTP 500 for every language because no
  Tesseract worker was ever registered/created (and the pre-v5
  `addJob(lang, fn)` scheduler signature was used); workers are now
  created lazily per language, cached, serialized per worker, and
  timed out via `OCR_TIMEOUT_MS`. PDF text extraction returned
  empty text because `.text` was read synchronously from the
  Promise returned by `pdf-parse`; `extractPdfText` is now async
  and awaited by both `/ocr` handlers.

### Changed (repository organisation, branch `chore/repository-organisation`)

- Documentation reorganised under `docs/` (`architecture/`, `api/`,
  `development/`, `deployment/`, `security/`, `testing/`, `decisions/`,
  `historical/`, `phase4c/review-package/`); historical phase/security/UI
  reports and the pre-remediation `REVIEW.md` moved to `docs/historical/`
  with `git mv` (history preserved). Brand assets moved
  `assets/` -> `public/assets/`. Dead `public/style.css` removed.
- No runtime, API contract, schema, or environment-variable changes.
  Tooling fixes only: `npm run evaluate` script added (golden-corpus
  harness), `evaluate.yml` artifact step removed (harness writes no file),
  `Dockerfile.prod` no longer copies the git-ignored `eng.traineddata`,
  `docker-compose.prod.yml` build paths corrected and the Prometheus
  service (missing config file) removed; `API_KEYS` is now a required
  compose variable with no default secret.
- Package metadata completed for the first tagged release
  (`v1.1.0-rc.1`): expanded `keywords`, added `repository`, `homepage`
  and `bugs` URLs, `engines.node >=24`, and structured `author`.
  Version remains `1.1.0-rc.1` (release candidate) — not a stable
  release; see the known OCR limitations in `README.md`.


### Changed

- **Rebranding (preparation):** product renamed from
  multilingual-ocr-service to **Sowft DocuCore** (Sowft) —
  "Intelligent Document Processing, From Scanned Pages to Structured
  Information." New logo/social-preview assets, package metadata,
  README and presentation updates on branch `brand/sowft-docucore`.
  No runtime/API/schema/environment changes; the GitHub repository
  rename to `alrazihi/sowft-docucore` is prepared but pending
  credentialed execution (see SOWFT_REBRANDING_REPORT).

## [1.1.0-rc.1] - 2026-12-12

Release candidate for **Phase 4C.1 — PostgreSQL foundation**.
This is **not** a production cutover: SQLite remains the production
persistence backend, and PostgreSQL is opt-in (`POSTGRES_ENABLED=true`
plus a valid `DATABASE_URL`; `DATABASE_URL` alone never selects it).
No production database was migrated by this release.

### Added

- **PostgreSQL persistence foundation** (`src/modules/persistence/postgres/`):
  explicit fail-closed backend selection, classified error taxonomy,
  pooled connections with commit-phase-aware transaction helpers.
- **Versioned migrations** (`backend/migrations/postgres/0001–0005`):
  transactional, checksummed, drift-refusing runner with a
  `schema_migrations` ledger; gated destructive down-migrations.
- **Tenant isolation at the database**: composite `(tenant_id, id)` keys,
  tenant-bound composite FKs with `RESTRICT` on history/audit parents,
  FORCE row-level security for the non-owner serving role `ocr_app`,
  transaction-local tenant context plus explicit tenant predicates,
  SECURITY DEFINER `list_tenant_ids()` startup enumeration.
- **Durable HTTP mutation boundary**: success bytes are released only
  after COMMIT for `send`/`json`/`end`/`write`/`writeHead`; snapshot
  restore + index rebuild on failure/conflict; ambiguous-COMMIT
  reconciliation via persisted operation records (never blind retry).
- **Idempotency**: optional `Idempotency-Key` with SHA-256 request
  fingerprint and hashed actor identity; replay and 409 conflict rules.
- **Concurrency controls**: in-process mutation mutex (single serving
  process), optimistic `row_version` checks with `SELECT … FOR UPDATE`.
- **Immutability guarantees**: document-version and correction-content
  triggers, append-only audit log with sequence allocation.
- **SQLite → PostgreSQL migration rehearsal**
  (`scripts/postgres-migrate-sqlite.js`): trio copy, `schema_version`
  validation, count/hash verification, JSON report + SHA-256 sidecar,
  disposable target databases only.
- **Recovery verification**: restart hydration, `pg_dump`/`pg_restore`
  drill, backend-termination rollback, statement-timeout handling,
  client-disconnect and subprocess-kill-after-commit tests.
- **Benchmark tooling** (`scripts/postgres-bench.js`) and CI PostgreSQL 16
  service running the full suite (326 tests: 240 baseline + 86 new).
- **Migrate CLI** (`scripts/postgres-migrate.js`) and role bootstrap
  (`scripts/postgres-bootstrap-roles.sql`).

### Changed

- **Licensing**: first-party code is now licensed under the
  **PolyForm Noncommercial License 1.0.0** (commercial use prohibited),
  replacing MIT for copies obtained from this change onward. Copies
  obtained under the previous MIT License retain their MIT rights.
  See `docs/legal/LICENSING.md`. Third-party components are unaffected
  and inventoried in `docs/legal/THIRD_PARTY_LICENSES.md`.
- CI: Node.js 24, reproducible `npm ci`, PostgreSQL 16 service.
- Codebase now requires Node.js 24 (uses `node:sqlite`); Docker base
  images updated accordingly.

### Known limitations

- Single serving process assumption for PostgreSQL mode (L1).
- Domain entities without `tenantId` (tasks, policies, holds, some audit
  entries) are attributed via linked documents; unattributable entities
  fail closed (L2).
- O(state) snapshot/diff per PostgreSQL mutation (L4).
- Automation registries and legacy `/ocr` routes remain outside the
  durability boundary, as before (L5).
- PITR is a documented procedure only; logical dump/restore is the
  rehearsed recovery path (L7).
- Full list: `docs/phase4c/PHASE4C_1_KNOWN_LIMITATIONS.md`.

### Migration notes

- No production migration is performed by this release. To evaluate
  PostgreSQL mode locally, follow
  `docs/phase4c/PHASE4C_1_OPERATIONS.md` (bootstrap roles → create
  database → `node scripts/postgres-migrate.js` → enable explicitly).
- The SQLite rehearsal migrates into a generated disposable database
  and drops it by default; use `--keep-db` only for inspection.
