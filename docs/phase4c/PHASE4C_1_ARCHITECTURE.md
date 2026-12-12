# Phase 4C.1 — PostgreSQL Adapter Architecture

Status: Gates 1–5 implemented and verified. Domain classes, routes, and
the SQLite pathway are unchanged; PostgreSQL is selected only explicitly
and remains test-only in this phase.

## Backend selection (`src/modules/persistence/index.js`)

Precedence, fail-closed:

1. `opts.backend` / `PERSISTENCE_BACKEND=postgres|sqlite|null` — explicit.
2. `POSTGRES_ENABLED=true` → PostgreSQL.
3. Otherwise legacy SQLite (or `null`).

`DATABASE_URL` alone never selects PostgreSQL (X7).
`PERSISTENCE_BACKEND=postgres` without `POSTGRES_ENABLED=true` or a valid
`DATABASE_URL` fails closed at construction. Exactly one manager instance
is constructed; there is no dual-write and no fallback.

## Modules (`src/modules/persistence/postgres/`)

| File | Responsibility |
|---|---|
| `config.js` | Env parsing/validation, secret redaction helpers |
| `errors.js` | `PgPersistenceError` taxonomy mapped from SQLSTATEs (`conflict`, `ambiguous_commit`, `unavailable`, `insufficient_privilege`, …) |
| `pool.js` | `pg` pool wrapper: classified connect/query, `withTransaction`, `withCommitClassification` (COMMIT errors → `ambiguous_commit`, never retried) |
| `migrate.js` | Checksummed transactional migration runner + ledger |
| `serialize.js` | Singletons ⇄ plain state, snapshot/restore, tenant-attributed diffing |
| `pg-persistence-manager.js` | Tenant-slice persistence: optimistic `row_version` checks (`SELECT … FOR UPDATE`), `operations` replay, `saveAll`/`loadAll`/`persistTenantSlice` |
| `durable-boundary.js` | Gate 4 Express boundary (below) |

## Transaction unit

One tenant slice + one `operations` row commit in **one** PostgreSQL
transaction. A request whose diff spans multiple tenants is rejected (500)
before commit (X4). The shutdown flush is sequential per tenant and
explicitly reported.

## Durable boundary (Gate 4)

`createPostgresDurableMiddleware` wraps every mutation request:

- Routes keep calling the unchanged domain code; the boundary intercepts
  `res.send`, `res.json`, `res.end`, `res.write`, and `res.writeHead`.
  Success bytes are released only after COMMIT.
- Node's implicit-header path (`_implicitHeader → this.writeHead()`,
  `OutgoingMessage.end → this.write()`) re-enters the patched methods
  during delivery; those re-entries pass through synchronously so framing
  is never deferred (this was the root cause of the Gate 4 raw-body bug).
- An in-process async mutex serializes PostgreSQL mutations (single
  serving process, L1). Optimistic conflicts surface as 409 after
  rollback + snapshot restore + tenant reload.
- Before the handler runs, a plain-state snapshot is captured. On any
  flush failure/conflict/ambiguity-not-committed, singletons are restored
  from the snapshot and all derived indexes rebuilt
  (`searchIndex`, `versionIndex`, `docTasks`, `userTasks`, `versionMap`,
  `byType`, audit entries) — fixing by construction the frozen SQLite
  loader defects D2/D3 for the PostgreSQL path.
- `res.writableEnded` is never treated as disconnect proof and there is
  no header-sent escape hatch (X2). Delivery write failures after a
  durable outcome are logged and swallowed, never crash the process.

## Idempotency

Optional `Idempotency-Key` header → `operations` row keyed
`(tenant_id, operation_key)` storing a SHA-256 fingerprint of
method/URL/canonical body and the actor id (user subject, or SHA-256 of
`apikey:<key>` — raw API keys are never stored). Replay returns the stored
status/body with no re-execution; fingerprint or actor mismatch → 409.

## Ambiguous COMMIT

If COMMIT's outcome is unknown (connection lost during commit), the
boundary reconciles by looking up the `operations` row (or, without a key,
by re-reading the tenant slice): found-committed → success bytes;
not-found → restore snapshot + 500. It never blindly retries the mutation.

## Restart hydration

`loadAll` enumerates tenants via `list_tenant_ids()` (SECURITY DEFINER,
granted only to `ocr_app`), loads each tenant slice under its RLS context,
rebuilds every derived index, and records per-row `row_version`s for
optimistic concurrency. Proven by the Gate 5 restart test and the Gate 6
migrated-database reload test.
