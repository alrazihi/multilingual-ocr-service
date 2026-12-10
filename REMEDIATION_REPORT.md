# Remediation Report — multilingual-ocr-service

**Date:** 2026-12-10  
**Branch:** main  
**Scope:** Security, dependencies, frontend, French/Arabic handling, tests, architecture

## Summary

All critical and high issues from `REVIEW.md` / `docs/hostile-review.md` have been addressed except one accepted risk (`sharp`). The legacy surface is preserved; a new modular architecture skeleton is implemented in `app.modular.js` + `src/modules/*` and is backward-compatible.

## 1. Security Fixes (`app.js`)

| # | Issue | Fix | Status |
|---|-------|-----|--------|
| 1 | CORS wildcard bypass `CORS_ORIGINS.includes("*")` | Exact-match allowlist only (`!origin \|\| CORS_ORIGINS.includes(origin)`) | ✅ Fixed |
| 2 | No rate limit on text endpoints | Added `textLimiter` (max = `RATE_LIMIT_MAX * 3`) applied to all `/text/arabic/*` and `/text/french/*` | ✅ Fixed |
| 3 | Fake-image upload allowed | `validateImageContent()` via `sharp(filePath).metadata()` for non-PDF files in `/ocr` + `/ocr/batch` | ✅ Fixed |
| 4 | Batch language error leaked files | Unlink all `req.files` before 400 response | ✅ Fixed |
| 5 | Error messages leaked `err.message` to clients | Server logs only; clients get generic messages (`OCR processing failed`, `Internal server error`) | ✅ Fixed |
| 6 | `process.exit(0)` in `gracefulShutdown` | Removed; forced timeout `process.exit(1)` retained | ✅ Fixed |
| 7 | Root route returned JSON (no UI) | `GET /` serves `views/index.ejs` as HTML; `GET /api` returns discovery JSON | ✅ Fixed |

## 2. Dependency Fixes (`package.json`)

| Package | Before | After | Method |
|---------|--------|-------|--------|
| `express` | 4.x (vulnerable transitive) | `4.22.2` | `npm audit fix` |
| `multer` | (vulnerable) | `2.5.0` | `npm audit fix` |
| `morgan` | (vulnerable) | `1.12.1` | `npm audit fix` |
| `qs` | (vulnerable transitive) | `6.16.x` (override) | `"overrides": { "qs": "6.16.x" }` |
| `sharp` | (vulnerable, see CVE list) | `0.33.5` (pinned; **breaking upgrade deferred**) | Intentional — `0.35.6` is breaking; requires separate sprint with image regression tests |
| `nodemon` | (dev) | `3.1.14` | `npm install` |

**Final audit:** `npm audit --omit=dev` → **1 high** (`sharp` only, accepted risk).

## 3. `.gitignore`

- Removed `*lock*` rule that excluded `package-lock.json`
- Added `npm-debug.log*`
- Remaining: `node_modules`, `uploads/*`, `*traineddata*`, `*.pdf`, `npm-debug.log*`

## 4. Frontend (`views/index.ejs`)

Rewrote form + fetch logic:
- `form id="ocrForm"`, `input name="file"`, `accept=".png,.jpg,.jpeg,.tiff,.bmp,.pdf"`
- Languages: `eng`, `ara`, `fra`, `eng+ara`, `eng+fra`, `ara+fra`, `eng+ara+fra`
- Checkboxes: `applyOcrCorrections`, `convertNumerals`
- `fetch("/ocr", { method: "POST", body: formData })` wired to UI ids: `progressBar`, `errorArea`, `resultWrapper`, `resultArea`, `confidenceBadge`, `submitBtn`

## 5. French Pipeline (`src/frenchPipeline.js`)

- `tokenizeFrenchText` regex extended with `\u0100-\u017F` (Latin Extended-A) to preserve `œ`, `æ`
- `containsFrench` regex extended similarly
- `normalizeFrenchAccents` ascii mode expands `œ→oe`, `Œ→OE`, `æ→ae`, `Æ→AE`, `ß→ss` before NFD decomposition

## 6. Arabic Pipeline (`src/arabicPipeline.js`)

- Redesigned `normalizeArabicText(text, options)` to **opt-in flags**, all default `false`:
  - `normalizeHamza`, `normalizeTaMarbuta`, `normalizeAlifMaqsura`, `normalizeTatweel`, `removeDiacritics`
- `processArabicPipeline` updated to match
- `ARABIC_OCR_CORRECTIONS` extended: `[/أ/g, "ا"]`, `[/إ/g, "ا"]`, `[/آ/g, "ا"]` (plus existing `[/رː/g, "را"]`, `[/ٰ/g, ""]`)
- `applyOcrCorrections` remains opt-in default `false`
- **Breaking change:** `preserveHamza` / `preserveTaMarbuta` / `preserveDiacritics` removed — replaced by positive `normalize*` / `removeDiacritics` across `buildOcrResponse`, `/ocr`, `/ocr/batch`, `/text/arabic/normalize`, `/text/arabic/analyze`

## 7. Tests

- **Baseline before fixes:** 27/27 passed
- **After initial fixes:** 46/47 (rate-limit assertion rewritten)
- **After all fixes (incl. regression suite):** **47/47 passed, 0 failed** (`npm test`)
- New coverage in `tests/regression.test.js`: French `œ`/`æ` preservation + ascii expansion; Arabic opt-in defaults; upload security (sharp metadata, batch cleanup, text rate limiting, no CORS wildcard, no `err.message` leakage, no `process.exit(0)`, root frontend, `/api` JSON); dependency/source hygiene (`.gitignore`, secret patterns, remote URL without credentials)

## 8. Modular Architecture (New)

Implemented additive skeleton without touching legacy routes:

```
src/contracts/contracts.js       PipelineResult, DocumentArtifact, OcrResult, ValidationResult
src/config/profiles.js           ConfigurationProfiles (tenant/workflow/documentType routing)
src/config/di.js                 DIContainer + makeDiContainer
src/modules/engines/             interface + factory + tesseract.js / native / paddle / easy / commercial adapters
src/modules/ingestion/           DocumentIngestion
src/modules/validation/          FileValidator
src/modules/preprocessing/       ImagePreprocessor
src/modules/rendering/           DocumentRenderer
src/modules/language/            LanguageDetector
src/modules/postprocessing/      OcrPostProcessor (wraps existing Arabic/French pipelines)
src/modules/structure/           DocumentStructure
src/modules/classification/      DocumentClassifier (invoice/receipt/contract/form/report/letter)
src/modules/confidence/          ConfidenceEvaluator
src/modules/serialization/       ResultSerializer
src/modules/storage/             Filesystem / S3 / Null
src/modules/pipeline/            OcrPipeline (orchestrates all stages)
api/v1/controllers/ocrController.js  HTTP layer (no OCR logic)
app.modular.js                   modular entry point — /api/v1/health, /api/v1, /api/v1/ocr
```

## 9. Barcode / Table Detection

**Confirmed removed.** Grep across the source tree finds no `detectBarcodes`, `detectTables`, `barcodes`, or `tables` fields in code. Only stale references remain in `REVIEW.md` and `docs/hostile-review.md`.

## 10. Credential Incident (Precautionary)

- Investigation found **no credentials** in remote URL, `.git/config`, any commit, or working tree.
- `REVIEW.md` claim of embedded GitHub OAuth token is **not corroborated** in current state.
- Remediation procedure documented in `SECURITY_REVIEW.md` §4 (BFG history rewrite + mandatory token rotation if confirmed) remains the prescribed response path.

## 11. Remaining / Accepted Risks

| Item | Severity | Action |
|------|----------|--------|
| `sharp@0.33.5` inherits `libvips`/`libheif`/`librsvg` vulns (CVE-2026-33327, CVE-2026-33328, CVE-2026-35590, CVE-2026-35591, CVE-2026-96889) | High | **Accepted.** Breaking upgrade to `sharp@0.35.6` must be a separate sprint with image regression tests. Do NOT auto-force. |
| `package-lock.json` must be committed | Medium | `git add package-lock.json` (removed from `.gitignore`; commit pending gate-pass) |
| Legacy `app.js` duplicates logic with modular pipeline | Low | Future: wire legacy routes onto `OcrPipeline` |

## 12. Enterprise OCR Engine (`src/modules/enterprise/`)

Production-grade async OCR processing module with persistent worker pools, health checks, retries, DLQ, idempotency, backpressure, graceful shutdown, and horizontal scaling.

### Components

| Module | Purpose |
|--------|---------|
| `job.js` | Job model (UUID, priority, attempts, state machine, idempotency key, deadline) |
| `job-queue.js` | Priority queue, FIFO within priority, admission control |
| `retry-policy.js` | Exponential backoff with jitter, `shouldRetry` transient classification |
| `dead-letter-queue.js` | DLQ with `maxRetained`, `push/list/get/has`, auto-prune oldest |
| `idempotency.js` | Dedupe by key; `acquire/release/has` |
| `worker-pool.js` | Per-language persistent tesseract.js workers, `acquire/release/healthCheck/trim/getStats/shutdown` |
| `backpressure.js` | `maxConcurrentJobs`/`maxPendingJobs`, memory/CPU limits, `canAccept()` gate |
| `memory-aware-pdf.js` | Streams PDF pages one at a time |
| `enterprise-service.js` | Consumer loop, retry scheduling, idempotency, DLQ, backpressure, graceful drain/shutdown, aggregated `health()` |
| `cluster.js` | `ClusterCoordinator`: round-robin / least-loaded routing, cluster-wide idempotency, aggregated health, drain/shutdown |
| `mock-executor.js` | `MockEngine` (success, fail-first-n, always-fail, timeout), `MockWorkerSimulator` crash injection |

### State Machine

```
queued → running → succeeded
              ↘ retrying (delay) → queued → running ...
              ↘ failed → DLQ (maxAttempts exhausted or non-retryable error)
```

### Backpressure & Admission

- `maxConcurrentJobs` (default 4), `maxPendingJobs` (default 100)
- Memory limit (default 95%), CPU limit (default 95%) with auto-suspend

### Health Aggregation

`EnterpriseService.health()` returns queue/running/pending/backpressure/workers/dlq/idempotencyKeys/`_shutdown`/`healthy`.
`ClusterCoordinator.health()` aggregates per-instance health.

### Horizontal Scaling

`ClusterCoordinator.register(id, service)` / `submit(jobOptions)` routes via round-robin or least-loaded strategy; cluster-wide idempotency dedupes before routing.

### Verification Gates

- [x] `npm test` — **73/73 pass** (service + regression + enterprise)
- [x] `npm audit --omit=dev` — 1 high (`sharp`, accepted)
- [x] Enterprise tests — 26/26 (job model, queue, retry, DLQ, idempotency, backpressure, pdf, service flow, crash recovery, health, cluster)
- [x] Benchmark stress — `benchmarks/enterprise-benchmark.js`:
  - Single instance c=2: 200 jobs → 18.3 jobs/s
  - Single instance c=8: 200 jobs → 73.3 jobs/s
  - Cluster 3 nodes: 90 jobs → 104.4 jobs/s
  - Transient failures: 50 jobs, 0 DLQ (retry recovery)
  - Always-fail: 10 jobs → 10 DLQ, backoff [50,100,200,400] ms
- [x] `node --check` on all new files

---

**Reviewer:** Kilo  
**Status:** Complete (except accepted `sharp` breaking-upgrade risk)