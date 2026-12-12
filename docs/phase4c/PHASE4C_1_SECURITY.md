# Phase 4C.1 — Security Model and Verified Boundaries

Controls are enforced by the database, not by application convention:
the serving role cannot bypass them even if application code is wrong.

## Role separation

- Serving connections authenticate as `ocr_app` (`LOGIN`, `NOSUPERUSER`,
  `NOBYPASSRLS`, owns nothing). `ocr_migrator` owns the schema and is used
  only by migration/backup tooling. `ocr_backup` exists for dump privileges.
- `open()` refuses a production (`NODE_ENV=production`) serving
  connection authenticated as `ocr_migrator`
  (`insufficient_privilege`, Gate 7 test).
- Verified denied to `ocr_app` (Gate 7): reading `pg_authid.rolpassword`
  (`42501`), `TRUNCATE`, `DROP TABLE`. Table owners are `ocr_migrator`.

## Tenant isolation (FORCE RLS + explicit predicates)

- Every tenant table has FORCE row-level security (owner included) with
  policy `tenant_id = current_setting('app.tenant_id', true)`; a missing
  context matches zero rows.
- Adapter transactions set the context transaction-locally as the first
  statement after `BEGIN`, and every query also carries
  `WHERE tenant_id = $1` (defense in depth). Pooled-connection context
  leakage is covered by a Gate 3 test with `max=1`.
- Startup enumeration goes through `list_tenant_ids()` (SECURITY DEFINER,
  EXECUTE granted only to `ocr_app`), returning ids only.
- Injection-shaped identifiers are data: a tenant id of
  `x' OR '1'='1` round-trips literally with no cross-tenant visibility
  (Gate 7). All adapter SQL is parameterized.

## Immutability and append-only evidence

- `document_versions` content and correction content columns reject
  UPDATE/DELETE via triggers (lifecycle-only correction UPDATE allowed).
- `audit_log` is append-only; sequence allocation is by `nextval`, never
  `MAX(seq)+1` (X5).
- Composite FKs with `RESTRICT` prevent cross-tenant parents and prevent
  deleting documents that carry versions/audit/held evidence.

## Secrets handling

- Connection strings are parsed and validated by `config.js`; diagnostics
  pass through `redactConnectionString`/`redactSecrets`.
- Connection-failure errors never contain the supplied password
  (verified against an unreachable endpoint, Gate 7 — local trust auth
  makes a wrong-password probe meaningless, so the probe uses an
  unreachable port plus direct redaction assertions).
- Idempotency actor for API-key clients is
  `SHA-256("apikey:" + key)`; raw keys are never persisted.
- Test-harness role passwords are throwaway values for disposable
  clusters only (`PHASE4C_TEST_*_PASSWORD` overrides) and are documented
  as never for non-disposable use.

## Fail-closed selection

`DATABASE_URL` alone never selects PostgreSQL; explicit opt-in with a
missing/invalid URL fails closed (see `PHASE4C_1_ARCHITECTURE.md`).
Closed-pool operations classify as `unavailable` rather than succeeding
silently (Gate 7).

## Known residual risks (accepted for foundation phase)

- Single serving process (L1): the in-process mutex and optimistic
  `row_version` checks assume one writer process; multi-replica needs a
  reload/notify protocol (future phase).
- Domain objects without `tenantId` (task/policy/hold/audit, L2) rely on
  document linkage for attribution; unattributable entities fail closed.
- Automation registries and legacy `/ocr` routes sit outside the
  durability boundary exactly as in Phase 4B.2 (L5) — no coverage claimed.
