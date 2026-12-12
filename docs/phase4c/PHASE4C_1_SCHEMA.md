# Phase 4C.1 — PostgreSQL Schema

Status: foundation schema as implemented (Gates 2–3). PostgreSQL remains
opt-in/test-only in this phase; SQLite is still the production store.
Frozen commit: `c3a0c4ccc36b632a2cf6141134e608faee5e5259`.

## Migrations

Versioned, transactional, checksummed files in `backend/migrations/postgres/`:

| File | Contents |
|---|---|
| `0001_tenants_and_globals.sql` | `tenants`, `folders`, `retention_policies`, `legal_holds` (+ `.down.sql`) |
| `0002_documents.sql` | `documents`, `document_versions`, `legal_hold_documents`; version immutability trigger |
| `0003_workflow.sql` | `review_tasks`, `review_assignments`, `review_records` |
| `0004_corrections_audit_operations.sql` | `corrections` (+ immutability trigger), `audit_log`, `operations` |
| `0005_security.sql` | FORCE RLS policies on all tenant tables, `list_tenant_ids()`, grants |

The runner (`src/modules/persistence/postgres/migrate.js`) records each
applied version+checksum in `schema_migrations`, refuses unknown applied
versions and checksum drift, applies each migration in its own transaction,
and gates destructive down-migrations behind `ALLOW_DESTRUCTIVE_DOWN=true`
(function-level; the CLI exposes only up/status).

## Keys and references

- Every tenant-scoped table is keyed by composite `(tenant_id, id)`;
  child tables use composite foreign keys bound to the parent tenant with
  `ON DELETE RESTRICT` for history/audit/version/correction parents.
  Cascades that could destroy held/history/audit data are deliberately
  absent (X10).
- `documents.id` alone is never a PK; the same document id may exist in
  different tenants.
- `audit_log.seq` comes from a sequence (`nextval` default); allocation
  order is the order of `nextval` acquisition, never `MAX(seq)+1` (X5).
- `operations` PK is `(tenant_id, operation_key)` — the persisted
  idempotency record (X3).

## Column choices forced by the frozen domain

- `version >= 1` and `ocr_version >= 0` CHECKs mirror
  `DocumentVersion`/`DocumentRecord` (`version || 1`): domain version 0 is
  unrepresentable by construction.
- Enums are `TEXT` + `CHECK` (status/state/action/type), matching domain
  string unions (e.g. `draft`, `pending_ocr`, `in_progress`, `approved`).
- `documents.extracted_text TEXT` is stored verbatim; empty string is a
  valid, representable value (empty OCR is legal).
- Correction values are `JSONB` via a stringify-always encoding, preserving
  SQL `NULL` vs JSON `null` vs the string `"null"` exactly; the historical
  `"125.00"` string round-trips as a string, never a number.
- `documents.content TEXT`, `tags TEXT[]`, approval lists `TEXT[]`;
  assignments/records use surrogate identity ids so order is stable.
- Immutable rows (`document_versions`, correction content fields) are
  protected by triggers: content UPDATE/DELETE are rejected, lifecycle-only
  correction UPDATE is allowed; `audit_log` is append-only.

## Roles

Created once as superuser by `scripts/postgres-bootstrap-roles.sql`
(idempotent; passwords via `:'app_pw'` etc.):

| Role | Purpose | Key attributes |
|---|---|---|
| `ocr_app` | Serving process connections | `LOGIN NOBYPASSRLS`, non-owner |
| `ocr_migrator` | Schema owner; runs migrations/dumps | `LOGIN BYPASSRLS` (owner of FORCE-RLS tables) |
| `ocr_backup` | `pg_dump` privilege set | used only by backup tooling |

Startup hydration uses `SELECT list_tenant_ids()` — a `SECURITY DEFINER`
function granted only to `ocr_app` that returns tenant ids and nothing else.
The serving process is refused at `open()` when it connects as
`ocr_migrator` under `NODE_ENV=production` (Gate 7 test).

## Row-level security

- `ALTER TABLE ... FORCE ROW LEVEL SECURITY` on every tenant table in
  `0005_security.sql`, including for the owner.
- Policy predicate: `tenant_id = current_setting('app.tenant_id', true)`
  with an empty/missing context matching zero rows (fail closed).
- Every adapter query additionally carries an explicit
  `WHERE tenant_id = $1` predicate (defense in depth) and the transaction
  sets the context with `SELECT set_config('app.tenant_id', $1, true)`
  (transaction-local, first statement after `BEGIN`).
- `tenants` also carries the tenant-isolation policy (a tenant row is
  visible only under its own context); startup enumeration is via the
  definer function above, not a policy bypass.

Verified by `tests/postgres-rls.test.js` (Gate 3) and the privilege checks
in `tests/postgres-security-failure.test.js` (Gate 7).
