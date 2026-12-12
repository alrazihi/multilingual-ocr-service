# ADR 0001 — Repository organisation (Dec 2026)

## Status

Accepted and executed on branch `chore/repository-organisation`
(based on `main` at `a45b196`). Not merged by this change.

## Context

The repository root had accumulated 30+ Markdown files (canonical
guides, phase reports, a review package, UI plans/reports) plus
`useful.txt`, while `docs/` held only `phase4c/`, `legal/` and a
hostile-review rerun. Prior professionalisation commits had already
rebranded the product to Sowft DocuCore, added `docs/README.md` as an
index "without moving historical files", and fixed the substantive
findings of the original hostile review. This organisation pass aims
for navigability and maintainability without behavioural change.

## Decisions

1. **Move documentation with `git mv`** into
   `docs/architecture/`, `docs/api/`, `docs/deployment/`,
   `docs/security/`, `docs/historical/` and
   `docs/phase4c/review-package/`. Markdown link targets were rewritten
   mechanically and verified with a link checker (0 broken before and
   after). Inline path mentions inside historical reports were left
   as-is (they are records of their time); live guides were corrected
   where they stated behaviour the code does not have
   (engine-priority config, Redis-backed scaling).
2. **Do not restructure `src/`.** The domain-module layout under
   `src/modules/` is the architecture. `backend/migrations/postgres/`
   and `config/ingestion-profiles/` are path-pinned by
   `__dirname`-relative resolution; `app.js`/`app.modular.js` and
   ~150 files of imports assume current locations. A
   routes/controllers/services reshuffle was rejected as cosmetic risk.
3. **Do not restructure `tests/`.** Flat `tests/*.test.js` is the
   documented command everywhere; categorisation is by filename and
   documented in `docs/testing/test-strategy.md`.
4. **Keep both entry points.** `app.js` is default;
   `app.modular.js` is a non-default alternate wiring (copied by
   `Dockerfile.prod`, covered by module tests). Documented, not deleted.
5. **Remove only verified-dead code:** `public/style.css`
   (unreferenced by any HTML/EJS/JS; not under the served
   `public/ui/` root). Empty untracked directories (`deploy/`,
   `packs/`) were removed locally; they were never tracked.
6. **Brand assets** moved `assets/` → `public/assets/` (single update
   point in `README.md` + `docs/README.md`).
7. **Fix broken tooling, minimally:** add `evaluate` npm script;
   remove the evaluate workflow's misleading artifact upload; drop
   `Dockerfile.prod`'s copy of the git-ignored `eng.traineddata`
   (broke clean-checkout builds); correct `docker-compose.prod.yml`
   build paths, remove its Prometheus service (missing config file),
   and require `API_KEYS` with no default secret.
8. **Defer runtime OCR bugfixes.** Two defects were verified live
   during this pass and deliberately not changed in an organisation
   branch: (a) `app.js` reads `.text` from the Promise returned by
   `pdf-parse`, so PDF text via `/ocr` is always empty; (b)
   `getScheduler()` never registers a worker with the Tesseract.js
   scheduler, so image OCR returns HTTP 500 for every language.
   Both exist identically on unmodified `main` (zero-line diff for
   `app.js`), need behavioural fixes with real-request regression
   tests, and are documented in
   `docs/architecture/ocr-pipeline.md` and the final report as the
   top follow-ups.

## Consequences

- Root contains only essential GitHub/project files (`README.md`,
  `CHANGELOG.md`, `CONTRIBUTING.md`, `SECURITY.md`,
  `CODE_OF_CONDUCT.md`, `LICENSE`) plus code/config/deployment files.
- `docs/README.md` is the documentation index; `docs/historical/`
  preserves reports in place (with status banners where useful).
- No API contract, schema, environment variable, or runtime behaviour
  changed, except the tooling items in (7) and the dead-CSS removal.
