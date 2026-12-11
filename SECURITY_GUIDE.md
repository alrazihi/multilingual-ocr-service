# Security Guide — Multilingual OCR Service

## 1. Authentication

| Method | Header | Notes |
|--------|--------|-------|
| API Key | `x-api-key` | Comma-separated list in `API_KEYS` env var |
| OAuth2 / Bearer | `Authorization: Bearer <jwt>` | Verified against `OAUTH_ISSUER` and `OAUTH_SECRET` |

Configure `.env`:

```
API_KEYS=key-1,key-2,key-3
OAUTH_ISSUER=https://auth.company.com/realms/ocr
OAUTH_SECRET=<jwt-signing-secret>
CORS_ORIGINS=https://ui.company.com,https://monitor.company.com
```

## 2. Authorization — RBAC

Roles and permissions:

| Role | Permissions |
|------|-------------|
| guest | document:read |
| reader | document:read |
| writer | document:read, document:write |
| reviewer | document:read, document:write, document:review |
| editor | document:read, document:write, document:delete |
| admin | document:read/write/delete/archive/retain/hold; pipeline:create/execute; tenant:manage; webhook:manage; system:admin |
| operator | document:read/write; pipeline:execute; tenant:manage |

The `RoleManager` (`src/security/rbac.js`) maps principals (users / API keys) to roles per tenant. `rbacMiddleware` enforces `checkPermission` / `requirePermission` on protected routes.

Example: `POST /pipelines` requires `pipeline:create`; `GET /executions/:id` requires `document:read`.

## 3. Tenant Isolation

- Every document is owned by exactly one `tenant_id` (column + index)
- Queries always filter `WHERE tenant_id = $1` (application-level enforcement, not only DB RLS)
- `DocumentRepository.getDocument()` returns `null` if `tenant_id` does not match
- Webhook delivery records include `tenant_id` context
- No cross-tenant search results

## 4. Encryption

### 4.1 In Transit

- All API traffic over TLS (use reverse proxy: nginx, Traefik, or cloud load balancer)
- CORS restricted to configured origins (no wildcard `*`)
- Credentials not embedded in remote URLs (audit check in tests)

### 4.2 At Rest

- AES-256-GCM field encryption via `src/security/rbac.js` `SecretManager`
- Configure encryption keys:

```
SECRET_ENCRYPTION_KEYS=v1:<hex-32-byte>,v2:<hex-32-byte>
```

- `encrypt()` / `decrypt()` — key rotation supported (decrypt uses `keyId` prefix; encrypt uses default key)
- Database metadata, document metadata JSONB, and storage keys are encrypted before persistence
- Ephemeral key warning: without `SECRET_ENCRYPTION_KEYS`, an ephemeral key is generated — data will be unrecoverable after restart

## 5. Secret Management

- Secrets come **only** from environment variables at runtime
- No secrets committed to source control (`.gitignore` covers `.env`, `*.key`, `*.pem`)
- No secrets logged (`console.error` sanitized; error responses strip `err.message`)
- Rotate keys: add new `SECRET_ENCRYPTION_KEYS` version, re-encrypt on read, keep old key for decryption

## 6. Audit Logging

- Every document lifecycle event is recorded in `audit_log` table: action, details, user_id, ip_address, user_agent, timestamp
- Audit trail is append-only (no UPDATE/DELETE on `audit_log`)
- Per-document trail: `DocumentRecord.getAuditTrail(documentId)`
- Global trail: `DocumentRepository.getAuditLog(filter)` — filter by tenant, action, date range

## 7. Retention & Legal Hold

- `RetentionPolicy` — conditions + action (`archive` / `delete`), evaluated via `evaluateRetention()` scheduled job
- `LegalHold` — blocks `archive`, `delete`, and status changes to `deleted` / `archived` until released
- Document metadata includes `retention_policy` and `legal_hold` fields

## 8. Secure Temporary Storage

- Uploads go to `/app/uploads` (Docker volume) — no world-writable host paths
- Temp files are deleted immediately after processing (see `finally` blocks in `app.js` routes)
- Buffer-based OCR processing avoids writing raw PDFs to disk where possible

## 9. Least-Privilege Execution

- Docker runtime user: `ocr` (non-root, no shell login)
- `tini` as PID 1 for signal forwarding / zombie reaping
- File permissions: `0644` config, `0700` uploads/log dirs owned by `ocr`
- `cmd` runs as `node app.js` — no `sudo` inside container

## 10. Operational Security Checklist

- [ ] `.env` values set for all secrets (no defaults in production)
- [ ] CORS origins restricted
- [ ] API keys rotated quarterly
- [ ] Encryption keys backed up (offline)
- [ ] Audit retention policy defined
- [ ] Legal hold applied to documents under investigation
- [ ] Non-root user enforced in Docker and native installs
