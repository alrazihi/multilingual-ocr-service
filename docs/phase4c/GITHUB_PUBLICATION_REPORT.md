# GitHub Publication Report — Phase 4C.1 Release Candidate

Date: 2026-12-12. Status: **branch pushed; pull request NOT created**
(GitHub CLI unauthenticated in this environment — see §9 for exact commands).

## 1. Repository and branch

- Repository: <https://github.com/alrazihi/multilingual-ocr-service>
- Implementation branch: `phase4c/4c1-postgresql-foundation`
  (Note: the task brief named `phase4c/phase4c1-postgresql-foundation`;
  the actual pushed branch from Phase 4C.1 work is
  `phase4c/4c1-postgresql-foundation`. It was kept as-is to avoid
  renaming a published branch.)
- Base/default branch: `main` at `c3a0c4c…` (verified via `git ls-remote`).

## 2. Starting and final commits

- Frozen starting commit: `c3a0c4ccc36b632a2cf6141134e608faee5e5259`
  ("Phase 4B.2 Durability Hardening…") — verified ancestor of HEAD,
  untouched.
- Commits added on the branch (9 before this report):
  `a5bd77f`, `f27a569`, `54089ff`, `526dee2` (Phase 4C.1 implementation),
  `5ce31fe`, `1435c8e` (review-package docs),
  `bb9421b` (licensing + version), `1b3ca60` (documentation),
  `231d245` (CI/tooling). HEAD at report time: `231d2453c893655d54a6c3056bbea2320789ac0b`.
  This report is added by the following commit; see `git log` for its hash.
- No tag was created. Nothing was merged.

## 3. Files changed vs frozen base

`git diff c3a0c4c..HEAD` (at `231d245`): **70 files changed,
57 added, 13 modified, 0 deleted** (10,114 insertions, 135 deletions).

Highlights: `backend/migrations/postgres/*`, `src/modules/persistence/postgres/*`,
`scripts/postgres-*.js`, `scripts/postgres-bootstrap-roles.sql`,
7 `tests/postgres-*.test.js` suites + harness, `docs/phase4c/*` (9 files),
`docs/legal/*`, templates under `.github/`, plus surgical edits to
`app.js`, `src/modules/persistence/index.js`, `package.json`/lock, CI,
Dockerfiles, `.env.example`, `.gitignore`, `README.md`, `SECURITY.md`.

The eight original review-package files were preserved (committed in
`5ce31fe`/`1435c8e`). No user changes were discarded.

## 4. Licensing decision and ownership evidence

Decision: first-party code relicensed from MIT to
**PolyForm Noncommercial License 1.0.0** effective with commit `bb9421b`;
commercial use prohibited; `Required Notice:` copyright line in `LICENSE`.

Ownership evidence reviewed before applying:

- Previous `LICENSE`: MIT, `Copyright (c) 2021 Towfik Alrazihi` (preserved
  verbatim in `docs/legal/PREVIOUS_LICENSE_MIT.txt`).
- `git shortlog -sne HEAD`: all 60 commits authored by Towfik Alrazihi
  (57 + 2 + 1 across identity variants of the same person). No other
  contributor authorship exists in history.
- Conclusion: the copyright holder holds relicensing rights for
  first-party works. No ownership is claimed over third-party components.

Effect and limits (documented in `docs/legal/LICENSING.md`): the change
governs copies obtained from `bb9421b` onward. MIT rights for copies
obtained earlier (through `1435c8e`) are not revoked. This report makes
no claim that the repository became "fully non-commercial" retroactively.

## 5. Third-party license inventory

Generated at publication into `docs/legal/THIRD_PARTY_LICENSES.md`:
**194 npm packages** (19 direct dependencies marked). All direct deps are
permissive (MIT/BSD-2/ISC/Apache-2.0). Elections recorded: `jszip` used
under its MIT option (not GPL); `sharp` Apache-2.0 with bundled libvips
LGPL noted. Local `eng.traineddata` is git-ignored and unpublished
(upstream tessdata, Apache-2.0). No third-party license was replaced;
full per-package declared licenses are in the inventory file.

## 6. Test results

- Full suite (`npm test`), run twice on this branch (pre- and
  post-publication edits): **326/326 pass, 0 fail, 0 skipped**
  (240 baseline + 86 PostgreSQL). Frozen SQLite behavior unchanged.
- PostgreSQL suites executed against local PostgreSQL 16.14 (disposable
  databases); locally green ≠ remote CI green (see §7).
- Phase-gate detail: `docs/phase4c/PHASE4C_1_TEST_REPORT.md`.

## 7. CI workflow status

- `.github/workflows/ci.yml`: Node 24, `npm ci`, PostgreSQL 16 service
  with healthcheck, `PHASE4C_TEST_ADMIN_URL`, 30-min timeout,
  concurrency cancel; no deploy/migration steps; no secrets used.
  YAML validated locally; `npm ci --dry-run` lock-sync verified.
- No lint step: no lint script is configured in `package.json`.
- **Remote CI has not been verified from this environment** (no `gh`
  authentication; see §9). The README CI badge points at the real
  workflow; its current run status must be read on GitHub Actions.
- Known pre-existing issue (not introduced here): `evaluate.yml` runs a
  missing `npm run evaluate` script and references absent
  `benchmarks/results.json`; Node was bumped to 24, but the workflow
  will fail if triggered until restored or removed. `docker-compose.prod.yml`
  likewise references stale paths (`src/Dockerfile.prod`, missing
  `monitoring/`) — documented here, not silently claimed working.

## 8. Security review (publication scope)

- Secret scan over tracked files: no embedded credentials/private keys
  (only psql variable placeholders and test assertions matched).
- `.gitignore` strengthened: `.env*` (except example), DB/WAL files,
  dumps, logs, backups, keys.
- No production migration/cutover: PostgreSQL remains explicit opt-in;
  rehearsal/migrate scripts target disposable or operator-named DBs.
- `SECURITY.md` Kilo-template reporting link replaced with this
  repository's private vulnerability reporting instructions.

## 9. GitHub push / pull request status

- Push: **succeeded** — `origin/phase4c/4c1-postgresql-foundation`
  updated to `231d245` (and subsequently to this report's commit).
- Pull request: **NOT created.** `gh pr create` was attempted and failed:
  `gh` is not authenticated in this environment (exit 4:
  "To get started with GitHub CLI, please run: gh auth login" /
  populate `GH_TOKEN`). No PR URL exists; none is claimed.

Exact commands to create the PR (after `gh auth login` or setting
`GH_TOKEN`), with the prepared body saved during the session at
`%TEMP%\kilo\pr-body-4c1.md` (recreate from Appendix A if expired):

```bash
gh pr create --base main --head phase4c/4c1-postgresql-foundation \
  --title "Phase 4C.1 PostgreSQL foundation (RC 1.1.0-rc.1) + GitHub professionalization & noncommercial licensing" \
  --body-file <path-to-pr-body.md>
```

Do not merge without separate explicit authorization. Do not tag.

## 10. README / documentation review

- `README.md` rewritten: capabilities, languages (eng/ara/fra), OCR and
  persistence architecture (SQLite production; PostgreSQL opt-in —
  explicitly not described as production backend), security, install,
  env table, API tables with examples, DB setup, migration commands,
  tests, Docker, doc links, contributing/security links, license notice,
  maturity/limitations. Removed prior "Production-ready"/"high-accuracy"
  claims. Badges: CI workflow badge (real workflow; run status lives on
  GitHub) and license badge (static, factual).
- Added: `CHANGELOG.md` (1.1.0-rc.1 entry), `CONTRIBUTING.md`,
  `CODE_OF_CONDUCT.md` (Contributor Covenant 2.1), issue templates,
  PR template, `docs/README.md` index, `docs/legal/*`.
- Existing Phase 4C architecture/implementation docs preserved in place.

## 11. Remaining limitations

Phase 4C.1 limitations L1–L7 stand (see
`docs/phase4c/PHASE4C_1_KNOWN_LIMITATIONS.md`): single serving process;
domain entities lacking `tenantId` fail closed when unattributable;
O(state) snapshot per mutation; automation/legacy routes outside the
durability boundary; PITR documented-only. Publication-specific:
PR pending creation (auth), remote CI unverified from here,
`evaluate.yml` broken reference and stale `docker-compose.prod.yml`
paths pre-date this work and remain open follow-ups.

## Appendix A — Prepared pull request body

> ## Summary
>
> Phase 4C.1 PostgreSQL foundation (release candidate `1.1.0-rc.1`) plus GitHub professionalization, on top of frozen Phase 4B.2 (`c3a0c4c`). **This is not a production cutover**: SQLite remains the production persistence backend; PostgreSQL is explicit opt-in only (`POSTGRES_ENABLED=true` + valid `DATABASE_URL`; `DATABASE_URL` alone never selects it). No production database was migrated.
>
> ## Implementation scope
>
> - PostgreSQL adapter (`src/modules/persistence/postgres/`): fail-closed backend selection, classified errors, commit-aware transaction helpers.
> - Versioned, checksummed migrations `0001–0005` (composite `(tenant_id,id)` keys, tenant-bound FKs with RESTRICT, FORCE RLS, immutable version/correction triggers, append-only audit, `operations` idempotency ledger, `list_tenant_ids()`).
> - Durable HTTP boundary: success bytes only after COMMIT (`send`/`json`/`end`/`write`/`writeHead`), snapshot restore + index rebuild on failure, ambiguous-COMMIT reconciliation, `Idempotency-Key` replay/409 rules, in-process mutex + optimistic `row_version` concurrency.
> - SQLite → PostgreSQL migration rehearsal tool (disposable target DB, count/hash verification, report + SHA-256 sidecar) and `pg_dump`/`pg_restore` recovery drill.
> - Benchmark tool (`scripts/postgres-bench.js`); migrate CLI; role bootstrap SQL.
> - Docs: rewritten README, `docs/phase4c/` set (9 files), `CONTRIBUTING.md`, `SECURITY.md` reporting, `CODE_OF_CONDUCT.md`, `CHANGELOG.md`, docs index.
>
> ## Licensing change (please review)
>
> First-party code moves from MIT to **PolyForm Noncommercial 1.0.0** (commercial use prohibited) from this change onward. Ownership basis: single-author history (all 60 commits by Towfik Alrazihi, the MIT copyright holder). Prior MIT grants for copies obtained earlier are **not** revoked (preserved text in `docs/legal/PREVIOUS_LICENSE_MIT.txt`); third-party components keep their own licenses (inventory in `docs/legal/THIRD_PARTY_LICENSES.md`, 194 packages). See `docs/legal/LICENSING.md`.
>
> ## Tests
>
> - Local full suite: **326/326 pass, 0 skipped** (240 baseline + 86 PostgreSQL), run twice (before and after publication edits).
> - PostgreSQL suites provision disposable databases; CI (`.github/workflows/ci.yml`) runs Node 24 + `npm ci` + PostgreSQL 16 service. **Remote CI status must be confirmed on this PR's checks — not claimed here.**
> - YAML validated locally; `npm ci --dry-run` lock-sync verified.
>
> ## Security considerations
>
> - Serving role `ocr_app` is non-owner `NOBYPASSRLS`; migrator-as-server refused in production; DDL/credential reads verified denied.
> - No secrets in tree (scanned); `.env`/DB/dump/log artifacts git-ignored.
> - No tenant-isolation weakening: FORCE RLS + explicit predicates retained; frozen SQLite behavior untouched.
>
> ## Limitations (unchanged, documented)
>
> Single-process assumption (L1); domain entities without `tenantId` attributed via documents, unattributable fail closed (L2); O(state) snapshot per mutation (L4); automation/legacy `/ocr` outside durability boundary (L5); PITR documented-only (L7). Full list: `docs/phase4c/PHASE4C_1_KNOWN_LIMITATIONS.md`.
>
> ## Notes for reviewers
>
> - Do not merge without separate authorization; no release tag is created by this PR.
> - Known pre-existing issue (not introduced here): `evaluate.yml` references a missing `npm run evaluate` script; `docker-compose.prod.yml` references stale paths. Both documented in the publication report.
