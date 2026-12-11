# UI → API Mapping — Multilingual OCR Enterprise Workspace

**Phase 12 deliverable** — maps every UI screen to its backend data source.
For unavailable screens: documents the required API contract.

---

## 1. Available endpoints (implemented in backend)

| Screen | UI Action | Backend Endpoint | Method | Request | Response (key fields) |
|---|---|---|---|---|---|
| Overview | Load dashboard | `/health` | GET | — | `status`, `service`, `timestamp` |
| Overview | Load service info | `/api` | GET | — | `service`, `endpoints[]`, `supportedLanguages[]`, `maxFileSize` |
| Overview | Load v1 health | `/api/v1/health` | GET | — | `status`, `service`, `mode`, `timestamp` |
| Document Inbox | Single file OCR | `/ocr` | POST | FormData: `file`, `lang`, opt-in flags | `text`, `language`, `confidence`, `words`, `warning`, `containsArabic`, `direction`, `normalizedText`, `morphologicalHints` |
| Document Inbox | Bulk OCR (≤10) | `/ocr/batch` | POST | FormData: `files[]`, `lang`, opt-in flags | `{ results: [...], processed: n }` |
| OCR Studio | Arabic text analyze | `/text/arabic/analyze` | POST | text/plain body, query params | `normalizedText`, `wordFrequency[]`, `morphologicalHints`, `summary`, `complexity` |
| OCR Studio | Arabic text normalize | `/text/arabic/normalize` | POST | text/plain body, query params | `normalizedText`, `wordFrequency[]`, `direction`, `containsArabic`, etc. |
| OCR Studio | French text analyze | `/text/french/analyze` | POST | text/plain body, `accentMode` query | `normalizedText`, `tokens`, `wordFrequency[]` |
| OCR Studio | French text normalize | `/text/french/normalize` | POST | text/plain body, `accentMode` query | `normalizedText`, `tokens` |
| Processing Pipelines | List pipelines | `/api/v1/pipelines` | GET | — | `{ pipelines: [{ id, name, tenantId, status, steps[], version }] }` |
| Processing Pipelines | View pipeline | `/api/v1/pipelines/:id` | GET | — | full pipeline definition |
| Integrations | List webhook endpoints | `/api/v1/webhooks/endpoints` | GET | — | `[{ id, url, secret, retries, backoff, idempotencyKeys }]` |
| Integrations | Register webhook endpoint | `/api/v1/webhooks/register` | POST | JSON: `{ url }` | `{ endpoint: {...} }` |
| Integrations | List deliveries | `/api/v1/webhooks/endpoints/:id/deliveries` | GET | — | `[{ eventId, status, attempts, timestamp }]` |

---

## 2. Screens with no backend data source (unavailable)

| Screen | Required API contract (for future integration) | Backend status |
|---|---|---|
| Documents | `GET /api/v1/documents?page&size&search&metadata` | Not mounted (library module only) |
| Verification Center | `GET /api/v1/review-tasks?status=pending` | Not mounted (library module only) |
| Classification | `GET /api/v1/classification?documentId` | Not mounted (document-intelligence module only) |
| Languages & Engines | `GET /api/v1/engines` | Not mounted (engines factory exists in code) |
| Analytics | `GET /api/v1/analytics/overview` | Not mounted (enterprise service only) |
| Users & Permissions | `GET /api/v1/users`, `GET /api/v1/roles` | Not mounted (rbac module exists) |
| Administration | `GET /api/v1/admin/settings` | Not mounted (rbac module exists) |

---

## 2. Screens with no backend data source (unavailable)

| Screen | Required API contract (for future integration) |
|---|---|
| Documents | `GET /api/v1/documents?page&size&search&metadata` → `{ items: [{ id, title, tenantId, status, version, createdAt, ocrLanguage, confidence, tags[] }], total }`<br>`GET /api/v1/documents/:id` → full document + versions + audit trail<br>`DELETE /api/v1/documents/:id` (soft-delete) |
| Processing Pipelines | `GET /pipelines` → `[{ id, name, tenantId, status, steps[], triggers[], version }]`<br>`POST /pipelines` (create)<br>`GET /pipelines/:id` (details)<br>`POST /execute` → `{ executionId, status, currentStepId }`<br>`GET /executions?pipelineId&status&tenantId` |
| Verification Center | `GET /api/v1/review-tasks?status=pending&assignedTo&tenantId` → `[{ id, documentId, tenantId, priority, confidence, createdAt, currentStepId }]`<br>`GET /api/v1/review-tasks/:id` → task details + original text + extracted fields<br>`POST /api/v1/review-tasks/:id/approve`<br>`POST /api/v1/review-tasks/:id/reject`<br>`POST /api/v1/review-tasks/:id/correct` (submit corrected text/fields) |
| Classification | `GET /api/v1/classification?documentId&tenantId` → `{ documentType, confidence, classes[] }`<br>`POST /api/v1/classification` (train/evaluate) |
| Languages & Engines | `GET /api/v1/engines` → `[{ name, type, available, languages[], timeoutMs }]`<br>`POST /api/v1/engines` (configure) |
| Analytics | `GET /api/v1/analytics/overview?from&to` → `{ docsProcessed, docsPending, avgTime, accuracy, throughput }`<br>`GET /api/v1/analytics/by-language` → `[{ lang, count, avgConfidence, cer, wer }]`<br>`GET /api/v1/analytics/failures` → `{ total, byErrorCode }` |
| Integrations | `GET /webhooks/endpoints` → `[{ id, url, secret, retries, backoff, idempotencyKeys }]`<br>`POST /webhooks/register` (register)<br>`GET /webhooks/endpoints/:id/deliveries` → history |
| Users & Permissions | `GET /api/v1/users` → `[{ id, email, roles[], tenantId }]`<br>`POST /api/v1/users` (invite)<br>`GET /api/v1/roles` → `[{ id, permissions[] }]`<br>`POST /api/v1/roles` |
| Administration | `GET /api/v1/admin/settings` → `{ corsOrigins, rateLimits, maxFileSize, ocrTimeout, confidenceThreshold }`<br>`PUT /api/v1/admin/settings` (update)<br>`GET /api/v1/admin/audit-log` → `[{ timestamp, user, action, tenant, details }]` |

---

## 3. Current UI data flows

### 3.1 Overview (`overview.js`)
```js
// Loaded on #/overview
const [health, api, v1] = await Promise.all([
  API.get("/health"),
  API.get("/api"),
  API.get("/api/v1/health"),
]);
```

### 3.2 Document Inbox (`inbox.js`)
```js
// Single file
const fd = new FormData(); fd.append("file", file);
const res = await fetch("/ocr", { method: "POST", body: fd });

// Bulk (≤10)
const fd = new FormData(); files.forEach(f => fd.append("files", f));
const res = await fetch("/ocr/batch", { method: "POST", body: fd });
```

### 3.3 OCR Studio (`ocr-studio.js`)
```js
// Arabic text analysis (real endpoint)
const res = await API.postText("/text/arabic/analyze", text, query);
// query keys: normalizeHamza, removeDiacritics, applyOcrCorrections
```

### 3.4 Processing Pipelines (`pipelines.js`)
```js
// List pipelines (mounted in app.js under /api/v1)
const res = await API.get("/api/v1/pipelines");
// View pipeline details
const res = await API.get("/api/v1/pipelines/:id");
```

### 3.5 Integrations (`integrations.js`)
```js
// List webhook endpoints (mounted in app.js under /api/v1)
const res = await API.get("/api/v1/webhooks/endpoints");
// Register endpoint
const res = await API.postJson("/api/v1/webhooks/register", { url: "https://..." });
// List deliveries
const res = await API.get("/api/v1/webhooks/endpoints/:id/deliveries");
```

---

## 4. Invented vs. real endpoints

| Endpoint | Status |
|---|---|
| `/health`, `/api`, `/api/v1/health` | Real (backend) |
| `/ocr`, `/ocr/batch` | Real (backend) |
| `/text/arabic/normalize`, `/text/arabic/analyze` | Real (backend) |
| `/text/french/normalize`, `/text/french/analyze` | Real (backend) |
| `/api/v1/documents` | Not mounted (library module only) |
| `/api/v1/review-tasks` | Not mounted (library module only) |
| `/pipelines`, `/execute`, `/executions` | Not mounted (automation routes exist but not wired) |
| `/api/v1/engines`, `/api/v1/analytics/*` | Not mounted |
| `/api/v1/admin/*`, `/api/v1/users` | Not mounted |
| `/webhooks/*` | Not mounted (automation routes exist but not wired) |

---

## 5. How to wire missing endpoints (for future)

1. Import `src/modules/automation/api/routes` → `router` in `app.js` and `app.use("/api/v1", router)` (after `setEngine()` with a PipelineEngine instance).
2. Implement repository HTTP adapters in `src/modules/document-repository/http-adapter.js` exposing search, get, versioning.
3. Implement review-workstation HTTP adapters exposing task queue, approve/reject/correct.
4. Implement document-intelligence HTTP adapters for classification, table extraction.
5. Add metrics endpoint in enterprise service (`EnterpriseService.health()` → metrics) and expose via `/api/v1/metrics`.
