# Phase 4C.0C Risks, Assumptions, and Unresolved Decisions

## Risk Register (from Architecture Doc §11)

| ID | Risk | Likelihood | Impact | Mitigation (Phase) |
|----|------|-----------|--------|-------------------|
| R1 | Async flush subtly breaks "no success before commit" (e.g., handler ends response via `res.end()` bypassing patched `send`, or middleware ordering) | Medium | **Critical** | Ported failure-injection suite includes all 6 scenarios (4C.2); boundary patch covers `send`/`json`/`end`; ordering test asserts middleware before routes (4C.1). |
| R2 | In-memory-ahead-of-DB window visible under multi-process traffic: process A mutates, flush fails, process B reads stale DB | Medium | High | Delta-replay self-heals on next flush; documented as accepted design property (parity with frozen release); evaluate read-your-writes cache contract in 4C.2 review. |
| R3 | RLS misconfiguration (policy missing on backing table, `BYPASSRLS` role used by app, pooled-connection context leak) leaks cross-tenant data | Low | **Critical** | `FORCE RLS` + `NOBYPASSRLS` app role + per-transaction `set_config` (§5.1, §9); dedicated adversarial tests in 4C.2 (raw SQL cross-tenant attempts); migration asserts policy existence. |
| R4 | Data migration silently alters/drops rows (orphan tasks, hold spanning tenants, audit entries without tenant, `Set` unpacking bugs) | Medium | **Critical** | Hash/count verification per table (§8.4); quarantine-report-never-drop rule (§10); rehearsal on production-like copy before any cutover approval. |
| R5 | Correction-history mutation via adapter bug overwrites `original_value` | Low | **Critical** | Column-level grants (§5.3); frozen "original OCR never overwritten" test re-run on PostgreSQL; migration hash check on `original_value`. |
| R6 | Cutover rollback after traffic resumes loses post-cutover PostgreSQL mutations (SQLite has no record) | Medium | High | Freeze-window cutover (§8.5); go/no-go hash gate before traffic; rollback decision deadline communicated in runbook. |
| R7 | Performance regression: per-mutation transaction + pool checkout vs. SQLite full-rewrite on small state | Medium | Medium | Phase 4C.2 benchmarks vs. 4B.2 baselines (p50 6.4 / p95 9.9 / p99 93.9 ms); pool sizing + `statement_timeout` tuning (§9); acceptance gate in 4C.5. |
| R8 | `node:sqlite` removal changes test ergonomics (no `:memory:` DB; crash-recovery subprocess tests need real server) | High | Low | Disposable per-suite PostgreSQL databases in CI (4C.1); SQLite tests retained until 4C.5 gate. |
| R9 | Schema drift: hand-written SQL in adapter diverges from migration files over time | Medium | Medium | Migrations are schema source of truth; CI applies 0001..HEAD to blank DB and runs full suite (4C.2). |
| R10 | Legal-hold `Set` semantics lost in join-table round-trip (duplicate/missing membership changes delete-protection) | Low | High | Round-trip test: hold apply/release across restart (domain-coverage ported); migration per-hold count verification (§8.4). |
| R11 | Driver/dependency supply-chain (`pg` new dependency) | Low | Medium | Pin version, audit at 4C.1 gate; no ORM (smaller surface). |
| R12 | Operational: running PostgreSQL (backups, PITR, pooling, upgrades) is new operational burden vs. a file | High | Medium | §7 procedures + restore drills as acceptance gates; hosting/managed-service decision required before 4C.4 approval. |
| R13 | Response lifecycle: new middleware patterns introduce latent bugs (flush order, guard interactions, edge cases with `finish` event) | Medium | Medium | Exhaustive test suite in 4C.2 covers all response method combinations, duplicate flush prevention, headers-sent checks, client disconnect scenarios, streaming paths. Pair programming review before 4C.1 gate. |
| R14 | Tenant provisioning: new tenant created between `set_config` and flush causes RLS mismatch | Low | Medium | Tenant context set **inside** flush transaction (after authentication, before any mutation). If tenant created mid-request, request's tenant is the one authenticated at start; new-tenant flows use separate request path. Startup test in 4C.1 asserts no tenant leakage across requests. |

---

## Assumptions

1. **No business operation spans tenants** — Each mutation affects exactly one tenant (the document's `tenant_id`). The domain design enforces this (e.g., `review_task.documentId` determines tenant; `CorrectionStore` scoped by document).

2. **Domain interfaces remain frozen** — `DocumentRepository`, `WorkflowEngine`, `CorrectionStore`, `AuditTrail` classes and their public methods are not modified. All persistence logic stays in the adapter layer.

3. **HTTP adapters (routes) use `res.send()`/`res.json()`** — The durability boundary assumes standard Express response patterns. Streaming routes are explicitly excluded.

4. **`pg` driver availability** — The reference `pg` (node-postgres) driver is assumed available and auditable. No ORM/query builder is used.

5. **PostgreSQL 14+** — Sequence, `FOR UPDATE`, JSONB, RLS, and generated columns are available.

6. **Managed or self-hosted PostgreSQL** — The organization will decide between managed service (RDS/Aurora/CloudSQL) and self-hosted before Phase 4C.4. This affects backup, HA, and PITR implementation details.

7. **CI/CD can provision disposable PostgreSQL instances** — Required for Phase 4C.1 test scaffolding.

8. **Node.js 22+** — Required for `pg` driver and async/await patterns.

---

## Unresolved Decisions (Require Resolution Before Phase 4C.4)

| Decision | Status | Blocker For |
|----------|--------|-------------|
| **PostgreSQL hosting model** (managed vs. self-hosted) | Pending | 4C.4 (backup/HA/PITR implementation) |
| **`pg` driver version pin** | Pending (4C.1 gate) | 4C.1 scaffolding |
| **CI/CD disposable database provisioning strategy** | Pending (4C.1 gate) | 4C.1 test runs |
| **Reverse migration procedure design** | Assessed but not detailed (separate reviewed phase) | 4C.4 rollback path |
| **Production `statement_timeout` value** | Default 30 s proposed; requires tuning | 4C.2 benchmarks |
| **Pool sizing formula** | `max = max_connections_budget / app_instances`; requires infra input | 4C.1 scaffolding |
| **Audit sequence reset on PITR** | Sequence state not preserved by PITR; requires operational decision | 4C.5 acceptance |

---

## Critical Dependencies on Independent Review

The following cannot proceed without explicit approval of the architecture document:

1. **Adding `pg` dependency** to `package.json` (Phase 4C.1)
2. **Creating migration `0001` SQL files** (Phase 4C.2)
3. **Writing `PostgresPersistenceManager` implementation** (Phase 4C.1)
4. **Rewriting `write-through.js` durability boundary** (Phase 4C.2)
5. **Building `migrate-sqlite.js` tool** (Phase 4C.3)
6. **Any CI/CD changes for PostgreSQL test runs** (Phase 4C.1)
7. **Provisioning staging PostgreSQL instance** (Phase 4C.2+)

---

## Known Gaps in This Architecture Assessment

1. **Explicit migration rollback test** — The reverse migration (`migrate-sqlite.js` in reverse mode) is assessed as a separate reviewed phase; its detailed procedure and acceptance criteria are not yet written.

2. **`audit_log_seq` behavior after PITR** — PostgreSQL sequences are not WAL-logged in a way that guarantees state after point-in-time recovery. If PITR restores to a point before sequence advancement, `nextval` may return previously-used values. Operational procedure for sequence reset after PITR is TBD.

3. **Multi-process `saveLock` alternative** — The single-process boolean `saveLock` is replaced by PostgreSQL transactions + `SELECT ... FOR UPDATE`. Cross-process flush overlap is handled by the DB, but the async mutex in the boundary (§3.2) only serializes within one process. The design assumes this is sufficient; adversarial testing in 4C.2 will validate.

4. **`NullPersistenceManager` behavior with `PERSISTENCE_BACKEND=postgres`** — Currently `NullPersistenceManager` is returned when `PERSISTENCE_ENABLED=false`. The architecture assumes `PERSISTENCE_BACKEND` is only consulted when persistence is enabled. This should be validated in 4C.1.

---

*This document extracts the risk register and assumptions from `PHASE4C_ARCHITECTURE.md` §11–12. The definitive text is in the architecture document.*
