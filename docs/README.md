# Documentation index

Start here. The documentation set was reorganised into topic folders
during the repository organisation (Dec 2026, branch
`chore/repository-organisation`); files were moved with `git mv`, so
history follows each document. Decision record:
[`decisions/0001-repository-organisation.md`](decisions/0001-repository-organisation.md).

## Entry points

- Project overview, setup, API summary: [`../README.md`](../README.md)
- Changes by version: [`../CHANGELOG.md`](../CHANGELOG.md)
- Contributing: [`../CONTRIBUTING.md`](../CONTRIBUTING.md)
- Security policy and reporting: [`../SECURITY.md`](../SECURITY.md)
- Code of conduct: [`../CODE_OF_CONDUCT.md`](../CODE_OF_CONDUCT.md)
- License: [`../LICENSE`](../LICENSE), explainer in [`legal/LICENSING.md`](legal/LICENSING.md)

## Architecture

- [`architecture/overview.md`](architecture/overview.md) — overall system architecture (Dec 2026, modular design)
- [`architecture/application-structure.md`](architecture/application-structure.md) — entry points, `src/` module map, path-pinned locations
- [`architecture/ocr-pipeline.md`](architecture/ocr-pipeline.md) — request → OCR → response flow, incl. the known `extractPdfText` defect
- [`architecture/database.md`](architecture/database.md) — SQLite durable persistence
- [`architecture/design-system.md`](architecture/design-system.md), [`architecture/ui-api-mapping.md`](architecture/ui-api-mapping.md) — UI design system and UI↔API mapping
- [`phase4c/PHASE4C_1_ARCHITECTURE.md`](phase4c/PHASE4C_1_ARCHITECTURE.md) — PostgreSQL adapter + durable boundary
- [`phase4c/PHASE4C_ARCHITECTURE.md`](phase4c/PHASE4C_ARCHITECTURE.md) — Phase 4C architecture proposal (review input)

## API

- [`api/README.md`](api/README.md) — endpoint contract reference
- OpenAPI document served by the app: `/api/v1/openapi.json`

## Development

- [`development/setup.md`](development/setup.md) — prerequisites, install, configuration, verification
- [`development/coding-standards.md`](development/coding-standards.md) — conventions, compatibility rules, secrets
- [`../CONTRIBUTING.md`](../CONTRIBUTING.md)

## Testing

- [`testing/test-strategy.md`](testing/test-strategy.md) — suite layout, PostgreSQL harness behaviour, honest coverage gaps
- [`phase4c/PHASE4C_1_TEST_REPORT.md`](phase4c/PHASE4C_1_TEST_REPORT.md) — Phase 4C.1 gate-by-gate test evidence

## Deployment / operations

- [`deployment/docker.md`](deployment/docker.md) — `Dockerfile` vs `Dockerfile.prod` vs compose; corrections and limitations
- [`deployment/deployment-guide.md`](deployment/deployment-guide.md) — deployment guide (systemd, engines, rollback)
- [`deployment/operations-guide.md`](deployment/operations-guide.md) — operations guide
- [`deployment/disaster-recovery.md`](deployment/disaster-recovery.md) — disaster recovery
- [`phase4c/PHASE4C_1_OPERATIONS.md`](phase4c/PHASE4C_1_OPERATIONS.md) — PostgreSQL runbook (bootstrap, migrate, backup/restore)

## Security

- [`../SECURITY.md`](../SECURITY.md) — policy + private reporting (read this first for vulnerabilities)
- [`security/security-model.md`](security/security-model.md) — implemented controls summary
- [`security/security-guide.md`](security/security-guide.md) — security guide
- [`phase4c/PHASE4C_1_SECURITY.md`](phase4c/PHASE4C_1_SECURITY.md) — Phase 4C.1 verified controls

## Database

- [`architecture/database.md`](architecture/database.md) — SQLite persistence
- [`phase4c/PHASE4C_1_SCHEMA.md`](phase4c/PHASE4C_1_SCHEMA.md) — PostgreSQL schema, RLS, roles
- [`phase4c/PHASE4C_1_MIGRATION_REHEARSAL.md`](phase4c/PHASE4C_1_MIGRATION_REHEARSAL.md) — SQLite rehearsal tool
- [`deployment/disaster-recovery.md`](deployment/disaster-recovery.md)

## Benchmarks

- [`../benchmarks/README.md`](../benchmarks/README.md) — corpus, harnesses, and the current (null) results status

## Phase 4C

- [`phase4c/`](phase4c/) — baseline, implementation plan, schema, architecture, operations, migration rehearsal, security, limitations, test report, publication and branding reports.
- Review package (inputs): [`phase4c/review-package/REVIEW_PACKAGE_INDEX.md`](phase4c/review-package/REVIEW_PACKAGE_INDEX.md) and siblings.

## Historical

- [`historical/`](historical/REVIEW.md) — pre-remediation hostile review, phase reports (2/3/4), performance and remediation reports, security review, UI plan/test/gallery records, and the former root `useful.txt` git notes. Historical documents keep their original text (status banners added only where noted); treat statements in them as records of their time, not current guidance.
- [`hostile-review.md`](hostile-review.md) — hostile review rerun with point-by-point remediation status.

## Legal

- [`legal/LICENSING.md`](legal/LICENSING.md) — PolyForm Noncommercial terms, prior-MIT preservation
- [`legal/THIRD_PARTY_LICENSES.md`](legal/THIRD_PARTY_LICENSES.md) — dependency license inventory
- [`legal/PREVIOUS_LICENSE_MIT.txt`](legal/PREVIOUS_LICENSE_MIT.txt) — preserved previous MIT text

## Decisions

- [`decisions/0001-repository-organisation.md`](decisions/0001-repository-organisation.md) — why the tree looks like this, and what was deliberately not moved or changed

## Brand assets

- [`../public/assets/logo.svg`](../public/assets/logo.svg) / `logo.png` — Sowft DocuCore "Core D" logo (original)
- [`../public/assets/social-preview.svg`](../public/assets/social-preview.svg) / `social-preview.png` — GitHub social preview (1280×640)
