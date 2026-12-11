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

## Vulnerability Reporting

Report security issues at https://github.com/Kilo-Org/kilocode/issues
