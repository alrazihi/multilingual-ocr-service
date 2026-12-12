# SECURITY.md

## Authentication

Service access requires an API key via either:
- `x-api-key` header: `curl -H "x-api-key: <key>" http://localhost:5000/api/v1/documents`
- `Authorization: Bearer <token>` header (JWT)
- Dev fallback key `dev-key-123` when `ALLOW_DEV_AUTH_FALLBACK=true`

Keys are set via `API_KEYS` env var (comma-separated). Production requires this variable; missing it causes startup failure.

## RBAC

Role-based access control enforces deny-by-default:

| Role | Permissions |
|------|-------------|
| admin | all |
| approver | review:read, review:edit, review:approve, review:reject |
| reviewer | review:read, review:edit |
| reader | doc:read |

Review state transitions:
- `approve()`: `PENDING` → `APPROVED`
- `reject()`: `PENDING`/`IN_PROGRESS` → `REJECTED` (reason required)

## CORS

`x-api-key` is explicitly allowed in CORS `allowedHeaders`. Origins restricted to configured `CORS_ORIGINS`.

## Data Protection

- **SQLite persistence** (`PERSISTENCE_ENABLED`): stores data at `DATABASE_PATH`. Restrict file permissions to the service user only. The database file should NOT be world-readable or world-writable. Use OS-level file permissions (e.g., `chmod 600 ocr.db`).
- **Audit trail** (`AUDIT_LOG`): records all mutations (who, what, when) per document and globally. Audit entries are never silently deleted — they can only be blocked under active legal hold.
- **Legal hold** blocks delete/archive under active hold.
- **No secrets or credentials** logged or stored in SQLite.
- **PERSISTENCE_REQUIRED=true**: when this is set, the service will abort startup if the database cannot be opened, ensuring production does not silently run in in-memory mode and lose data on restart.

## Write-Through Persistence Security

The write-through persistence layer (`src/modules/persistence/write-through.js`) flushes
all domain state to SQLite on every mutation request (POST/PUT/PATCH/DELETE). Security
implications:

- **Authorization unchanged**: The middleware runs after authentication and RBAC checks;
  unauthorized mutations never reach `saveAll`.
- **Failure → 500, not silent**: If `saveAll` fails (DB unavailable, constraint violation,
  disk full), the client receives HTTP 500 and the original success payload is suppressed —
  no false "success" while data is unpersisted.
- **No new secrets stored**: Audit entries record action/user/timestamp only. No API keys,
  tokens, or credentials are written to SQLite.
- **GET/HEAD not flushed**: Read-only requests incur zero persistence overhead and no write
  path exposure.
- **Audit trail preserved**: All mutations produce audit entries both per-document
  (`auditTrail` map inside `documents.data`) and globally (`audit_log` table), ensuring
  complete mutation history survives restarts.

## PostgreSQL Persistence Security (Phase 4C.1, opt-in)

When PostgreSQL is explicitly enabled, tenant isolation is enforced by the
database (FORCE row-level security for the non-owner `ocr_app` serving role,
transaction-local tenant context, explicit tenant predicates, immutable
version/correction triggers, append-only audit). See
`docs/phase4c/PHASE4C_1_SECURITY.md` for the verified control set, including
migrator-as-server refusal in production and secret-redaction rules.
`DATABASE_URL` alone never enables PostgreSQL.

## Reporting a Vulnerability

Please do **not** open a public GitHub issue for security vulnerabilities.

Report privately through GitHub private vulnerability reporting for this
repository: <https://github.com/alrazihi/multilingual-ocr-service/security/advisories/new>
(if private reporting is unavailable in repository settings, contact the
repository owner via <https://github.com/alrazihi> instead).

Please include: affected version/commit, component, a minimal reproduction,
impact assessment, and any suggested fix. Reports are acknowledged on a
best-effort basis; allow reasonable time for a fix before public disclosure.

## Supported Versions

The project is a release candidate without a formal support policy yet.
Security fixes are applied to `main` and the active implementation branch;
users should upgrade to the latest published commit. Environments running
older commits should rebase/update rather than expect backports.

