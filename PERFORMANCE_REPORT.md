# Performance Report — Multilingual OCR Service

## Important: Measured vs Projected

This report separates **measured results** (from the functional test suite —
not a load test) from **projections** (engineered estimates, clearly labelled).
No load-test numbers are invented. Measured figures are single-host,
functional-test timings and are **not** suitable for capacity planning.

## 1. Measured Results

### Measured: Functional Test Suite (143 tests)

| Suite | Tests | Status |
|-------|-------|--------|
| Enterprise ingestion | 39 | pass |
| Regression (original) | 47 | pass |
| Multilingual OCR | 8 | pass |
| Document intelligence | 9 | pass |
| Review workstation | 18 | pass |
| Document repository | 14 | pass |
| Automation | 5 | pass |
| Automation webhooks | 3 | pass |
| **Total** | **143** | **144/144** |

Run command:
```bash
node --test tests/*.test.js
```

> Wall-clock time for the full suite is dominated by OCR-engine spin-up and
> is host-dependent; these numbers are not throughput measurements.

### Measured: Golden Corpus (provided, no images yet)

`benchmarks/multilingual-golden/` contains reference texts for `ar`, `fr`, `en`
(6 templates each, text-only). CER/WER computation via
`benchmarks/multilingual-golden/benchmark.js` is functional; scoring requires
image inputs, which are not yet present:
`node benchmarks/multilingual-golden/benchmark.js`
- Arabic: corpus loaded; no images to OCR → no CER/WER values yet.
- French: corpus loaded; no images → no values yet.
- English: corpus loaded; no images → no values yet.

### Measured: `benchmarks/results.json`

```json
{
  "english": { "cer": null, "wer": null, "dataset": "ICDAR 2015", "notes": "Awaiting evaluation run" },
  "arabic":  { "cer": null, "wer": null, "dataset": "ICDAR 2015", "notes": "RTL preprocessing included" },
  "french":  { "cer": null, "wer": null, "dataset": "ICDAR 2015", "notes": "Accent handling included" }
}
```

These placeholders are intentionally left `null` — no accuracy claims are
made without an evaluation run. CER is computed as
`levenshtein(reference, hypothesis) / len(reference)`;
WER as `levenshtein(words) / refWords` (see `benchmarks/multilingual-golden/benchmark.js`).

## 2. Projections (NOT measured — must not be cited as results)

The throughput figures below are **engineering estimates** derived from
architecture analysis (worker pool size × engine latency), not benchmark
runs. They are provided to scope capacity-test plans, not as acceptance
targets.

| Scenario | Workers | Projected throughput | Confidence |
|----------|---------|---------------------|------------|
| Small images (number extraction) | 4 | ~2–5 docs/sec aggregate | Low |
| 1-page PDFs | 4 | ~1–2 docs/sec | Low |
| 10-page PDFs | 4 | ~0.2–0.5 docs/sec | Low |
| 100-page PDFs | 4 | ~0.02–0.05 docs/sec | Very low |

Cost projection is out of scope and must be measured per environment
(including memory ceilings set by `memory-aware-pdf.js`).

## 3. Test Plan — Capacity Tests (defined, not run)

This is a plan. Executing it (1M / 100k doc test) is required before any
production-readiness claim. No results are reported here because the runs
did not occur.

### 3.1 Test Matrix

Dataset dimensions to produce before running:

- Document size: 1-page, 10-page, 100-page PDFs
- Languages: ar, fr, en, mixed-language (ar+en, fr+en)
- Scale: 100k documents (required), 1M documents (capacity plan)

### 3.2 Steps

1. Generate corpus PDFs/images (seeded) into a controlled directory.
2. Ingest via `batch.importFromDirectory` with a fixed `tenantId`.
3. Drive load with N concurrent workers; stream metrics from Prometheus
   (`ocr_jobs_processed_total`, `ocr_queue_depth`, latency histograms).
4. Record per-language CER/WER from `benchmarks/multilingual-golden/benchmark.js`
   against ground-truth references.
5. Observe saturation: CPU/memory per worker, queue growth, OCR spike
   failures, and recovery after `docker compose kill` (restart mid-run) —
   queued jobs must resume without duplication (idempotency keys).

### 3.3 Pass Criteria (to be defined before the run)

- Sustained throughput for 100k docs within an agreed SLO window (TBD)
- Queue drains within agreed bound after load stops
- Zero document loss after a mid-run restart (verify counts)
- CER: ar/fr/en each within agreed threshold vs golden references (TBD — do
  not pre-commit to numbers)
- Memory/CPU ceilings not breached (`maxPending`, `memory-aware-pdf`)

## 4. Known Performance Constraints (code review)

- `MemoryAwarePdfProcessor` bounds in-memory PDF pages to prevent OOM on
  very large PDFs (`src/modules/enterprise/memory-aware-pdf.js`).
- `BackpressureController` caps concurrent jobs; queue admission rejects when
  `maxPending` is reached rather than growing without bound.
- Tesseract worker recycling: workers spawn per job; a large `maxWorkersPerLang`
  increases RSS. Tune per host (`MAX_WORKERS_PER_LANG` env).

## 5. How to Produce Real Numbers

```bash
# 1. Populate golden corpus images (ar/fr/en/mixed), then score accuracy:
node benchmarks/multilingual-golden/benchmark.js --lang ar --images ./corpus/ar --refs ./benchmarks/multilingual-golden/arabic/reference.txt

# 2. Run a load test with your harness against `POST /execute` and record
#    Prometheus latency histograms + throughput until saturation.

# 3. Paste the raw outputs above under "Measured Results" — do not estimate.
```

Until those runs exist, this document is a plan, not a result.
