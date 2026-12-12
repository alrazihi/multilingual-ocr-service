# UI Implementation Plan — Multilingual OCR Service (Enterprise Frontend)

**Date:** 2026-12-12
**Status:** Discovery complete; implementation plan defined (Phases 1–2 delivered)
**Backend contracts preserved.** No new backend endpoints are invented.

---

## 1. Repository Discovery

### 1.1 Existing frontend

- **Framework:** None. The current frontend is a single static EJS template
  (`views/index.ejs`) plus a stub `public/style.css`.
- **Existing UI:** one form that POSTs a single file to `/ocr` (field name
  `file`), with language select (`eng`, `ara`, `fra`, `eng+ara`, `eng+fra`,
  `ara+fra`, `eng+ara+fra`) and three opt-in checkboxes (`applyOcrCorrections`,
  `convertNumerals`, plus implicit Arabic normalization flags).
- **JavaScript:** inline `<script>` in the EJS template (plain fetch, no SPA).
- **Styling:** Bootstrap 5.1.3 via CDN; no design system.

### 1.2 Existing routes (backend, authoritative)

| Method | Path | Purpose | Auth |
|---|---|---|---|
| GET | `/` | Serves the EJS UI | none |
| GET | `/api` | Service discovery JSON | none |
| GET | `/health` | Health check | none |
| POST | `/ocr` | Single-file OCR (multer `file`) | none (rate-limited) |
| POST | `/ocr/batch` | Batch OCR (multer `files`, max 10) | none (rate-limited) |
| POST | `/text/arabic/normalize` | Arabic text normalization (text/plain) | none (rate-limited) |
| POST | `/text/arabic/analyze` | Arabic text analysis (text/plain) | none (rate-limited) |
| POST | `/text/french/normalize` | French text normalization | none (rate-limited) |
| POST | `/text/french/analyze` | French text analysis | none (rate-limited) |
| GET | `/api/v1` | Versioned service info | none |
| POST | `/api/v1/ocr` | Versioned single-file OCR | none |
| GET | `/api/v1/health` | Versioned health | none |

Automation-platform routes exist as modules but are **not mounted** on the
Express app (see §6.2 "Missing backend data sources").

### 1.3 Frontend-relevant request contracts

- `POST /ocr` — `multipart/form-data`, field `file`; optional form fields:
  `lang`, `convertNumerals`, `applyOcrCorrections`, `normalizeHamza`,
  `normalizeTaMarbita`/`normalizeTaMarbuta`, `normalizeAlifMaqsura`,
  `normalizeTatweel`, `removeDiacritics`.
  Response: `{ text, language, confidence, words, warning, warningMessage,
  containsArabic, direction, ...pipeline }`.
- `POST /ocr/batch` — `files` (1–10), same optional fields; response
  `{ results: [...], processed: n }`.
- Text endpoints — `text/plain` body; query params control opt-in flags.

### 1.4 Reusable backend capabilities (library modules, no HTTP yet)

- `src/modules/automation/` — PipelineEngine, PipelineDefinition,
  WebhookEndpoint/deliver (retry + idempotency), auth middleware,
  adapters (Laserfiche/Execura/ECM), batch import/export, async processing.
- `src/modules/document-repository/` — DocumentRepository (register,
  search, versions, retention, legal hold, access control, audit).
- `src/modules/review-workstation/` — review tasks, workflow engine.
- `src/modules/enterprise/` — job queue, worker pools, retry, DLQ,
  idempotency, backpressure, graceful shutdown, cluster coordinator.
- `src/modules/multilingual/` — per-region language detection, confidence
  scoring, normalization policies.
- `src/modules/document-intelligence/` — classification, tables, key-value,
  forms, barcodes, regions, headers/footers.

### 1.5 Broken / missing frontend functionality identified

1. Single form, no shell (no sidebar, header, navigation, theming).
2. No multi-file upload UI (batch exists server-side but no UI).
3. No drag-and-drop.
4. No document list / repository view.
5. No OCR Studio (viewer, zoom, rotation, bounding-box overlays) — backend
   provides no image/PDF viewing or bounding-box data (see §6.3).
6. No Verification Center (backend exposes no review-task endpoint).
7. No Pipeline Designer (automation routes not mounted).
8. No Administration / Analytics / Users screens (no backend data).
9. No design system (bootstrap only), no dark mode, no responsive layout.
10. No way to consume text endpoints for Arabic/French normalization/analyze.

---

## 2. Frontend architecture decision

- **Stack:** Dependency-free SPA (vanilla JS + ES modules via `<script type="module">`).
  Rationale: no build step, no new npm dependencies, backend contracts
  untouched; all features use existing `fetch`/`FormData`.
- **Serving:** Add `express.static` for `public/ui/` in `app.js` (additive;
  existing routes unchanged).
- **Routing:** Hash-based SPA routing (`#/overview`, `#/inbox`, …) to keep the
  static host simple and avoid server-side route changes.
- **State:** A tiny `uiStore` (in-memory cache + event emitter) for cross-screen
  data (last OCR result, last uploads). No external state library.
- **Theming:** CSS custom properties with `data-theme="light|dark"` on
  `<html>`. Design system in `public/ui/css/design-system.css`.
- **Components:** Reusable JS helpers for toast, modal, drawer, tooltip,
  tabs, pagination, table, skeleton, buttons, inputs, dropdowns (see
  `public/ui/js/components.js`).

## 3. Screens and their backend data sources

| Screen | Backend data source | State |
|---|---|---|
| Overview (dashboard) | `GET /health`, `GET /api`, `GET /api/v1/health` | Functional (health/service info); all other metrics marked "unavailable (no backend source)" |
| Document Inbox | `POST /ocr`, `POST /ocr/batch` (upload + OCR) | Functional; results listed locally |
| Documents (repository) | none | Unavailable (document records exist in library modules but no HTTP endpoint; contract documented in UI_API_MAPPING.md) |
| OCR Studio | `POST /ocr`, `POST /text/*` | Functional for text pipelines; image viewer / bounding boxes unavailable (no backend endpoint) |
| Processing Pipelines | none (automation routes exist as modules, not mounted) | Unavailable |
| Verification Center | none | Unavailable |
| Classification | none (document-intelligence library only) | Unavailable |
| Languages & Engines | `GET /api` (service info lists languages/engines) | Partially functional (from service info) |
| Analytics | none | Unavailable (no metrics endpoint) |
| Integrations | none | Unavailable |
| Users & Permissions | none | Unavailable |
| Administration | none | Unavailable |

Every unavailable screen must show a clear "not available in current backend"
banner plus the required API contract (documented in `UI_API_MAPPING.md`).

---

## 4. Deliverables

Phase 1 (this file), Phase 2 (`DESIGN_SYSTEM.md` + `public/ui/css/design-system.css` + `public/ui/js/components.js`), Phase 3 (`public/ui/index.html`, `public/ui/js/app.js` shell), Phases 4–10 (per-screen JS modules under `public/ui/js/screens/`), Phase 12 (`UI_API_MAPPING.md`, `UI_TEST_REPORT.md`, `SCREENSHOT_GALLERY.md`).

## 5. Testing approach

- Node-based contract tests (no browser) asserting: each screen renders, each
  available data source is consumed, unavailable screens show the
  "not available" state, design-system classes exist, and the UI does not
  invent API endpoints (grep-based).
- Browser screenshots are not producible in the authoring environment;
  `SCREENSHOT_GALLERY.md` will record this limitation.

---

## 6. Detailed phase breakdown

### Phase 2 — Design system

Create CSS custom properties for light/dark themes, then components:
- `.btn` (primary/secondary/ghost/danger, sizes)
- `.input`, `.select`, `.textarea`
- `.card`, `.table`, `.badge`, `.tag`
- `.tabs`, `.pagination`, `.modal`, `.drawer`, `.toast`, `.tooltip`,
  `.empty`, `.skeleton`, `.alert`, `.dropdown`
- Status indicators (status-dot variants)
- Dark theme via `[data-theme="dark"]`.

### Phase 3 — Application shell

- Sidebar (deep navy in light theme; collapsible), items: Overview,
  Document Inbox, Documents, OCR Studio, Processing Pipelines, Verification
  Center, Classification, Languages & Engines, Analytics, Integrations,
  Users & Permissions, Administration.
- Header: global search (filters navigation), workspace/tenant selector,
  theme toggle, notifications icon, help, user profile.
- Hash routing with `data-screen` containers; no page reload between screens.

### Phase 4 — Overview dashboard

- Stat cards from available data: service status (from `/health`, `/api`,
  `/api/v1/health`), counts that the backend actually reports (none yet).
- "Unavailable" panels for documents processed, pending, verification,
  failures, throughput, accuracy, engine/worker health (no backend source).

### Phase 5 — Document Inbox

- Drag-and-drop zone + file picker; POSTs each file to `/ocr` (single) or
  `/ocr/batch` (bulk, max 10 per request).
- Shows validation errors, OCR result text, confidence, language, and the
  opt-in flags from the current form.
- Retry failed jobs (re-run the same file through `/ocr`).

### Phase 6 — Document Repository

- Available: none. Show unavailable panel + required contract
  (`GET /api/v1/documents`, `GET /api/v1/documents/:id` with search,
  versioning, metadata).

### Phase 7 — OCR Studio

- Left: page thumbnails (only if backend supplies page data; otherwise
  unavailable).
- Center: image/PDF viewer (browser-native `<img>`/`<iframe>` for PDFs);
  zoom, rotate, fit-to-page controls are UI-only (no backend dependency).
- Right: extracted text (from last OCR result), language/confidence info,
  opt-in Arabic/French normalization toggles wired to text endpoints.
- Bounding-box overlays: unavailable (no backend capability); must show
  "unavailable" state.

### Phase 8 — Verification Center

- Unavailable (no review-task endpoint); required contract
  (`GET /api/v1/review-tasks?status=pending`, etc.).

### Phase 9 — Pipeline Designer

- Unavailable (automation routes not mounted); required contract
  (`POST /pipelines`, `GET /pipelines`, `POST /execute`).

### Phase 10 — Administration & Analytics

- Unavailable (no admin endpoints); contracts documented.

---

## 7. API mapping document

`UI_API_MAPPING.md` will list every UI→API call with method, path, params,
response fields, and the "unavailable" contracts.
