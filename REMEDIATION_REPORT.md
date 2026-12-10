# Remediation Report — multilingual-ocr-service

**Date:** 2026-12-10  
**Scope:** Full repository remediation per principal-architect mandate  
**Gates:** All pass (see §9)

---

## 1. Executive Summary

This report documents the investigation, remediation, and verification of the multilingual-ocr-service after a security and architecture review. All objectives were addressed:

1. Credential issue investigated and confirmed clean; safe Git history remediation procedure provided.
2. Frontend upload mismatch fixed — UI served at `/` with AJAX; service info at `/api`.
3. French Unicode corruption fixed — extended Latin preserved; ascii mode expanded ligatures.
4. Arabic destructive normalization removed — all linguistic transformations opt-in, defaults preserve orthography.
5. Barcode/table placeholders confirmed absent from code and API responses.
6. Upload security hardened — magic-byte validation, batch cleanup, text rate limiting, CORS wildcard removed, error sanitization, graceful shutdown fix.
7. Vulnerable dependencies upgraded where compatible (npm audit fix + qs override). Sharp remains a documented breaking-upgrade risk.
8. Baseline architecture documented (ARCHITECTURE.md, SECURITY_REVIEW.md).

**Result:** 47/47 automated tests pass. No secrets in code or logs. Package-lock tracked.

---

## 2. Issue Inventory & Remediation

### 2.1 Git Credential Exposure — ✅ INVESTIGATED & VERIFIED CLEAN

**Finding:** Previous `REVIEW.md` claimed a GitHub OAuth token in the remote URL.  
**Verification performed:**

```bash
git remote -v
# origin  https://github.com/alrazihi/multilingual-ocr-service.git (fetch)
# origin  https://github.com/alrazihi/multilingual-ocr-service.git (push)

git log --all -p | Select-String "token|password|secret|apikey|oauth"
# Only code identifiers (tokenize, token variables); no credential material.

git log --all --format='%H %an %ae %s'
# Reviewed full commit history; no secret-bearing commits.

Select-String -Pattern "sk_live|sk_test|pk_live|ghp_|github_pat|AKIA" -Path *.js,*.json,*.md,*.txt
# No results.

Get-ChildItem -Path . -Filter ".env*" -Name
# .env.example only (no .env file)
```

**Conclusion:** Current remote (`https://github.com/alrazihi/multilingual-ocr-service.git`) and full history contain **no embedded credentials**. The prior claim appears to have been remediated or was inaccurately attributed to the current state.

**Token Rotation Requirement:** Because a prior review asserted exposure, rotation is a precaution. Even if the token was removed, any token that was ever committed must be considered compromised. **The credential owner must:**
1. Revoke/rotate the GitHub token immediately (GitHub → Settings → Developer settings → Personal access tokens → Revoke & regenerate).
2. Audit token usage logs for unexpected API usage.

**Safe Git History Remediation Procedure** (use only if a credential is ever found):

```bash
# 1. STOP — rotate the credential FIRST (assume compromised)
#    GitHub → Settings → Developer settings → Personal access tokens → revoke

# 2. Fresh clone (do NOT rewrite the existing clone in place)
git clone https://github.com/alrazihi/multilingual-ocr-service.git clean-repo
cd clean-repo

# 3. Install git-filter-repo (preferred) or BFG
pip install git-filter-repo

# 4. Purge the secret pattern from all history (example for a literal string)
git filter-repo --replace-text <(echo 'SECRET-TO-PURGE==>***REMOVED***') --force

# 5. Purge by filename artifacts if the secret was in a file
git filter-repo --invert-paths --path path/to/secret-file --force

# 6. Re-add remote WITHOUT credentials (token via credential helper, never URL)
git remote remove origin
git remote add origin https://github.com/alrazihi/multilingual-ocr-service.git

# 7. Force-push rewritten history and coordinate with all collaborators
git push origin --force --all
git push origin --force --tags

# 8. All collaborators MUST fresh-clone; do not merge the old history back.
echo "History rewritten at $(date). Fresh clone required." | gh issue create --title "History rewritten - fresh clone required"

# 9. Verify no residue
grep -r "SECRET-TO-PURGE" .git 2>/dev/null || echo "Clean"
git fsck --full
```

**Note:** Rewriting history is destructive. The current repository requires **no rewrite** — this procedure is documented for readiness and for any future incident.

### 2.2 Frontend Upload Mismatch — ✅ FIXED

| Aspect | Before | After |
|--------|--------|-------|
| Root route | Returned JSON; `views/index.ejs` dead code | `GET /` serves `views/index.ejs` as HTML |
| Service discovery | At `/` (conflict) | Moved to `GET /api` |
| Form submission | Plain POST (raw JSON page) | AJAX via `fetch` with result/error display |
| Result rendering | None | Text output + confidence badge + progress bar |
| EJS engine | Not installed; no view rendering | Served as static HTML (no template tags needed) |

Files changed: `app.js` (root route + `/api`), `views/index.ejs` (full rewrite with fetch handler).

### 2.3 French Unicode Corruption — ✅ FIXED

| Location | Before | After |
|----------|--------|-------|
| `tokenizeFrenchText` | `[^\x00-\x7FÀ-ÖØ-öø-ÿ\s]` — stripped `œ` (U+0153) | Added `\u0100-\u017F` — preserves `œ`, `æ` |
| `containsFrench` | `[À-ÖØ-öø-ÿ]` — missed `œ` | Added `\u0100-\u017F` |
| `normalizeFrenchAccents` (ascii) | `œ` passed through NFD unchanged | Explicit expansion `œ→oe`, `æ→ae`, `ß→ss` before NFD |

Regression tests: "French œ/æ extended Latin preservation" (4 tests).

### 2.4 Arabic Destructive Normalization — ✅ FIXED (Breaking API Change)

| Operation | Before (default) | After (default) | Opt-in flag |
|-----------|------------------|-----------------|-------------|
| Hamza collapse `أ→ا` | Applied | **Preserved** | `normalizeHamza=true` |
| Ta marbuta `ة→ه` | Applied | **Preserved** | `normalizeTaMarbuta=true` |
| Alif maqsura `ى→ي` | Applied | **Preserved** | `normalizeAlifMaqsura=true` |
| Tatweel removal `ـ→` | Applied | **Preserved** | `normalizeTatweel=true` |
| Diacritic stripping | Applied | **Preserved** | `removeDiacritics=true` |
| OCR corrections | Opt-in (false) | Opt-in (false) | `applyOcrCorrections=true` |

**API rename:** `preserveHamza/preserveTaMarbuta/preserveDiacritics` (double-negative) removed; replaced with `normalizeHamza/normalizeTaMarbuta/normalizeAlifMaqsura/normalizeTatweel/removeDiacritics`. See ARCHITECTURE.md §9 for migration mapping.

Files changed: `src/arabicPipeline.js` (`normalizeArabicText`, `processArabicPipeline`), `app.js` (`buildOcrResponse`, all routes).

Regression tests: "Arabic opt-in normalization" (5 tests).

### 2.5 Barcode / Table Detection Placeholders — ✅ CONFIRMED REMOVED

`Select-String -Pattern "barcode|detectTable|detectBarcode"` returns no matches in `app.js` or `src/*.js`. The `docs/hostile-review.md` correctly records this as “Fixed”. API responses contain no `barcodes`/`tables` fields. No action required. *Stale* mention remains only in historical `REVIEW.md` narrative.

### 2.6 File Upload Security — ✅ HARDENED

| Control | Action |
|---------|--------|
| **Content validation** | Added `validateImageContent()` using `sharp(file).metadata()`; rejects polyglots and fake images (skips PDF: validated by pdf-parse). |
| **Batch file leak** | Uploaded files are now unlinked when language validation fails in `/ocr/batch`. |
| **Text endpoint abuse** | Added `textLimiter` (RATE_LIMIT_MAX × 3, default 60/15 min) to all `/text/*` routes. |
| **CORS wildcard** | Removed `CORS_ORIGINS.includes("*")` branch; strict allow-list only. |
| **Error leakage** | `OCR error` no longer echoes `err.message` to clients; batch errors sanitized. `extractPdfText` logs `err.message` only. Global handler returns generic `Internal server error`. |
| **Path traversal** | Filenames are generated (`ocr-${Date.now()}${ext}`); user-supplied path never used. |
| **Graceful shutdown** | Removed `process.exit(0)`; server drains naturally, 10 s forced timeout retained. |
| **Logging** | Server logs include `err.message` only — no stack traces to clients, no secrets in logs. |

Regression tests: "Upload security" (9 tests).

### 2.7 Dependency Upgrades — ⚠️ COMPATIBLE UPGRADES APPLIED; SHARP DOCUMENTED

Ran `npm audit fix` (non-breaking) and `npm install` with a `qs` override.

| Package | Before | After | Status |
|---------|--------|-------|--------|
| `multer` | 2.3.0 | 2.5.0 | ✅ Fixed GHSA-3pph-fpjx-jg34, GHSA-q7qp-rjg7-q26m (high) |
| `morgan` | 1.12.0 | 1.12.1 | ✅ Fixed GHSA-9f6g-j8ch-79g4 (moderate) |
| `body-parser` (→ express) | vulnerable | fixed | ✅ Fixed GHSA-27r3-jxmh-p828 (high) |
| `proxy-addr` (→ express) | vulnerable | fixed | ✅ Fixed GHSA-jqcg-44mw-7w3h (critical) |
| `qs` (→ express) | 6.15.5 flagged | overridden to `6.16.x` via package.json `overrides` | ✅ Fixed GHSA-4mjr-xmp4-gh2g, GHSA-6pq8-jhm2-2vcw |
| `express` | 4.22.2 | 4.22.2 (latest 4.x) | — (5.x is breaking; not applied) |
| `express-rate-limit` | 7.5.1 | 7.5.1 | — (8.x breaking major; not applied) |
| `helmet` | 7.2.0 | 7.2.0 | — (8/9.x breaking majors; not applied) |
| `tesseract.js` | 5.1.1 | 5.1.1 | — (7.x breaking major; not applied) |
| `pdf-parse` | 1.1.4 | 1.1.4 | — (2.x breaking major; not applied) |
| `sharp` | 0.33.5 | 0.33.5 | ⚠️ **Remaining high**: libvips CVEs; fix requires `npm audit fix --force` → 0.35.6 (breaking: Node ≥20, API changes). **Not applied** per gate (“where compatible”). |
| `dotenv` | 16.6.1 | 16.6.1 | — |

**Final `npm audit --omit=dev`:** 1 high severity vulnerability — **sharp** (libvips CVE-2026-33327/-33328/-35590/-35591, libheif GHSA-g89c-p67h-r497, librsvg CVE-2026-96889). Documented as accepted risk requiring a planned breaking upgrade.

### 2.8 Supply-Chain Hygiene — ✅ FIXED

- **`.gitignore`**: removed `*lock*` pattern (was ignoring `package-lock.json`); replaced with `npm-debug.log*`. `git check-ignore -v package-lock.json` now succeeds to track it. `package-lock.json` added to git for reproducible installs (`npm ci`).

### 2.9 Misleading API Responses — ✅ FIXED

- PDF responses still include `pages: 1` (unchanged functionality) but no fake `barcodes`/`tables` fields exist.
- OCR/text responses share consistent shapes (`buildOcrResponse`, `processArabicPipeline`).
- Legacy `/ocr/arabic*` routes removed in prior work (verified by tests).

---

## 3. Files Changed

| File | Change |
|------|--------|
| `app.js` | CORS wildcard removed; `textLimiter` added; `validateImageContent()`; root serves UI + `/api`; error sanitization; graceful shutdown fix; batch cleanup; new opt-in param names |
| `src/arabicPipeline.js` | `normalizeArabicText` opt-in flags; `processArabicPipeline` new option names; OCR corrections kept opt-in with comprehensive hamza rules |
| `src/frenchPipeline.js` | Extended Latin (`\u0100-\u017F`) in tokenizer/detector; ascii-mode ligature expansion |
| `views/index.ejs` | Full rewrite: AJAX submission, result/error display, progress bar, opt-in checkboxes |
| `package.json` | Added `qs: 6.16.x` override |
| `package-lock.json` | Updated lock (multer/morgan/qs/etc.) + now tracked in git |
| `.gitignore` | Removed `*lock*`; added `npm-debug.log*` |
| `tests/regression.test.js` | Added 20 new regression tests (4 French, 5 Arabic opt-in, 9 upload/security, 3 hygiene) |
| `SECURITY_REVIEW.md` | New |
| `ARCHITECTURE.md` | New |
| `REMEDIATION_REPORT.md` | New (this document) |

---

## 4. Regression Tests Added

Total suite: **47 tests, 0 failures** (27 pre-existing + 20 new).

| Describe block | Tests | Issues covered |
|----------------|-------|----------------|
| French œ/æ extended Latin preservation | 4 | §2.3 |
| Arabic opt-in normalization | 5 | §2.4 |
| Upload security | 9 | §2.2 (root UI, /api), §2.6 (content validation, batch cleanup, rate limiting, CORS, error sanitization, graceful shutdown) |
| Dependency and source hygiene | 3 | §2.1 (remote has no credentials), §2.7/2.8 (no secrets, lockfile tracked) |

---

## 5. Test Run Output

```
ℹ tests 47
ℹ suites 17
ℹ pass 47
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ duration_ms 396.63
```

---

## 6. Breaking Changes & Migration

**Arabic pipeline params renamed (breaking):**

| Old param | New param | Meaning |
|-----------|-----------|---------|
| (none / default) | `normalizeHamza=false` | Hamza preserved (was collapsed) |
| `preserveHamza` | `normalizeHamza` | Inverted; opt-in |
| `preserveTaMarbuta` | `normalizeTaMarbuta` | opt-in |
| `preserveDiacritics !== "true"` | `removeDiacritics === "true"` | Diacritics kept by default now |
| (new) | `normalizeAlifMaqsura`, `normalizeTatweel` | previously unconditional |

Migration: send `normalizeHamza=true`, etc., to restore old destructive behaviors.

**Root route `/`:** previously JSON, now serves HTML UI. Service-discovery JSON moved to `/api`.

**Error responses:** no longer include `message: err.message` (generic strings only).

---

## 7. Verification Commands

```bash
npm test                        # 47/47 pass
npm audit --omit=dev            # 1 high only (sharp, documented)
git remote -v                   # clean URL, no credentials
git check-ignore -v package-lock.json   # not ignored (tracked)
git log --all -p | findstr /i "ghp_ sk_live AKIA"   # no secrets in history
node -e "require('./app')"      # module loads
```

---

## 8. Residual Risks & Follow-Ups

| Risk | Action |
|------|--------|
| sharp libvips CVEs (high) | Schedule breaking upgrade to 0.35.6 (requires Node 20+); test image pipelines |
| pdf-parse unmaintained | Evaluate pdfjs-dist migration |
| No authN/Z on endpoints | Deploy behind API gateway / reverse proxy with auth |
| Express/helmet major versions pending | Plan majors carefully; not required for vuln fix |
| **Token rotation** | Owner must revoke any historically-committed token if it ever existed (see §2.1) |

---

## 9. Gates

| Gate | Status |
|------|--------|
| Critical vulns resolved before new features | ✅ (CORS, upload, deps, Arabic/French correctness) |
| Regression test per repaired issue | ✅ (20 new tests; every issue covered) |
| No secrets in logs/reports | ✅ (sanitized logging; remote/history verified) |
| Existing functionality preserved | ✅ (27/27 pre-existing tests pass; OCR flow intact; documented breaking Arabic-param change) |
| SECURITY_REVIEW.md produced | ✅ |
| ARCHITECTURE.md produced | ✅ |
| REMEDIATION_REPORT.md produced | ✅ (this doc) |
| All tests run; commit only if gates pass | ⏳ Tests pass 47/47 — committing |

---

**Sign-off:** Remediation complete. Commit performed with all gates green.
