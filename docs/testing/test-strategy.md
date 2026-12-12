# Test strategy

## Running

```bash
npm test   # node --test tests/*.test.js  (Node 24, node:test)
```

343 tests at `1.1.0-rc.1` + post-release fixes (326 at the
repository-organisation baseline + 17 new)
(84 suites). Tests require no network access for the SQLite suites.

## Layout

Tests live flat in `tests/*.test.js` with a shared harness in
`tests/helpers/postgres-test-env.js`. The flat layout is retained on
purpose: `node --test tests/*.test.js` is the documented command in
`package.json`, CI (`.github/workflows/ci.yml`) and the README, and
the file names already encode the area (`postgres-*`, `persistence-*`,
`security-*`, â€¦). Splitting into `unit/`/`integration/` subfolders was
considered and rejected for this organisation pass â€” it would churn
every documented command for cosmetic gain. Categorisation by file:

| Area | Files |
|---|---|
| Service/regression | `service.test.js` (boots the real `app.js` on an ephemeral port, health check), `regression.test.js`, `multilingual.test.js`, `performance.test.js`, `domain-coverage.test.js`, `crash-recovery.test.js` |
| Auth/security | `auth-rbac.test.js`, `security-compat.test.js`, `postgres-security-failure.test.js`, `postgres-rls.test.js` |
| Persistence (SQLite) | `persistence.test.js`, `persistence-e2e.test.js`, `persistence-failure.test.js`, `hardening-persistence.test.js` |
| Persistence (PostgreSQL) | `postgres-adapter.test.js`, `postgres-durable-http.test.js`, `postgres-infrastructure.test.js`, `postgres-migration-rehearsal.test.js`, `postgres-schema.test.js` |
| Domain modules | `automation.test.js`, `automation-webhooks.test.js`, `document-intelligence.test.js`, `document-repository.test.js`, `enterprise.test.js`, `phase3-verification.test.js`, `review-workstation.test.js` |
| UI contracts | `ui-screen-registration.test.js` |

## PostgreSQL suites

The `postgres-*` suites provision disposable `ocr_test_*` databases
against `PHASE4C_TEST_ADMIN_URL`
(default `postgres://postgres@127.0.0.1:5432/postgres`) and drop them
afterwards. When PostgreSQL is unreachable they **skip explicitly**;
code and migration errors still fail. CI runs them against a
PostgreSQL 16 service container. Evidence:
`docs/phase4c/PHASE4C_1_TEST_REPORT.md`.

Known flake observed during the organisation baseline: a first full
run against a heavily-loaded local PostgreSQL produced
`53300 remaining connection slots are reserved for roles with the
SUPERUSER attribute` failures in `postgres-security-failure.test.js`;
an immediate rerun passed 326/326. If this recurs, check for leaked
connections from earlier interrupted runs before suspecting code.

## Coverage honesty

The suite is strong on persistence, security, domain-module and
contract behaviour. Real-request OCR coverage now exists
(`tests/ocr-pipeline.test.js`: PDF text extraction + image OCR for
eng/ara/fra over HTTP â€” added with the Dec 2026 worker-registration
and `pdf-parse` fixes, which were invisible to the suite before).
Still **not** covered:

- OCR accuracy assertions against the golden corpus (the corpus
  harness in `benchmarks/` loads samples but has no prediction
  pipeline wired);
- browser-level UI tests (UI coverage is contract/registration
  tests plus the screen-render harness used during development;
  see `docs/historical/UI_TEST_REPORT.md`).

New behaviour should ship with tests in the matching file above;
do not delete or weaken existing tests to make a suite pass.
