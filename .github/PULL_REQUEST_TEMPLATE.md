## Summary

<!-- What does this PR change, and why? Scope it tightly. -->

## Scope

- [ ] In scope:
- [ ] Explicitly out of scope:

## Type of change

- [ ] Feature
- [ ] Bug fix
- [ ] Persistence / migration
- [ ] Security
- [ ] Documentation / CI
- [ ] Refactor / chore

## Tests

<!-- Paste the exact commands run and results. Do not claim CI passed unless GitHub Actions actually ran. -->

- [ ] `npm test` — result:
- [ ] PostgreSQL suites actually executed (not skipped), or N/A with reason:
- [ ] New/updated tests included:

## Security considerations

<!-- Tenant isolation, secrets, auth, migrations, rollback. State "no impact" with reasoning if none. -->

## Limitations / follow-ups

<!-- Known limitations introduced or remaining; link docs (e.g. docs/phase4c/PHASE4C_1_KNOWN_LIMITATIONS.md). -->

## Checklist

- [ ] No secrets, credentials, `.env`, database files, dumps, or local artifacts included
- [ ] Frozen historical commits not rewritten; SQLite frozen behavior preserved unless explicitly scoped above
- [ ] Documentation updated (README/docs) where behavior changed
- [ ] No production cutover implied; PostgreSQL remains opt-in unless this PR explicitly says otherwise
