# multilingual-ocr-service

[![CI](https://github.com/alrazihi/multilingual-ocr-service/actions/workflows/ci.yml/badge.svg)](https://github.com/alrazihi/multilingual-ocr-service/actions/workflows/ci.yml)
[![License: PolyForm Noncommercial 1.0.0](https://img.shields.io/badge/License-PolyForm%20Noncommercial%201.0.0-blue.svg)](LICENSE)

A multilingual OCR and document-processing service (English, Arabic,
French) built with Node.js, Express, Tesseract.js and Sharp. It combines
OCR extraction, Arabic/French text analysis, a multi-tenant document
repository with versioning and review workflows, and a small automation
layer (pipelines, executions, webhooks).

**Status:** release candidate. Phase 4C.1 adds an opt-in PostgreSQL
persistence foundation (migrations, row-level security, durable HTTP
boundary) alongside the existing SQLite persistence. **SQLite remains
the production backend; PostgreSQL is not the production backend.**
See [Current maturity and limitations](#current-maturity-and-limitations).

> **License:** first-party code is licensed under the PolyForm
> Noncommercial License 1.0.0 — **commercial use is prohibited**.
> See [License](#license) below and `docs/legal/LICENSING.md`.

## Capabilities

- **Multilingual OCR** — English (`eng`), Arabic (`ara`), French (`fra`),
  including combinations such as `eng+ara+fra`.
- **Image preprocessing** with Sharp (grayscale/normalization pipeline)
  before OCR; PDF text extraction with pdf-parse.
- **Batch OCR** — up to 10 files per request.
- **Arabic and French text endpoints** — normalization and analysis
  (`/text/arabic/*`, `/text/french/*`).
- **Document repository** — multi-tenant documents with metadata, tags,
  versions, retention policies, legal holds, access control, and search.
- **Review workstation** — review tasks, assignments, records,
  corrections with approval/rejection lifecycle.
- **Automation** — pipelines, executions, webhook registration/delivery,
  and an OpenAPI document at `/api/v1/openapi.json`.
- **Web UI** — static enterprise UI served from `public/ui`.

## OCR and processing architecture

```
upload (multer) -> Sharp preprocessing -> Tesseract.js (WASM, eng/ara/fra)
                                      -> extracted text + confidence + words
PDF upload      -> pdf-parse page text extraction
text/arabic|french -> dedicated normalization/analysis pipelines
```

No native Tesseract binary is required; `tesseract.js` runs in-process.
Language data (`*.traineddata`) is provided by the tesseract.js
distribution at runtime (a local `eng.traineddata` cache may be present
and is git-ignored).

## Persistence

### SQLite (production backend)

- Enabled by setting `DATABASE_PATH` (or `PERSISTENCE_ENABLED=true`):
  the write-through layer flushes domain state to SQLite on every
  mutation through the durable write-through boundary.
- Without `DATABASE_PATH`, persistence stays in-memory.

### PostgreSQL (Phase 4C.1 foundation — opt-in, not production)

- Selected **explicitly only**: `POSTGRES_ENABLED=true` (plus a valid
  `DATABASE_URL` as `ocr_app`), or `PERSISTENCE_BACKEND=postgres`.
  `DATABASE_URL` alone never selects PostgreSQL, and there is no
  dual-write or silent fallback.
- Versioned, checksummed migrations (`backend/migrations/postgres/`),
  composite `(tenant_id, id)` keys, FORCE row-level security, a
  commit-before-bytes durable HTTP boundary, persisted idempotency
  (`Idempotency-Key`), and optimistic concurrency.
- Single serving process assumption (see limitations).
- Full design: [`docs/phase4c/PHASE4C_1_ARCHITECTURE.md`](docs/phase4c/PHASE4C_1_ARCHITECTURE.md),
  [`docs/phase4c/PHASE4C_1_SCHEMA.md`](docs/phase4c/PHASE4C_1_SCHEMA.md),
  operations runbook [`docs/phase4c/PHASE4C_1_OPERATIONS.md`](docs/phase4c/PHASE4C_1_OPERATIONS.md).

## Tenant isolation and security

- Authentication: `x-api-key` header (`API_KEYS`, comma-separated) or
  `Authorization: Bearer <JWT>` (`OAUTH_SECRET`). API keys are required
  outside local development fallback.
- Deny-by-default RBAC: `admin`, `approver`, `reviewer`, `reader`.
- Helmet headers, CORS restricted to `CORS_ORIGINS`, express-rate-limit
  upload/text limiters.
- PostgreSQL mode adds database-enforced isolation: the serving role
  (`ocr_app`, `NOBYPASSRLS`) cannot bypass FORCE RLS policies; tenant
  context is transaction-local and every query is also explicitly
  tenant-predicated. See [`SECURITY.md`](SECURITY.md).

## Installation

Prerequisites: **Node.js 24** (the codebase uses `node:sqlite`) and npm.
For PostgreSQL mode and its tests: a PostgreSQL 16 server.

```bash
npm ci
```

## Development setup

```bash
cp .env.example .env   # then edit values
API_KEYS=dev-key npm run dev    # node --watch app.js
# or: npm start                 # node app.js
```

For durable SQLite across restarts, set `DATABASE_PATH` to a file, e.g.
`DATABASE_PATH=./data/ocr.db`.

## Environment configuration

See [`.env.example`](.env.example) for the full annotated list. Key
variables:

| Variable | Purpose |
|---|---|
| `PORT` | HTTP port (default `5000`) |
| `API_KEYS` | Comma-separated API keys (required in production) |
| `OAUTH_SECRET` | JWT signing secret |
| `CORS_ORIGINS` | Allowed CORS origins |
| `DATABASE_PATH` | SQLite file path; enables durable SQLite persistence |
| `PERSISTENCE_REQUIRED` | Exit at startup if persistence cannot initialize |
| `POSTGRES_ENABLED` | `true` to select PostgreSQL (opt-in) |
| `DATABASE_URL` | `ocr_app` connection string (never selects PG alone) |
| `DATABASE_URL_MIGRATOR` | `ocr_migrator` connection string for migrations |
| `PHASE4C_TEST_ADMIN_URL` | Test harness admin URL (tests only) |

## API overview

Authenticated API access uses `x-api-key: <key>` or a Bearer JWT.
Full details: [`API_REFERENCE.md`](API_REFERENCE.md).

| Area | Endpoints |
|---|---|
| Health | `GET /health`, `GET /api` |
| OCR | `POST /ocr`, `POST /ocr/batch` (≤10 files) |
| Text | `POST /text/arabic/normalize`, `POST /text/arabic/analyze`, `POST /text/french/normalize`, `POST /text/french/analyze` |
| Documents | `GET/POST /api/v1/documents`, `GET /api/v1/documents/:id`, `GET/PATCH /api/v1/documents/:id/metadata`, `GET /api/v1/documents/:id/content`, `GET /api/v1/documents/:id/versions`, `DELETE /api/v1/documents/:id`, `POST /api/v1/documents/:id/verify`, `POST /api/v1/documents/:id/correct`, `GET /api/v1/documents/stats` |
| Review | `GET/POST /api/v1/review-tasks`, `GET/PATCH /api/v1/review-tasks/:id`, `POST /api/v1/review-tasks/:id/approve`, `POST /api/v1/review-tasks/:id/reject`, `GET /api/v1/review-tasks/stats` |
| Automation | `POST/GET /api/v1/pipelines`, `DELETE /api/v1/pipelines/:id`, `POST /api/v1/execute`, `GET /api/v1/executions[/:id]`, `POST /api/v1/webhooks/register`, `GET /api/v1/webhooks/endpoints[/:id/deliveries]`, `POST /api/v1/webhooks/emit`, `GET /api/v1/openapi.json` |

### Examples

OCR a single image:

```bash
curl -F "file=@image.png" -F "lang=eng" http://localhost:5000/ocr
```

```json
{
  "text": "Extracted text...",
  "language": "eng",
  "confidence": 92.5,
  "words": 145
}
```

Create a document (authenticated):

```bash
curl -X POST http://localhost:5000/api/v1/documents \
  -H "x-api-key: $API_KEYS" -H "Content-Type: application/json" \
  -d '{"title":"Invoice 1","docType":"invoice","extractedText":"...","metadata":{}}'
# 201 -> { "document": { "id": "...", "title": "Invoice 1", ... } } (abbreviated)
```

Health check:

```bash
curl http://localhost:5000/health
```

## Database setup

SQLite (production): set `DATABASE_PATH` (see above) — the schema is
created automatically on startup.

PostgreSQL (foundation/opt-in):

```bash
# 1. Create roles once, as a superuser (see docs/phase4c/PHASE4C_1_OPERATIONS.md)
psql -v app_pw=... -v migrator_pw=... -v backup_pw=... \
  -f scripts/postgres-bootstrap-roles.sql
# 2. Create the database owned by ocr_migrator, then migrate:
DATABASE_URL_MIGRATOR=postgres://ocr_migrator:<pw>@<host>:5432/<db> \
  node scripts/postgres-migrate.js
# 3. Enable in the serving process:
POSTGRES_ENABLED=true DATABASE_URL=postgres://ocr_app:<pw>@<host>:5432/<db> npm start
```

## Migration commands

```bash
node scripts/postgres-migrate.js                 # apply pending migrations
node scripts/postgres-migrate.js --status-only   # show ledger status
node scripts/postgres-migrate-sqlite.js --sqlite <path.db> [--keep-db] [--report <path>]
                                               # SQLite -> PostgreSQL rehearsal (disposable target DB)
node scripts/postgres-bench.js [--docs N] [--iterations N]
                                               # PostgreSQL adapter benchmark (disposable DB)
```

The SQLite rehearsal never modifies the source database and targets a
freshly created throwaway database. Details:
[`docs/phase4c/PHASE4C_1_MIGRATION_REHEARSAL.md`](docs/phase4c/PHASE4C_1_MIGRATION_REHEARSAL.md).

## Tests

```bash
npm test    # node --test tests/*.test.js  (326 tests at Phase 4C.1)
```

PostgreSQL suites provision disposable `ocr_test_*` databases against
`PHASE4C_TEST_ADMIN_URL` (default `postgres://postgres@127.0.0.1:5432/postgres`)
and drop them afterwards. When PostgreSQL is unreachable they **skip
explicitly** (code/migration errors still fail). CI runs them against a
PostgreSQL 16 service. See
[`docs/phase4c/PHASE4C_1_TEST_REPORT.md`](docs/phase4c/PHASE4C_1_TEST_REPORT.md).

## Docker

```bash
docker build -t multilingual-ocr-service .
docker run -p 5000:5000 -e API_KEYS=<key> multilingual-ocr-service
```

`docker-compose.prod.yml` is also provided for production-style deployment
(see [`DEPLOYMENT_GUIDE.md`](DEPLOYMENT_GUIDE.md)).

## Documentation

- Architecture: [`ARCHITECTURE.md`](ARCHITECTURE.md),
  [`docs/phase4c/PHASE4C_1_ARCHITECTURE.md`](docs/phase4c/PHASE4C_1_ARCHITECTURE.md)
- Database: [`DATABASE.md`](DATABASE.md),
  [`docs/phase4c/PHASE4C_1_SCHEMA.md`](docs/phase4c/PHASE4C_1_SCHEMA.md)
- API: [`API_REFERENCE.md`](API_REFERENCE.md)
- Deployment/operations: [`DEPLOYMENT_GUIDE.md`](DEPLOYMENT_GUIDE.md),
  [`OPERATIONS_GUIDE.md`](OPERATIONS_GUIDE.md),
  [`DISASTER_RECOVERY.md`](DISASTER_RECOVERY.md),
  [`docs/phase4c/PHASE4C_1_OPERATIONS.md`](docs/phase4c/PHASE4C_1_OPERATIONS.md)
- Security: [`SECURITY.md`](SECURITY.md),
  [`SECURITY_GUIDE.md`](SECURITY_GUIDE.md),
  [`docs/phase4c/PHASE4C_1_SECURITY.md`](docs/phase4c/PHASE4C_1_SECURITY.md)
- Phase 4C.1 set: [`docs/phase4c/`](docs/phase4c/)
- Licensing: [`docs/legal/LICENSING.md`](docs/legal/LICENSING.md),
  [`docs/legal/THIRD_PARTY_LICENSES.md`](docs/legal/THIRD_PARTY_LICENSES.md)

## Contributing

See [`CONTRIBUTING.md`](CONTRIBUTING.md). By contributing you agree your
contributions are licensed under the project license (PolyForm
Noncommercial 1.0.0) — commercial contributions require prior written
agreement with the copyright holder.

## Security reporting

Please do **not** open a public issue for vulnerabilities. Follow
[`SECURITY.md`](SECURITY.md) (GitHub private vulnerability reporting).

## License

Copyright (c) 2021-2026 Towfik Alrazihi.

First-party code and documentation are licensed under the
**PolyForm Noncommercial License 1.0.0** — see [`LICENSE`](LICENSE).
**Commercial use is prohibited.** Noncommercial use (personal,
research, educational, charitable, public-sector, and similar purposes
as defined in the license) is permitted with attribution.

Third-party components remain under their own licenses (inventory:
[`docs/legal/THIRD_PARTY_LICENSES.md`](docs/legal/THIRD_PARTY_LICENSES.md)).
Copies of this project obtained under the previous MIT License retain
their MIT rights; see [`docs/legal/LICENSING.md`](docs/legal/LICENSING.md).

## Current maturity and limitations

- **Release-candidate maturity.** Phase 4C.1 is a PostgreSQL
  *foundation* on the implementation branch, pending review/merge —
  not a production cutover and not a tagged release.
- **SQLite remains the production persistence backend.** PostgreSQL mode
  is opt-in for evaluation/testing of the foundation.
- PostgreSQL mode assumes a **single serving process** (in-process
  mutex + optimistic concurrency); multi-replica needs a
  reload/notify protocol.
- Known limitations L1–L7 (missing domain `tenantId` on some entities,
  O(state) snapshot per mutation, PITR documented-only, automation
  routes outside the durability boundary, etc.) are listed in
  [`docs/phase4c/PHASE4C_1_KNOWN_LIMITATIONS.md`](docs/phase4c/PHASE4C_1_KNOWN_LIMITATIONS.md).
- No OCR accuracy or performance-superiority claims are made without
  reproducible evidence; see `PERFORMANCE_REPORT.md` for historical
  measurements and their methodology.
