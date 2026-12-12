# Security model

Summary of the implemented controls. Policy and private reporting:
`SECURITY.md` (repository root). Deep dives:
`docs/security/security-guide.md`, `SECURITY.md`,
`docs/phase4c/PHASE4C_1_SECURITY.md`,
`docs/historical/SECURITY_REVIEW.md`.

## Authentication

- API keys via `x-api-key` header (`API_KEYS`, comma-separated) or
  HS256 Bearer JWTs signed with `OAUTH_SECRET`. Production requires
  `API_KEYS` to be set.
- A development fallback key exists only when
  `ALLOW_DEV_AUTH_FALLBACK=true` — never enable it in production.
- Implementation: `src/security/auth.js`, `src/security/middleware.js`.

## Authorisation

Deny-by-default RBAC (`src/security/rbac.js`, `permissions.js`):
`admin` (all), `approver` (review read/edit/approve/reject),
`reviewer` (review read/edit), `reader` (document read). Role
assignment maps keys/tokens to roles via `RBAC_ASSIGNMENTS`.

## HTTP hardening (default entry point)

- `helmet` security headers.
- CORS restricted to an explicit origin allowlist (`CORS_ORIGINS`;
  `app.js` has no wildcard branch — an origin is allowed only when
  listed, or when absent for non-browser clients). Allowed headers
  include `x-api-key` and `Authorization`.
- Rate limiting: uploads (`RATE_LIMIT_MAX`/`RATE_LIMIT_WINDOW_MS`)
  and text endpoints (3× upload limit) via `express-rate-limit`.
- Upload validation: extension/MIME allowlists, min/max size,
  Sharp content validation for images, language allowlist.
- JSON body limit 10 MB; text bodies 1 MB.

## Tenant isolation and data protection

- Domain access is tenant-scoped in both backends. PostgreSQL mode
  additionally enforces database-level FORCE row-level security for
  the non-owner `ocr_app` role, transaction-local tenant context,
  explicit tenant predicates and composite tenant-bound keys
  (`backend/migrations/postgres/`, `docs/phase4c/PHASE4C_1_SCHEMA.md`).
- Mutations write immutable version snapshots and append audit
  entries (who/what/when); legal holds block delete/archive.
- SQLite durability: restrict the `DATABASE_PATH` file to the
  service user (`chmod 600`); set `PERSISTENCE_REQUIRED=true` so
  production never silently falls back to in-memory storage.

## Secrets handling

- `.env` and credential files are git-ignored; only `.env.example`
  (placeholders) is tracked (`docs/development/coding-standards.md`).
- `docker-compose.prod.yml` has no default `API_KEYS` (required,
  fail-fast). Other compose defaults (`DB_PASSWORD` etc.) must be
  overridden — see `docs/deployment/docker.md`.
- The git remote was verified credential-free during the repository
  organisation (`https://github.com/alrazihi/sowft-docucore.git`).
  `docs/historical/SECURITY_REVIEW.md` §1 records the earlier
  investigation. If a token is ever exposed, revoke and rotate it —
  do not rewrite history to hide it.

## Known security-relevant debt

- `sharp` (≤0.35.5-rc.1 as installed) has a high-severity advisory
  (libvips/libheif/librsvg); the fix (`sharp@0.35.6`) is outside the
  current `^0.33.0` range. Tracked in the final organisation report;
  upgrade deliberately with tests, not via `npm audit fix --force`.
- `pdf-parse@1.1.1` is unmaintained (the `extractPdfText` Promise
  misuse that returned empty PDF text is fixed and regression-tested;
  the dependency itself should still be revisited — see
  `docs/architecture/ocr-pipeline.md`).
- No dependency pinning beyond `package-lock.json` + `npm ci` in CI;
  run `npm audit` in release process.
