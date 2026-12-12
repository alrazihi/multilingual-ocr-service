# Benchmarks

Methodology, data, and — importantly — what the committed results do
and do not claim. No accuracy or performance-superiority numbers are
published by this project without a reproducible run (see Limitations).

## Contents

| Path | What it is |
|---|---|
| `multilingual-golden/` | Golden corpus: per-language `reference.json` files (5 samples each: English, Arabic, French) plus `benchmark.js`, a CER/WER harness (Levenshtein-based character/word error rates). |
| `enterprise-benchmark.js` | Throughput/latency harness for the modular enterprise components (job queue, worker pool, retry/DLQ, cluster routing) using the deterministic `MockEngine`. Writes `enterprise-results.json`. |
| `icdar2015.md` | Notes on the ICDAR 2015 dataset referenced by `results.json`. |
| `results.json` / `results.md` | Committed evaluation placeholder. All CER/WER values are `null` with the note **"Awaiting evaluation run"** — there are no measured accuracy numbers in this repository yet. |
| `enterprise-results.json` | Output of the last local enterprise-benchmark run (mock-engine timings; machine-dependent, not a capacity claim). |

## Running

```bash
npm run evaluate        # golden-corpus harness (loads corpus, prints status)
node benchmarks/enterprise-benchmark.js --quick
```

The golden harness CLI (`benchmark.js`) loads each language corpus and
reports per-sample status. CER/WER aggregates are computed **only when
predictions are supplied** (`evaluate(lang, predictions)`); no
prediction pipeline (running OCR over the corpus and feeding hypotheses
back) is wired yet, so current runs print
`No predictions supplied — corpus loaded successfully` and evaluate
exits 0. Accordingly:

- `.github/workflows/evaluate.yml` runs `npm run evaluate` and has no
  artifact-upload step (the harness writes no file). An earlier version
  uploaded `benchmarks/results.json` as if it were fresh output; that
  was misleading and was removed during the repository organisation.
- `results.json` nulls are the honest current state. Do not cite CER/WER
  percentages for this project until a predictions run is committed
  together with its methodology (dataset version, OCR configuration,
  machine, date).

## History

Earlier reports with measured-vs-projected distinctions live in
`docs/historical/PERFORMANCE_REPORT.md`. The pre-remediation README's
CER/WER table was removed as unsubstantiated (see
`docs/historical/REVIEW.md` §18 and `docs/hostile-review.md`).
