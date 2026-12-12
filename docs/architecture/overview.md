> Part of the organised documentation set. See also
> `application-structure.md` and `ocr-pipeline.md` in this folder.

# Architecture — multilingual-ocr-service (Modular OCR)

**Date:** 2026-12-10  
**Branch:** main  
**Status:** Modular skeleton implemented; legacy `app.js` routes preserved for backward compatibility

## 1. Design Goals

- Separate HTTP layer from OCR business logic
- Typed internal result contracts across pipeline stages
- Configuration profiles per tenant/workflow/document-type
- Dependency injection for engines, preprocessors, storage, validators
- Pluggable OCR engine adapters behind a common interface
- Extensible post-processing per language (Arabic, French)
- Versioned API (`/api/v1`) alongside legacy routes

## 2. Module Map

```
app.js                # legacy entry point (untouched)
app.modular.js        # new modular entry point (additive)

src/contracts/         # typed internal result contracts
├── contracts.js       # PipelineResult, DocumentArtifact, OcrResult, ValidationResult

src/config/            # configuration profiles + DI container
├── profiles.js        # ConfigurationProfiles (tenant/workflow/documentType engine routing)
└── di.js              # DIContainer + makeDiContainer

src/modules/
├── engines/           # OCR engine adapters (common interface)
│   ├── ocr-engine-interface.js
│   ├── factory.js     # createEngine(name) → adapter
│   ├── tesseract-js-adapter.js
│   ├── native-tesseract-adapter.js
│   ├── paddleocr-adapter.js
│   ├── easyocr-adapter.js
│   └── commercial-adapter.js
├── ingestion/         # DocumentIngestion (input handling)
├── validation/        # FileValidator (format/size/content/security checks)
├── preprocessing/     # ImagePreprocessor (resize/grayscale/normalize/sharpen)
├── rendering/         # DocumentRenderer (PDF → image buffer)
├── language/          # LanguageDetector (detect script/direction)
├── postprocessing/    # OcrPostProcessor (Arabic + French linguistic pipelines)
├── structure/         # DocumentStructure (block/heading/paragraph extraction)
├── classification/    # DocumentClassifier (invoice/receipt/contract/form/report/letter)
├── confidence/        # ConfidenceEvaluator (threshold + level)
├── serialization/     # ResultSerializer (JSON/plain-text output)
├── storage/           # FilesystemStorage / S3Storage / NullStorage
└── pipeline/          # OcrPipeline (orchestrates all stages)

views/index.ejs        # frontend OCR form (updated: accept, languages, checkboxes, fetch UI)
public/ui/           # enterprise workspace UI (css/js/html)

tests/service.test.js  # legacy service tests
tests/regression.test.js # regression + security assertions
```

## 3. Data Flow

```
HTTP Request
    │
    ▼
Upload / Validation (multer → FileValidator → magic-byte sharp check)
    │
    ▼
DocumentIngestion (normalize input to {filePath, buffer, mimeType, extension})
    │
    ▼
DocumentRenderer (PDF → image buffer, if needed)
    │
    ▼
ImagePreprocessor (sharp pipeline)
    │
    ▼
OCR Engine Adapter (recognize → OcrResult {rawText, confidence, words, lines})
    │
    ▼
LanguageDetector (detect language + direction)
    │
    ▼
OcrPostProcessor (Arabic/French linguistic normalization, corrections, stats)
    │
    ▼
DocumentStructure (extract blocks, paragraphs, headings)
    │
    ▼
DocumentClassifier (classify document type + confidence)
    │
    ▼
ConfidenceEvaluator (score vs threshold → level + warning)
    │
    ▼
ResultSerializer (JSON / plain text output)
    │
    ▼
Storage (Filesystem / S3 / Null)
    │
    ▼
HTTP Response
```

## 4. Core Types

### PipelineResult
Container carried through every stage:
- `document`: original input metadata
- `preprocessing`: preprocessed buffer + stage metadata
- `ocr`: raw OCR result (text, confidence, words, lines, engine)
- `language`: detected language, confidence, direction
- `postProcess`: normalized/corrected text, word frequency, stats
- `structure`: blocks, paragraphs, headings
- `classification`: document type + confidence
- `confidence`: score, level, warning, threshold
- `meta`: documentId, status, errors, warnings, processingTime, per-stage timestamps

### Engine Interface
- `initialize()` / `terminate()` — lifecycle
- `recognize(buffer, lang, opts)` → `OcrResult`
- `healthCheck()` → `{healthy, message}`

## 5. Configuration Profiles

Default profile (`default`):
- `tenant`: "default"
- `engine`: "tesseract.js"
- `workflow`: "standard"
- `preprocessing`: width 2000, grayscale, normalize, sharpen
- `ocr`: timeoutMs 120000, lang "eng"
- `arabic`: all normalize/remove flags `false` (opt-in)
- `french`: accentMode "default"
- `confidence`: threshold 60
- `engineSelection.byTenant / byWorkflow / byDocumentType`: routing overrides

`ConfigurationProfiles.register(name, overrides)` creates named profiles; `resolveEngineFor({tenant, workflow, documentType})` returns engine name by routing rules falling back to profile default.

## 6. Arabic Opt-In Normalization

Legacy `preserve*` options replaced with opt-in `normalize*` / `removeDiacritics`:
- `normalizeHamza` (default `false`)
- `normalizeTaMarbuta` (default `false`)
- `normalizeAlifMaqsura` (default `false`)
- `normalizeTatweel` (default `false`)
- `removeDiacritics` (default `false`)
- `applyOcrCorrections` (default `false`)
- `convertNumerals` (default `false`)

No text is altered unless a flag is explicitly enabled.

## 7. Route Map

| Method | Path | Handler | Notes |
|--------|------|---------|-------|
| GET | `/` | legacy app.js | Frontend UI (`views/index.ejs`) |
| GET | `/api` | legacy app.js | Service discovery JSON |
| GET | `/health` | legacy + modular | Health check |
| POST | `/ocr` | legacy app.js | OCR single file |
| POST | `/ocr/batch` | legacy app.js | OCR batch (max 10 files) |
| POST | `/text/arabic/normalize` | legacy app.js | Arabic text pipeline |
| POST | `/text/arabic/analyze` | legacy app.js | Arabic text analysis |
| POST | `/text/french/normalize` | legacy app.js | French text pipeline |
| POST | `/text/french/analyze` | legacy app.js | French text analysis |
| GET | `/api/v1` | app.modular.js | v1 service info |
| GET | `/api/v1/health` | app.modular.js | v1 health |
| POST | `/api/v1/ocr` | app.modular.js | v1 OCR via modular pipeline |

## 8. Barcode / Table Detection

- **Removed.** No `detectBarcodes`, `detectTables`, `barcodes`, or `tables` fields exist in code.
- References only remain in `REVIEW.md` and `docs/hostile-review.md` (stale claims).
- Confirmed absent via grep across the entire source tree.

## 9. Dependency Pinning

- `sharp@0.33.5` pinned (breaking upgrade to `0.35.6` deferred)
- `qs@6.16.x` override enforced via `package.json#overrides`
- `express@4.22.2`, `multer@2.5.0`, `morgan@1.12.1`

## 10. Future Work

1. **sharp upgrade sprint** — breaking upgrade to `sharp@0.35.6` with image regression tests (CVE remediation)
2. **Wire app.js legacy routes onto OcrPipeline** — de-duplicate OCR logic between legacy handlers and modular pipeline
3. **Implement S3Storage** — optional cloud storage backend
4. **Add PaddleOCR / EasyOCR adapters** — fill in recognized engine implementations
5. **CI integration** — run `npm test`, `npm audit --omit=dev`, lint on every PR

## 11. Enterprise OCR Engine (`src/modules/enterprise/`)

Implemented as a standalone module for production-grade async OCR processing with full observability and horizontal scaling.

### 11.1 Components

| Module | Purpose |
|--------|---------|
| `job.js` | Job model with UUID, priority (high/normal/low), attempts, state machine (queued/running/retrying/succeeded/failed), idempotency key, deadline |
| `job-queue.js` | Priority queue (high→normal→low, FIFO within priority), admission control (maxPending) |
| `retry-policy.js` | Exponential backoff (`baseDelay`, `multiplier`, `maxDelay`, jitter), `shouldRetry` classifies transient errors |
| `dead-letter-queue.js` | DLQ with `maxRetained`, `push(job, error)`, `list()`, `get()`, `has()`, auto-prune oldest |
| `idempotency.js` | Registry dedupes by key; `acquire(key, job)`, `release(key)`, `has(key)` |
| `worker-pool.js` | Per-language persistent tesseract.js workers; `acquire(lang, timeout)`, `release(worker, failed)`, `healthCheck(lang)`, `trim(lang)`, `getStats()` |
| `backpressure.js` | `maxConcurrentJobs`, `maxPendingJobs`, memory/CPU limits; `canAccept()` gate; metrics |
| `memory-aware-pdf.js` | Streams PDF pages via form-feed split, one page in memory at a time |
| `enterprise-service.js` | Coordinates all above: consumer loop, retry scheduling, idempotency, DLQ, backpressure, graceful drain/shutdown, `health()` aggregation |
| `cluster.js` | `ClusterCoordinator` for horizontal scaling: round-robin / least-loaded routing, cluster-wide idempotency, aggregated health, drain/shutdown across instances |
| `mock-executor.js` | Test mocks: `MockEngine` (behaviors: success, fail-first-n, always-fail, timeout), `MockWorkerSimulator` (crash injection) |

### 11.2 State Machine

```
queued → running → succeeded
              ↘ retrying (delay) → queued (re-enqueue) → running ...
              ↘ failed → DLQ (maxAttempts exhausted or non-retryable error)
```

### 11.3 Backpressure & Admission

- `maxConcurrentJobs` (default 4): blocks new dequeues when running jobs at capacity
- `maxPendingJobs` (default 100): rejects `enqueueJob` with `AdmissionControlError`
- Memory limit (default 95%): rejects when process RSS > threshold
- CPU limit (default 95%): auto-suspends when `process.cpuUsage()` exceeds threshold

### 11.4 Idempotency

Client provides `idempotencyKey` at submit; duplicate keys return original job. Keys released on `succeeded`/`failed`. `ClusterCoordinator` shares dedupe across instances.

### 11.5 Health Aggregation

`EnterpriseService.health()` returns:
```json
{
  "queue": {"size": 0},
  "running": 0, "pending": 0,
  "backpressure": {"running": 0, "pending": 0, "suspended": false, "maxConcurrentJobs": 4, "maxPendingJobs": 100, "memoryUsedPercent": 42.1},
  "workers": {"eng": {"total": 1, "busy": 0, "idle": 1, "jobsCompleted": 10}},
  "dlq": [...], "dlqSize": 0, "idempotencyKeys": 0, "_shutdown": false, "healthy": true
}
```

`ClusterCoordinator.health()` aggregates per-instance health.

### 11.6 Horizontal Scaling

`ClusterCoordinator`:
- `register(id, service)` — add instance
- `submit(jobOptions)` — routes via `round-robin` or `least-loaded` strategy
- Cluster-wide idempotency: dedupes before routing
- `health()` — aggregate instance health + load
- `drain()` / `shutdown()` — waits all instances

### 11.7 Benchmarks (MockEngine, Node.js cluster, CI env)

| Scenario | Jobs | Concurrency | Throughput (jobs/s) | p50 / p95 / p99 (ms) | Notes |
|----------|------|-------------|---------------------|----------------------|-------|
| Single instance | 200 | c=2 | 18.3 | 10945 / 10946 / 10947 | backpressure-limited |
| Single instance | 200 | c=8 | 73.3 | 2726 / 2726 / 2726 | higher concurrency |
| Transient failures | 50 | c=4 | 35.5 | 1407 / 1407 / 1407 | 1 retry each, 0 DLQ |
| Always-fail (DLQ) | 10 | — | — | — | 10/10 DLQ, backoff [50,100,200,400] |
| Cluster (3 nodes) | 90 | — | 104.4 | 858 / 859 / 861 | round-robin, 3 healthy instances |

*Latency dominated by consumer polling (50ms wait) in test environment; production with real engines scales with OCR time.*
