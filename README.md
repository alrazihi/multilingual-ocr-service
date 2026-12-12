<p align="center">
  <img src="public/assets/logo.svg" alt="Sowft DocuCore logo" width="112">
</p>

# Sowft DocuCore

[![CI](https://github.com/alrazihi/multilingual-ocr-service/actions/workflows/ci.yml/badge.svg)](https://github.com/alrazihi/multilingual-ocr-service/actions/workflows/ci.yml)
[![License: PolyForm Noncommercial 1.0.0](https://img.shields.io/badge/License-PolyForm%20Noncommercial%201.0.0-blue.svg)](LICENSE)

**Intelligent Document Processing, From Scanned Pages to Structured Information.**

Sowft DocuCore is a multilingual document intelligence platform for OCR,
document processing, extraction, correction, review and enterprise-grade
persistence. It turns scanned pages and uploaded documents into managed,
versioned, auditable records — with human correction and review built in,
not bolted on.

**Status:** release candidate (`1.1.0-rc.1`). Phase 4C.1 adds an opt-in
PostgreSQL persistence foundation alongside the existing SQLite
persistence. **SQLite remains the production backend; PostgreSQL is not
the production backend.** This rebrand (branch `brand/sowft-docucore`)
does not change any runtime behavior, API contract, schema, or
environment variable.

> **License:** first-party code is licensed under the PolyForm
> Noncommercial License 1.0.0 — **commercial use is prohibited**.
> See [License](#license) and `docs/legal/LICENSING.md`.

## Product overview

DocuCore processes documents end to end: ingestion, OCR/text extraction
in English, Arabic and French, field-level human correction, structured
review with approve/reject lifecycle, immutable version history, audit
trails, and tenant-isolated persistence — exposed through a REST API and
a bundled web workspace.

## Capabilities

Implemented today:

- **Multilingual OCR** — English (`eng`), Arabic (`ara`), French (`fra`),
  including combinations such as `eng+ara+fra`.
- **Arabic, English and French document processing** — OCR plus dedicated
  Arabic/French text normalization and analysis endpoints.
- **Document ingestion** — single and batch upload (up to 10 files),
  PDF text extraction, document registration via API.
- **Text extraction** — OCR text with confidence and word counts;
  PDF page text.
- **Structured field handling** — documents carry metadata, tags and
  `docType` categorization; corrections target named fields
  (e.g. `field_total`) with original-vs-corrected values preserved.
- **Human correction and review** — correction lifecycle
  (create/supersede/apply/reject) and review tasks with assignments,
  notes, and approve/reject states.
- **Immutable document version history** — version snapshots with
  monotonic domain versions; content protected by database triggers in
  PostgreSQL mode.
- **Audit trails** — per-document and global audit entries for
  mutations (who/what/when), append-only in PostgreSQL mode.
- **Retention and legal hold** — retention policies and legal holds
  that block deletion/archival under hold.
- **Tenant-aware persistence** — multi-tenant isolation in both
  backends; database-enforced FORCE row-level security in PostgreSQL mode.
- **PostgreSQL persistence foundation** (Phase 4C.1, opt-in) — versioned
  migrations, durable commit-before-bytes HTTP boundary, persisted
  idempotency, optimistic concurrency. See limitations below.
- **SQLite persistence compatibility** — the existing production
  backend, unchanged: write-through flush on every mutation.
- **API integration** — REST APIs for documents, review, automation
  (pipelines, executions, webhooks) and an OpenAPI document at
  `/api/v1/openapi.json`; bundled web UI.

Planned (not implemented — see [Roadmap](#roadmap)): production
PostgreSQL cutover evaluation, multi-replica PostgreSQL serving,
point-in-time recovery (WAL archiving), incremental diffing to replace
the O(state) snapshot, additional OCR languages.

## Architecture

```mermaid
flowchart LR
    A[Document input<br/>upload · PDF · API] --> B[Preprocessing<br/>Sharp]
    B --> C[OCR processing<br/>Tesseract.js eng/ara/fra]
    B --> D[PDF text extraction<br/>pdf-parse]
    C --> E[Extraction<br/>text · confidence · metadata]
    D --> E
    E --> F[Validation &amp; correction<br/>field-level corrections]
    F --> G[Human review<br/>tasks · approve / reject]
    G --> H[(Persistence<br/>SQLite production<br/>PostgreSQL opt-in)]
    H --> I[API integration<br/>REST · OpenAPI · webhooks · UI]
    J[Arabic / French text pipelines<br/>normalize · analyze] --> E
```

Actual boundaries: preprocessing and OCR run in-process (Tesseract.js
WASM; no native Tesseract binary required). Arabic/French text
pipelines transform plain text before it joins the same extraction
flow. Persistence is behind one selected backend (never dual-write):
SQLite write-through in production, or the Phase 4C.1 PostgreSQL
tenant-slice adapter when explicitly enabled.

## Technology stack

- **Runtime:** Node.js 24, Express 4
- **OCR:** Tesseract.js 5 (WASM), Sharp for image preprocessing
- **Documents:** pdf-parse, pdf-lib, mammoth, multer
- **Persistence:** SQLite (`node:sqlite`, production) · PostgreSQL 16
  via `pg` (opt-in foundation)
- **Security:** helmet, CORS, express-rate-limit, jsonwebtoken (HS256),
  API-key auth, deny-by-default RBAC
- **Automation:** node-cron pipelines, webhooks (ssh2-sftp-client), OpenAPI

No other runtimes or services are required for the core OCR/REST
surface. See `docs/legal/THIRD_PARTY_LICENSES.md` for the full
dependency license inventory.

## Installation and setup

Prerequisites: **Node.js 24** and npm. PostgreSQL 16 is only needed for
PostgreSQL mode and its test suites. Tesseract language data is served
by the tesseract.js distribution at runtime.

Linux / macOS:

```bash
git clone https://github.com/alrazihi/multilingual-ocr-service.git
cd multilingual-ocr-service
npm ci
cp .env.example .env        # edit values; set API_KEYS
npm start                   # or: npm run dev
```

Windows (PowerShell):

```powershell
git clone https://github.com/alrazihi/multilingual-ocr-service.git
Set-Location multilingual-ocr-service
npm ci
Copy-Item .env.example .env # edit values; set API_KEYS
$env:API_KEYS = "dev-key"
npm start                   # or: npm run dev
```

Durable SQLite across restarts: set `DATABASE_PATH` to a file path
(e.g. `./data/ocr.db`). Without it, persistence is in-memory only.

Docker:

```bash
docker build -t sowft-docucore .
docker run -p 5000:5000 -e API_KEYS=<key> sowft-docucore
```

(`docker-compose.prod.yml` plus the multi-stage `Dockerfile.prod` are
also provided; see [`docs/deployment/docker.md`](docs/deployment/docker.md)
for what was corrected during the repository organisation and what remains
unverified. Prefer the simple Dockerfile above for a first run.)

## Configuration

See [`.env.example`](.env.example) for the annotated list. Key variables:

| Variable | Purpose |
|---|---|
| `PORT` | HTTP port (default `5000`) |
| `API_KEYS` | Comma-separated API keys (required for API access) |
| `OAUTH_SECRET` | JWT signing secret |
| `CORS_ORIGINS` | Allowed CORS origins |
| `DATABASE_PATH` | SQLite file path; enables durable SQLite persistence |
| `PERSISTENCE_REQUIRED` | Exit at startup if persistence cannot initialize |
| `POSTGRES_ENABLED` | `true` to select PostgreSQL (opt-in foundation) |
| `DATABASE_URL` | `ocr_app` connection string (never selects PG alone) |
| `DATABASE_URL_MIGRATOR` | `ocr_migrator` connection string for migrations |
| `PHASE4C_TEST_ADMIN_URL` | Test harness admin URL (tests only) |

Backward compatibility note: the `/api` and `/health` responses keep
the `"service": "multilingual-ocr-service"` identifier, and existing
environment variable names, API paths, database names, and table names
are unchanged by this rebrand.

## API

Authenticated access uses `x-api-key: <key>` or a Bearer JWT.
Full details: [`docs/api/README.md`](docs/api/README.md).

| Area | Endpoints |
|---|---|
| Health | `GET /health`, `GET /api` |
| OCR | `POST /ocr`, `POST /ocr/batch` (≤10 files) |
| Text | `POST /text/arabic/normalize`, `POST /text/arabic/analyze`, `POST /text/french/normalize`, `POST /text/french/analyze` |
| Documents | `GET/POST /api/v1/documents`, `GET /api/v1/documents/:id`, `GET/PATCH /api/v1/documents/:id/metadata`, `GET /api/v1/documents/:id/content`, `GET /api/v1/documents/:id/versions`, `DELETE /api/v1/documents/:id`, `POST /api/v1/documents/:id/verify`, `POST /api/v1/documents/:id/correct`, `GET /api/v1/documents/stats` |
| Review | `GET/POST /api/v1/review-tasks`, `GET/PATCH /api/v1/review-tasks/:id`, `POST /api/v1/review-tasks/:id/approve`, `POST /api/v1/review-tasks/:id/reject`, `GET /api/v1/review-tasks/stats` |
| Automation | `POST/GET /api/v1/pipelines`, `DELETE /api/v1/pipelines/:id`, `POST /api/v1/execute`, `GET /api/v1/executions[/:id]`, `POST /api/v1/webhooks/register`, `GET /api/v1/webhooks/endpoints[/:id/deliveries]`, `POST /api/v1/webhooks/emit`, `GET /api/v1/openapi.json` |

Examples:

```bash
curl -F "file=@image.png" -F "lang=eng" http://localhost:5000/ocr
# -> { "text": "...", "language": "eng", "confidence": 92.5, "words": 145 }

curl -X POST http://localhost:5000/api/v1/documents \
  -H "x-api-key: $API_KEYS" -H "Content-Type: application/json" \
  -d '{"title":"Invoice 1","docType":"invoice","extractedText":"...","metadata":{}}'
# 201 -> { "document": { "id": "...", "title": "Invoice 1", ... } } (abbreviated)
```

## Testing

```bash
npm test    # node --test tests/*.test.js — 326 tests at 1.1.0-rc.1
```

- **SQLite suites** run anywhere: regression, persistence, and domain
  tests against the frozen production backend.
- **PostgreSQL suites** provision disposable `ocr_test_*` databases
  against `PHASE4C_TEST_ADMIN_URL`
  (default `postgres://postgres@127.0.0.1:5432/postgres`) and drop them
  afterwards. When PostgreSQL is unreachable they **skip explicitly**;
  code/migration errors still fail. CI runs them against a PostgreSQL
  16 service. Details:
  [`docs/phase4c/PHASE4C_1_TEST_REPORT.md`](docs/phase4c/PHASE4C_1_TEST_REPORT.md).

Database commands (PostgreSQL mode):

```bash
node scripts/postgres-migrate.js                  # apply migrations (as ocr_migrator)
node scripts/postgres-migrate.js --status-only    # ledger status
node scripts/postgres-migrate-sqlite.js --sqlite <path.db>   # rehearsal into a disposable DB
node scripts/postgres-bench.js                    # adapter benchmark (disposable DB)
```

Role bootstrap and full runbook:
[`docs/phase4c/PHASE4C_1_OPERATIONS.md`](docs/phase4c/PHASE4C_1_OPERATIONS.md).

## Benchmarks

Methodology and honest current status are in
[`benchmarks/README.md`](benchmarks/README.md). Short version: a
multilingual golden corpus (English/Arabic/French) and a CER/WER
harness exist, plus an enterprise mock-engine benchmark — but
**`benchmarks/results.json` contains no measured accuracy values**
(all `null`, "Awaiting evaluation run") because no prediction pipeline
is wired yet. No CER/WER percentages are claimed for this project.

## Project structure

```text
app.js                  Default entry point (npm start)
app.modular.js          Alternate modular entry point (non-default)
src/                    arabicPipeline.js, frenchPipeline.js, config/,
                        contracts/, middleware/, security/,
                        modules/ (automation, document-repository,
                        review-workstation, persistence, ingestion,
                        engines, multilingual, enterprise, ...)
views/                  Legacy form (served at /legacy-form)
public/                 ui/ (enterprise workspace), assets/ (brand)
backend/migrations/     PostgreSQL versioned migrations (path-pinned)
config/                 ingestion profiles; ocr-engines reference inventory
benchmarks/             Golden corpus + harnesses (see benchmarks/README.md)
scripts/                Migrations, backup/restore, language packs
tests/                  node:test suites (flat; see docs/testing/)
docs/                   Organised documentation (index: docs/README.md)
.github/                CI + issue/PR templates
```

Detail: [`docs/architecture/application-structure.md`](docs/architecture/application-structure.md).

## Security

- **Authentication:** API keys (`API_KEYS`) or HS256 Bearer JWTs
  (`OAUTH_SECRET`); keys required outside local development fallback.
- **Authorization:** deny-by-default RBAC (`admin`, `approver`,
  `reviewer`, `reader`) enforced by shared middleware.
- **Tenant isolation:** tenant-scoped domain access in SQLite mode;
  in PostgreSQL mode additionally database-enforced FORCE row-level
  security for the non-owner `ocr_app` role, transaction-local tenant
  context, explicit tenant predicates, and composite tenant-bound keys.
- **Auditability:** mutation audit entries (per-document + global),
  immutable version/correction content in PostgreSQL mode, legal-hold
  enforcement.
- Helmet headers, origin-restricted CORS, upload/text rate limiting.

See [`SECURITY.md`](SECURITY.md) for policy and private reporting, and
[`docs/phase4c/PHASE4C_1_SECURITY.md`](docs/phase4c/PHASE4C_1_SECURITY.md)
for the verified PostgreSQL control set.

## Roadmap

Planned — **not implemented**:

- GitHub repository rename to `alrazihi/sowft-docucore` (prepared;
  pending credentialed execution — see branding report).
- Production PostgreSQL cutover evaluation (only after review/merge of
  Phase 4C.1; SQLite remains production until then).
- Multi-replica PostgreSQL serving (reload/notify protocol) and
  point-in-time recovery via WAL archiving.
- Incremental state diffing to replace the O(state) snapshot (L4).
- `tenantId` on domain tasks/policies/holds/audit entries (L2).
- Additional OCR languages beyond English/Arabic/French.

## Documentation

- Architecture: [`docs/architecture/overview.md`](docs/architecture/overview.md),
  [`docs/architecture/application-structure.md`](docs/architecture/application-structure.md),
  [`docs/architecture/ocr-pipeline.md`](docs/architecture/ocr-pipeline.md),
  [`docs/phase4c/`](docs/phase4c/)
- Database: [`docs/architecture/database.md`](docs/architecture/database.md), [`docs/phase4c/PHASE4C_1_SCHEMA.md`](docs/phase4c/PHASE4C_1_SCHEMA.md)
- API: [`docs/api/README.md`](docs/api/README.md)
- Deployment/operations: [`docs/deployment/deployment-guide.md`](docs/deployment/deployment-guide.md), [`docs/deployment/operations-guide.md`](docs/deployment/operations-guide.md), [`docs/deployment/disaster-recovery.md`](docs/deployment/disaster-recovery.md), [`docs/deployment/docker.md`](docs/deployment/docker.md)
- Development/testing/security: [`docs/development/`](docs/development/setup.md),
  [`docs/testing/test-strategy.md`](docs/testing/test-strategy.md),
  [`docs/security/security-model.md`](docs/security/security-model.md)
- Historical reports and reviews: [`docs/historical/`](docs/historical/REVIEW.md)
- Index: [`docs/README.md`](docs/README.md)

## Contributing

See [`CONTRIBUTING.md`](CONTRIBUTING.md) and
[`CODE_OF_CONDUCT.md`](CODE_OF_CONDUCT.md). By contributing you agree
your contributions are licensed under the project license (PolyForm
Noncommercial 1.0.0); commercial contributions require prior written
agreement with the copyright holder.

## Security reporting

Do **not** open a public issue for vulnerabilities — follow
[`SECURITY.md`](SECURITY.md).

## License

Copyright (c) 2021-2026 Towfik Alrazihi.

First-party code and documentation ("Sowft DocuCore", formerly
multilingual-ocr-service) are licensed under the **PolyForm
Noncommercial License 1.0.0** — see [`LICENSE`](LICENSE). **Commercial
use is prohibited.** Noncommercial use as defined in the license
(personal, research, educational, charitable, public-sector and similar
purposes) is permitted with attribution (Required Notice in `LICENSE`).

Commercial licensing enquiries: contact the copyright holder via GitHub
(<https://github.com/alrazihi>) for a separate written license; silence
is not permission.

Third-party components remain under their own licenses — inventory in
[`docs/legal/THIRD_PARTY_LICENSES.md`](docs/legal/THIRD_PARTY_LICENSES.md).
Copies obtained under the previous MIT License retain their MIT rights;
see [`docs/legal/LICENSING.md`](docs/legal/LICENSING.md).

## Current maturity and limitations

- **Release-candidate maturity.** Phase 4C.1 is a PostgreSQL
  *foundation* on the implementation branch — not a production cutover
  and not a tagged release.
- **SQLite remains the production persistence backend.** PostgreSQL
  mode is opt-in for evaluation/testing of the foundation.
- PostgreSQL mode assumes a **single serving process** (L1); known
  limitations L1–L7 are listed in
  [`docs/phase4c/PHASE4C_1_KNOWN_LIMITATIONS.md`](docs/phase4c/PHASE4C_1_KNOWN_LIMITATIONS.md).
- No OCR accuracy or performance-superiority claims are made without
  reproducible evidence.
- **Default-entry OCR execution defects (pre-existing; verified by live
  smoke test during the Dec 2026 repository organisation, present
  identically on `main`):** image OCR via `POST /ocr` and `/ocr/batch`
  currently returns HTTP 500 (the Tesseract.js scheduler is created
  without registering any worker), and PDF text extraction through
  those endpoints returns empty text (`pdf-parse` Promise mishandling
  in `extractPdfText`). The `/text/*` endpoints, `/api/v1` surfaces,
  persistence and the modular libraries are unaffected, and the test
  suite (which has no real-image `POST /ocr` test) passes despite
  these defects. Fixing them is the top follow-up — see
  [`docs/architecture/ocr-pipeline.md`](docs/architecture/ocr-pipeline.md).
