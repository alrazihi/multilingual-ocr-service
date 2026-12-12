# Contributing to Sowft DocuCore

Thank you for your interest in contributing to Sowft DocuCore (formerly
multilingual-ocr-service). Please read this guide and the
[Code of Conduct](CODE_OF_CONDUCT.md) before opening a pull request.

## License of contributions

By submitting a contribution you agree that it is licensed to the project
under the **PolyForm Noncommercial License 1.0.0** (see `LICENSE` and
`docs/legal/LICENSING.md`), and that you have the right to submit it under
those terms. Contributions intended for commercial use require a prior
written agreement with the copyright holder (Towfik Alrazihi) — contact the
repository owner via GitHub before submitting such work.

## Prerequisites

- **Node.js 24** (the codebase uses `node:sqlite`) and npm.
- For the PostgreSQL test suites: a local PostgreSQL 16 server
  (see `docs/phase4c/PHASE4C_1_OPERATIONS.md`).

## Setup

```bash
npm ci
cp .env.example .env   # then edit; set API_KEYS for authenticated routes
npm start              # or: npm run dev
```

Durable SQLite across restarts requires `DATABASE_PATH` (see README).
PostgreSQL mode is opt-in (`POSTGRES_ENABLED=true` + `DATABASE_URL` as
`ocr_app`); see `docs/phase4c/PHASE4C_1_IMPLEMENTATION_PLAN.md` before
changing persistence behavior.

## Tests

Run the full suite before submitting:

```bash
npm test
```

- The suite includes SQLite regression tests (frozen behavior — do not
  change SQLite semantics casually) and PostgreSQL suites that provision
  disposable `ocr_test_*` databases via `PHASE4C_TEST_ADMIN_URL`
  (default `postgres://postgres@127.0.0.1:5432/postgres`).
- Without a reachable PostgreSQL, PostgreSQL suites skip explicitly;
  code/migration errors always fail. CI runs them against a PostgreSQL 16
  service, so a green local run without PostgreSQL is **not** sufficient
  evidence for persistence changes.
- Current baseline at Phase 4C.1: 326 tests.

## Change discipline

- **Frozen surfaces:** the frozen Phase 4B.2 commit and historical
  commits must not be rewritten. SQLite persistence files, domain
  classes, and route contracts are behavior-frozen unless a change is
  explicitly scoped and justified.
- Keep changes surgical and say what you are *not* changing.
- New persistence/schema work goes through versioned migrations in
  `backend/migrations/postgres/` (checksummed; never edit an applied
  migration).
- Do not weaken tenant isolation (FORCE RLS / explicit tenant predicates)
  or the commit-before-bytes durable boundary.
- Never commit secrets, `.env` files, database files, dumps, or local
  artifacts (see `.gitignore`).
- Do not claim production readiness, accuracy, or performance without
  reproducible evidence (tests/benchmark output).

## Pull requests

- Target `main` from a dedicated feature branch.
- Use the pull request template; describe scope, tests run, security
  considerations, and limitations.
- Expect review of: correctness, tenant-isolation impact, migration
  safety, and documentation accuracy.

## Reporting bugs and vulnerabilities

- Bugs: use the issue templates under `.github/ISSUE_TEMPLATE/`.
- Security vulnerabilities: do **not** open a public issue — follow
  `SECURITY.md`.
