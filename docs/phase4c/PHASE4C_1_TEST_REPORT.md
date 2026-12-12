# Phase 4C.1 — Test Report

Environment: Node `v24.14.0`, npm `11.9.0`, PostgreSQL `16.14` on
`127.0.0.1:5432` (local trust auth; CI uses a `postgres:16` service).
Frozen baseline commit:
`c3a0c4ccc36b632a2cf6141134e608faee5e5259`.

## Headline result

```
npm test  ->  326 tests, 326 pass, 0 fail, 0 skipped (84 suites)
```

Baseline before this phase: 240/240 across 20 files. PostgreSQL suites
add 86 tests; **no SQLite regression** — the frozen SQLite pathway is
byte-untouched and its 240 tests stay green inside the 326.

## Per-gate evidence

| Gate | Suite | Result |
|---|---|---|
| 1 Infrastructure | `tests/postgres-infrastructure.test.js` | 19/19 |
| 2 Schema/migrations | `tests/postgres-schema.test.js` | 19/19 |
| 3 RLS | `tests/postgres-rls.test.js` | 13/13 |
| 4 Durable HTTP boundary | `tests/postgres-durable-http.test.js` | 14/14 |
| 5 Adapter round-trip + restart | `tests/postgres-adapter.test.js` | 5/5 |
| 6 Migration rehearsal + recovery | `tests/postgres-migration-rehearsal.test.js` | 5/5 |
| 7 Security/failure + bench smoke | `tests/postgres-security-failure.test.js` | 11/11 |

Gate highlights:

- **Gate 2:** composite PK/FK tenant binding, `RESTRICT` parents,
  enum/version CHECKs, correction immutability trigger, audit sequence
  monotonicity, migration idempotency + checksum-drift refusal.
- **Gate 3:** FORCE RLS as `ocr_app` (missing context = 0 rows), pooled
  connection (`max=1`) context non-leakage, parameterized injection probe.
- **Gate 4:** commit-before-bytes for `send`/`json`/`end`/`write`/
  `writeHead` on real routes; failing flush → 500 with suppressed payload,
  restored memory, no leak into later writes; idempotency replay and
  409s (payload/actor); ambiguous-commit reconciliation both ways;
  serialized concurrent PATCHes; cross-process stale-writer conflict;
  workflow correction+approve atomicity.
- **Gate 5:** full domain round-trip (versions, policies, holds as Sets,
  corrections with `"125.00"` string fidelity, workflow indexes D2/D3
  rebuilt, audit) across manager restart.
- **Gate 6:** trio copy (source hash unchanged), `schema_version==1`
  guard, count+hash equality for core collections, D1/L1/L2 classified
  mismatches only, migrated-DB restart reload, real
  `pg_dump`/`pg_restore` drill, CLI exit codes + sha256 sidecar.
- **Gate 7:** migrator-as-server production refusal; `ocr_app` denied
  `TRUNCATE`/`DROP`/`pg_authid` reads (42501), `NOBYPASSRLS`; secret-free
  error surfaces; literal injection-shaped tenant ids; backend kill
  mid-transaction rollback + pool recovery; statement-timeout (57014);
  closed-pool fail-closed; HTTP outage/disconnect behavior; subprocess
  `SIGKILL`-after-commit survival; bench structure smoke.

## Notable defects found and fixed during verification

1. **Implicit-header framing (Gate 4).** Node's `_implicitHeader()` calls
   the public `writeHead()`; the first boundary draft deferred it, so
   only bodies reached the socket (HTTP parse errors, reused connections
   desynced). Fixed with delivery pass-through semantics in
   `durable-boundary.js`; delivery errors after a durable outcome are
   now also swallowed/logged (disconnect safety).
2. **Provisioner race (full suite).** Parallel test files raced
   `CREATE/ALTER ROLE` ("tuple concurrently updated"), silently skipping
   19 schema tests. `postgres-test-env.js` now serializes role bootstrap
   with a session advisory lock; full suite runs with **0 skipped**.
3. **Shutdown regression guard.** The existing regression suite forbids
   literal `process.exit(0)` in `app.js`. PostgreSQL graceful shutdown
   now mirrors the SQLite pattern (drain → close → forced-timeout
   `exit(1)`), storing the HTTP server handle instead of calling the
   non-existent `app.close()`.

## Benchmarks (`scripts/postgres-bench.js`, localhost PG16, 200 docs)

| Workload | Median | p95 |
|---|---|---|
| Slice write (1 doc commit) | 13.7 ms | 17.0 ms |
| Restart hydration `loadAll` | 22.0 ms | 33.9 ms |
| Snapshot+diff (in-memory, L4) | 9.8 ms | 11.8 ms |
| Point read under RLS | 1.4 ms | 2.9 ms |

Seed save of 200 documents + 20 versions: ~252 ms. These are local-machine
foundation numbers, not production capacity claims.

## CI

`.github/workflows/ci.yml` now runs Node 24 with a `postgres:16` service
(healthchecked) and `PHASE4C_TEST_ADMIN_URL` pointing at it, so all seven
PostgreSQL suites execute in CI instead of skipping. The updated workflow
has **not** been executed remotely in this phase (no push performed);
local full-suite parity is the evidence here.

## What was NOT done

- No production cutover; PostgreSQL remains opt-in/test-only.
- No commit created (working tree only, per instructions).
- No WAL archiving/PITR rehearsal (L7 — documented procedure only).
- SQLite code, domain classes, routes, and legacy migrations untouched.
