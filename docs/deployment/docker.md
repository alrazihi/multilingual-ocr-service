# Docker deployment

## Which image?

| File | Purpose | Status |
|---|---|---|
| `Dockerfile` | Simple single-stage image (`node:24-alpine`, `npm ci --omit=dev`, `node app.js`, port 5000). | Recommended first run. Copies only tracked files. |
| `Dockerfile.prod` | Multi-stage production image (non-root `ocr` user, `tini`, healthcheck, port 5001, system Tesseract/libvips packages). | Corrected during the repository organisation (below); not build-verified in that environment (no Docker available). |
| `docker-compose.prod.yml` | Enterprise topology template: api + worker + Redis queue + PostgreSQL metadata DB. | Paths corrected; see limitations. The default `app.js` does not use Redis — the queue/worker services are a topology template, not wired runtime (see `docs/deployment/deployment-guide.md` §7). |

## Quick start (simple image)

```bash
docker build -t sowft-docucore .
docker run -p 5000:5000 -e API_KEYS=<your-key> sowft-docucore
```

## Production compose

```bash
export API_KEYS=<your-key>   # required; compose fails fast without it
docker compose -f docker-compose.prod.yml up -d --build
```

Defaults that must be changed before any real deployment:
`DB_PASSWORD` (PostgreSQL password, default `ocrpass` in compose),
`DATABASE_URL`, `REDIS_URL`, `OAUTH_ISSUER`. There is deliberately no
default for `API_KEYS` any more.

## Corrections made during the repository organisation (Dec 2026)

- `docker-compose.prod.yml`: build context/dockerfile corrected
  (`..` + `src/Dockerfile.prod` → `.` + `Dockerfile.prod`); obsolete
  `version:` key removed; Prometheus service removed (it mounted
  `./monitoring/prometheus.yml`, which does not exist in the
  repository, so the file could never start); `API_KEYS` changed from
  a default secret (`changeme-production-key`) to a required variable.
- `Dockerfile.prod`: removed `COPY ./eng.traineddata` — the file is
  git-ignored (`*traineddata*`) and absent from a clean checkout, so
  the image could not build from a fresh clone. Tesseract.js fetches
  language data at runtime; `scripts/install-language-packs.js`
  installs offline packs.

## Limitations / not verified

- Neither image was build-verified during the organisation pass (no
  Docker daemon in that environment). First build on a clean machine
  is the verification step — please treat any failure as a bug report
  against `Dockerfile.prod`, not as a known-good path.
- `Dockerfile.prod` installs system Tesseract packages, but the
  default entry point OCRs via Tesseract.js (WASM); the native
  packages serve only the modular native adapter. The image is
  therefore larger than strictly necessary for the default flow.
- Compose `ocr-worker` runs the same `app.js` with `PORT=0`; it is
  not a distinct worker binary. Redis/PostgreSQL services beyond the
  opt-in PostgreSQL persistence adapter are template topology.
- CI (`.github/workflows/ci.yml`) runs tests only; it does not build
  Docker images.

See also `docs/deployment/deployment-guide.md` and
`docs/deployment/operations-guide.md`.
