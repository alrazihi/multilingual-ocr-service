# Sowft DocuCore Rebranding Report

Date: 2026-12-12. Status: **branding branch pushed; GitHub repository
rename NOT performed** (no GitHub credentials in this environment).
No merge, no tag, no production changes of any kind.

## 1. Identity applied

- Product: **Sowft DocuCore** (organization/brand: Sowft; short name:
  DocuCore)
- Tagline: "Intelligent Document Processing, From Scanned Pages to
  Structured Information."
- Category: Multilingual Document Intelligence Platform
- Target repository: `alrazihi/sowft-docucore` (prepared, not yet renamed)
- Repository description prepared for GitHub:
  "Sowft DocuCore is a multilingual document intelligence platform for
  OCR, document processing, extraction, correction, review and
  enterprise-grade persistence."

## 2. Branch and commits

- Branding branch: `brand/sowft-docucore` (from
  `phase4c/4c1-postgresql-foundation` HEAD `f699c37`), **pushed** to origin.
- Commits: `2147834` (logo/social assets + package metadata),
  `428a3f6` (README/docs), `5b6883c` (UI/Docker/env presentation).
  This report follows in the next commit; see `git log`.
- `main` untouched at frozen `c3a0c4c`. No force-push. No history rewrite.

## 3. Assets (original designs)

- `assets/logo.svg` / `assets/logo.png` — original geometric "Core D"
  mark: a document spine forming a D, text lines inside, teal core
  square (structured information). Restrained navy/teal palette, no
  third-party branding.
- `assets/social-preview.svg` / `assets/social-preview.png` (1280×640,
  rasterized with sharp) — ready to upload as the GitHub social preview
  (requires authenticated repo admin: Settings → General → Social preview).
- Disclosure: visual inspection of the rasterized images was not
  possible in this environment (image input unavailable); assets were
  generated from exact vector coordinates. Recommend a human visual
  check before publication.

## 4. Files changed (15, no deletions)

Modified: `package.json`, `package-lock.json` (name `sowft-docucore`,
product description), `README.md` (full Sowft DocuCore rewrite with
Mermaid architecture diagram, implemented-vs-planned capabilities,
Windows/Linux setup, roadmap), `CHANGELOG.md` (Unreleased rebrand
entry), `CONTRIBUTING.md`, `docs/README.md` (brand assets section),
`public/ui/index.html`, `public/ui/js/app.js` (workspace titles),
`Dockerfile.prod` (OCI title/description), `docker-compose.prod.yml`
(image/container/project labels), `.env.example` (application-name
example). Added: `assets/logo.svg`, `assets/logo.png`,
`assets/social-preview.svg`, `assets/social-preview.png`, this report.

Hardware-level/runtime code, schemas, migrations, RLS, auth/RBAC, and
tests are unchanged.

## 5. Compatibility preserved (deliberate non-changes)

- API paths, environment variable names, database names, table names,
  and domain interfaces: **unchanged**.
- `service: "multilingual-ocr-service"` identifiers in `/api` and
  `/health` responses (pinned by `tests/regression.test.js`), webhook
  User-Agent, ingestion service field, and the PostgreSQL
  `application_name` code default: **kept** for backward compatibility.
- Badge/license URLs still point at `alrazihi/multilingual-ocr-service`
  (the current location; GitHub redirects will carry them after rename).
- **Local directory NOT renamed** to `C:\gitproject\sowft-docucore`:
  deferred because (a) this session's workspace is the old path and
  (b) `tests/crash-recovery.test.js:93` hardcodes that path. After the
  GitHub rename, run:
  `Move-Item C:\gitproject\multilingual-ocr-service C:\gitproject\sowft-docucore`,
  update that test path, then `git remote set-url origin https://github.com/alrazihi/sowft-docucore.git`.

## 6. Licensing status

Unchanged by this rebrand (already applied in the preceding publication
work, commit `bb9421b`): first-party code under PolyForm Noncommercial
1.0.0; ownership basis = single-author history (all 60 pre-rebrand
commits by Towfik Alrazihi, the MIT holder); prior MIT grants not
revoked (`docs/legal/LICENSING.md`); third-party inventory preserved
(`docs/legal/THIRD_PARTY_LICENSES.md`, 194 packages). No uncertain-
ownership files were found. Post-rename follow-up: update the
`Required Notice:` URL in `LICENSE` to the new repository URL.

## 7. Verification (Gate 5/6 evidence)

- Full suite after all rebrand edits: **326/326 pass, 0 skipped**
  (identical baseline; no test changes).
- `npm ci --dry-run` lock-sync verified after package rename.
- Capability claims audited against code: implemented list only in
  README "Implemented today"; classification described as `docType`
  categorization + field targets (no unverified auto-classification
  claim); planned items isolated in Roadmap.
- CI status: workflow unchanged in substance by this branch (badges
  point at the real workflow); **remote CI not verified from this
  environment** (no `gh` auth). Pre-existing `evaluate.yml` /
  `docker-compose.prod.yml` staleness remains as documented previously.

## 8. GitHub rename — NOT performed

Attempted: `gh repo rename sowft-docucore --yes -R alrazihi/multilingual-ocr-service`
→ **failed, exit 4** ("run: gh auth login" / populate `GH_TOKEN`).
Availability probe: `git ls-remote https://github.com/alrazihi/sowft-docucore.git`
→ "Repository not found" (name appears available; a private existing
repo would be indistinguishable unauthenticated).

Exact commands for the owner (authenticated):

```bash
gh auth login
gh repo rename sowft-docucore --yes -R alrazihi/multilingual-ocr-service
# equivalent API call:
# gh api -X PATCH repos/alrazihi/multilingual-ocr-service -f name=sowft-docucore
git remote set-url origin https://github.com/alrazihi/sowft-docucore.git
gh repo edit --description "Sowft DocuCore is a multilingual document intelligence platform for OCR, document processing, extraction, correction, review and enterprise-grade persistence."
```

GitHub rename preserves history, branches, tags, issues/PRs and
redirects the old URL. Upload `assets/social-preview.png` in
Settings → General → Social preview after renaming.

## 9. Outstanding / approvals needed

1. Execute GitHub rename (above) — needs owner credentials.
2. Visual check of logo/social preview; upload social preview.
3. Local directory rename + `tests/crash-recovery.test.js` path update.
4. Create PRs (previous 4C.1 PR and this branding PR) when authenticated;
   merge/release only on separate explicit approval.
5. Post-rename: update `LICENSE` Required Notice URL and badge URLs.
