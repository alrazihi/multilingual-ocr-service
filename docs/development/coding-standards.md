# Coding standards

Conventions as they exist in the repository today. There is **no
linter or formatter configured** (no `lint` script in `package.json`,
no ESLint/Prettier config); CI runs the test suite only. Do not add
tooling claims that do not exist — if linting is adopted, document it
here and in CI at the same time.

## Language and runtime

- CommonJS (`require`/`module.exports`) throughout; Node.js 24.
- No build step and no TypeScript. JSDoc `@module`/`@fileoverview`
  headers are used in the modular files — follow that style in new
  modular code.
- Built-in `node:sqlite` for SQLite persistence; `pg` for PostgreSQL.

## Naming

- Product: **Sowft DocuCore**; package: `sowft-docucore`
  (`package.json:name`). The legacy `"service": "multilingual-ocr-service"`
  identifier in `/api` and `/health` responses is a compatibility
  contract — do not rename it casually.
- Files/modules: existing names are preserved (`arabicPipeline.js`,
  `src/modules/...`). New files: kebab-case directories, camelCase
  modules matching neighbouring files.
- Environment variables: `UPPER_SNAKE_CASE`, documented in
  `.env.example` whenever added.
- Tests: `tests/<area>.test.js` using `node:test`
  (`describe`/`it`/`test`, `node:assert`).

## Structure rules

- New HTTP surfaces belong in a domain module's `http-adapter.js`
  (see `src/modules/document-repository/`, `src/modules/automation/api/`)
  and are mounted under `/api/v1` from `app.js`.
- Business logic must not be duplicated across handlers: share it via
  the relevant pipeline/service module (the Arabic pipeline in
  `src/arabicPipeline.js` is the model).
- Do not move path-pinned locations (`backend/migrations/postgres/`,
  `config/ingestion-profiles/`, `views/`) without updating the code
  that resolves them relative to `__dirname` — see
  `docs/architecture/application-structure.md`.
- Exactly one persistence backend is active at a time; never add
  dual-write. Backend selection stays explicit and fail-closed
  (`src/modules/persistence/index.js`).

## Compatibility rules

Do not rename, without explicit approval: public API endpoints,
request/response fields, environment variables, database tables/
columns, migration files (applied migrations are checksummed —
never edit), or the `/api`/`/health` service identifier.

## Secrets

Never commit `.env` files, keys, tokens, or dumps (enforced by
`.gitignore`). Never log credentials. `.env.example` contains
placeholder values only.

## Before submitting

Run `npm test` (full suite; PostgreSQL suites skip explicitly when no
server is reachable — see `docs/testing/test-strategy.md`), update
`CHANGELOG.md` under `[Unreleased]`, and keep documentation changes
consistent with the code. See `CONTRIBUTING.md`.
