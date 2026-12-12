# Application structure

How the code is organised, where responsibilities live, and why the
layout looks the way it does. Verified against the tree at the
repository-organisation branch (Dec 2026); no code was moved — the
existing module architecture was documented, not reshaped.

## Entry points

| File | Role |
|---|---|
| `app.js` | **Default entry point** (`npm start`, `package.json:main`). Express app: security/rate-limit middleware, legacy OCR + text routes, mounts the `/api/v1` routers, selects the persistence backend, graceful shutdown. Exports `{ app, runOcr, extractPdfText, getScheduler, buildOcrResponse, preprocessImage }` for tests; only listens when run directly (`require.main === module`). |
| `app.modular.js` | Alternate, non-default entry point (port 5001). Wires the modular pipeline (`src/config/di.js`, profiles, ingestion, engines, `api/v1/controllers/ocrController.js`) and mounts the same `/api/v1` routers. Not referenced by npm scripts or the default `Dockerfile`; kept because `Dockerfile.prod` copies it and its routes/tests exist. |

## `src/` layout

The codebase is organised by **domain module** under `src/modules/`,
not by a routes/controllers/services layer split. Each module owns its
HTTP adapter where one exists. This is the established architecture;
forcing a generic layered layout would have meant rewriting imports
across ~150 files (including path-pinned configuration, see below) for
no behavioural gain. See `docs/decisions/0001-repository-organisation.md`.

| Path | Responsibility |
|---|---|
| `src/arabicPipeline.js`, `src/frenchPipeline.js` | Text pipelines used by the default `app.js` routes: Arabic normalisation/analysis and French normalisation/analysis. Single implementation each — handlers call these instead of duplicating logic. |
| `src/config/` | `di.js` (dependency-injection container for the modular entry point), `profiles.js` (configuration profiles). |
| `src/contracts/contracts.js` | Internal result contracts shared between pipeline stages. |
| `src/middleware/observability/` | Request observability middleware used by modular surfaces. |
| `src/security/` | Authentication, authorisation (RBAC), permissions and security middleware shared by the HTTP adapters. |
| `src/modules/automation/` | Pipelines, executions, triggers, webhooks, OpenAPI document. HTTP surface in `api/routes.js`, mounted at `/api/v1` by `app.js`. |
| `src/modules/document-repository/` | Document records, metadata, versions, storage, search, lifecycle/retention. HTTP surface in `http-adapter.js`. Contains legacy SQL migrations (`migrations/01–04`) frozen per Phase 4C decision D8. |
| `src/modules/review-workstation/` | Review tasks, corrections, audit trail, routing/workflow. HTTP surfaces in `http-adapter.js`. |
| `src/modules/persistence/` | Persistence boundary. `db.js`/`persistence-manager.js`/`write-through.js` = SQLite (production). `postgres/` = opt-in Phase 4C.1 adapter (config, pool, migrate, durable boundary, serialisation, errors). `index.js` = `createPersistenceManager()` factory: PostgreSQL only when explicitly selected (`PERSISTENCE_BACKEND=postgres` + `POSTGRES_ENABLED=true`). |
| `src/modules/ingestion/` | Document ingestion core, format handlers (PDF/image/DOCX/TIFF/ZIP), fingerprinting, quarantine, profiles, source adapters. |
| `src/modules/engines/` | OCR engine adapters behind `ocr-engine-interface.js`: Tesseract.js (default), native Tesseract, PaddleOCR, EasyOCR, commercial. Selection in `factory.js` (`createEngine`) — in code, not via `config/ocr-engines/engines.json` (a reference inventory only). |
| `src/modules/multilingual/` | Modular multilingual library: language/script detection, normalisation, dictionary, confidence, scan recovery. Distinct from the `src/arabicPipeline.js`/`frenchPipeline.js` pipelines used by `app.js`; both are live (the modular pipeline reuses the Arabic helpers). Exercised by `tests/multilingual.test.js`. |
| `src/modules/preprocessing|postprocessing|pipeline|rendering|serialization|structure|validation|classification|confidence|document-intelligence|language|storage/` | Modular OCR stage libraries for the `app.modular.js` pipeline and tests. |
| `src/modules/enterprise/` | Job queue, worker pool, retry/DLQ, idempotency, backpressure, cluster coordination — library components exercised by tests; not a separate worker daemon in the default deployment. |

## Path-pinned locations (do not move casually)

These locations are resolved relative to source files, so moving them
breaks runtime behaviour unless the referencing code is updated:

- `backend/migrations/postgres/0001–0005_*.sql` — resolved by
  `src/modules/persistence/postgres/migrate.js` via
  `../../../../backend/migrations/postgres`.
- `config/ingestion-profiles/` — resolved by
  `src/modules/ingestion/profiles.js` via `../../../config/ingestion-profiles`.
- `views/index.ejs` — served by `app.js` at `/legacy-form` and as the
  no-UI fallback for `/`.
- `uploads/` — multer destination created by `app.js` at runtime
  (contents git-ignored).

## HTTP surface (default entry point)

Registered in `app.js` in this order: `GET /` (SPA), SPA fallback,
`GET /legacy-form`, `GET /api`, `GET /health`, `POST /ocr`,
`POST /ocr/batch`, `POST /text/arabic/normalize|analyze`,
`POST /text/french/normalize|analyze`, then the durability middleware,
then `/api/v1` mounts (automation, document repository, review),
then the error handler. Full contract: `docs/api/README.md`.

## Persistence selection (summary)

Exactly one backend is active (never dual-write): SQLite write-through
is the production default (enabled by `PERSISTENCE_ENABLED=true` or
`DATABASE_PATH`; otherwise in-memory); PostgreSQL is opt-in foundation
code. Detail: `docs/architecture/database.md` and
`docs/phase4c/PHASE4C_1_ARCHITECTURE.md`.
