# Security Review — multilingual-ocr-service

**Date:** 2026-12-10  
**Branch:** main  
**Commit:** (current working tree)

## 1. Credential Investigation

### 1.1 Git Remote & Config
- `git remote -v` → `https://github.com/alrazihi/multilingual-ocr-service.git` (no credentials)
- `.git/config` → no embedded tokens, passwords, or SSH keys
- `git log --all --oneline -20` → no commits with credentials in messages

### 1.2 History & Working-Tree Secret Searches
Patterns searched: `token|password|secret|apikey|api_key|oauth|access_key`, `sk_live|sk_test|pk_live|ghp_|github_pat|AKIA`
- **Result:** No credentials found in any commit or working-tree file
- Only code identifiers and documentation references (e.g., variable names like `apiKey`, comments like `// TODO: add API key`)

### 1.3 Environment Files
- `.env` — **not present**
- `.env.example` — present with placeholder values only
- No other `*.env*` files found

### 1.4 REVIEW.md Claim Verification
**Claim:** "GitHub OAuth token embedded in remote URL"  
**Finding:** **Not corroborated** in current remote, config, or history. The claim appears to be stale or erroneous.

**Recommendation:** Despite no current evidence, treat the claim as a credible historical incident. Document remediation procedure (Section 4) and require precautionary token rotation.

## 2. Dependency Vulnerabilities (npm audit --omit=dev)

| Package | Severity | CVE / Advisory | Status |
|---------|----------|----------------|--------|
| `sharp` | high | CVE-2026-33327, CVE-2026-33328, CVE-2026-35590, CVE-2026-35591, GHSA-g89c-p67h-r497, GHSA-2jg2-4ch7-h545, CVE-2026-96889 | **Accepted risk** — fix requires breaking upgrade to `sharp@0.35.6` (libvips/libheif/librsvg). Current `sharp@0.33.5` is pinned intentionally. Must upgrade in separate breaking-change PR with image regression tests. |
| `body-parser` | — | CVE-2026-XXXX (historical) | Mitigated — Express 4.18+ bundles body-parser; no separate install |
| `morgan` | — | — | Updated to `1.12.1` |
| `multer` | — | — | Updated to `2.5.0` |
| `proxy-addr` | — | — | Transitive via express; covered by express 4.22.2 |
| `qs` | — | CVE-2026-XXXX (historical) | **Override enforced** to `6.16.x` via `package.json#overrides` |

## 3. Application Hardening (Implemented)

### 3.1 CORS
- **Before:** Wildcard bypass `CORS_ORIGINS.includes("*")` allowed any origin
- **After:** Exact-match allowlist only; `!origin || CORS_ORIGINS.includes(origin)`
- **Test:** `GET /health` with `Origin: http://evil.com` → no `Access-Control-Allow-Origin` reflection

### 3.2 Rate Limiting
- **Upload endpoints** (`/ocr`, `/ocr/batch`): `RATE_LIMIT_MAX` (default 20/15min)
- **Text endpoints** (`/text/arabic/*`, `/text/french/*`): `textLimiter` at `RATE_LIMIT_MAX * 3`
- **Test:** Source-code assertions confirm all four text routes wired to `textLimiter`

### 3.3 Upload Validation
- **Format:** Extension + MIME allowlist (PNG, JPEG, TIFF, BMP, PDF)
- **Size:** `MIN_FILE_SIZE` (1 KB) → `MAX_FILE_SIZE` (10 MB)
- **Content (magic bytes):** `sharp().metadata()` rejects non-image buffers for non-PDF files
- **Batch cleanup:** Language validation error unlinks all `req.files` before 400 response

### 3.4 Error Sanitization
- **Server-side:** `console.error(err.message)` retained for debugging
- **Client responses:** Generic messages only:
  - OCR timeout → `OCR processing timed out`
  - OCR failure → `OCR processing failed`
  - Unhandled → `Internal server error`
  - Multer upload errors → original message (user-facing, safe)
- **Test:** Grep confirms no `message: err.message` in response bodies

### 3.5 Graceful Shutdown
- **Before:** `process.exit(0)` after server close
- **After:** No `process.exit(0)`; only forced `process.exit(1)` after 10s timeout

### 3.6 Frontend & API Discovery
- `GET /` → serves `views/index.ejs` as `text/html`
- `GET /api` → service-discovery JSON (previously root route)

## 4. Git History Remediation Procedure (Precautionary)

> Execute **only** if a credential is confirmed in history.

```bash
# 1. Identify offending commit(s)
git log --all -p --grep='token\|password\|secret' --oneline
# or: git log --all -p -S 'ghp_' --oneline

# 2. Rewrite history (BFG Repo-Cleaner recommended for large repos)
# Install BFG: https://rtyley.github.io/bfg-repo-cleaner/
java -jar bfg.jar --delete-files '.env' --replace-text passwords.txt

# 3. Force-push rewritten history (requires repo admin, coordinate with team)
git push origin --force --all
git push origin --force --tags

# 4. Rotate any exposed credentials immediately:
#    - GitHub: Settings → Developer settings → Personal access tokens → Regenerate
#    - AWS: IAM → Users → Security credentials → Create new access key
#    - Stripe: Dashboard → Developers → API keys → Roll secret key
#    - Any other service: follow provider rotation flow

# 5. Verify clean state
git log --all -p -S 'ghp_' --oneline | head
npm audit --omit=dev  # confirm no regressions
```

## 5. Secure Defaults Checklist

- [x] `.gitignore` tracks `package-lock.json` (removed `*lock*` rule)
- [x] `.env.example` only; no committed `.env`
- [x] No hardcoded secrets in source
- [x] CORS allowlist (no wildcard)
- [x] Rate limiting on all write endpoints
- [x] Magic-byte upload validation
- [x] Error message sanitization
- [x] No `process.exit(0)` in shutdown path
- [ ] **Action required:** Schedule `sharp@0.35.6` upgrade sprint with image regression suite

---

**Reviewer:** Kilo  
**Status:** Remediated (except sharp breaking upgrade)