# Deployment Guide — Multilingual OCR Service

## 1. Prerequisites

- **Docker** (v20.10+) and **Docker Compose** (v2.20+) for containerized deployment
- **Git** for cloning the repository
- **Node.js** v20+ (for native/Linux installs without Docker)
- **PostgreSQL** v15+ (if running without Docker)
- **Redis** (for job queue, if running without Docker)

## 2. Quick Start — Docker Compose

```bash
# Clone repo
git clone https://github.com/alrazihi/multilingual-ocr-service.git
cd multilingual-ocr-service

# Environment config
cp .env.example .env
# Edit .env with your values: DATABASE_URL, REDIS_URL, API_KEYS, etc.

# Bring up the full stack
docker compose -f docker-compose.prod.yml up -d --build

# Check services are healthy
docker compose -f docker-compose.prod.yml ps
# → expect: ocr-api, ocr-worker, queue, metadata-db, prometheus all "healthy"
```

### Service URLs

| Service | Port | Notes |
|---------|------|-------|
| OCR API | `http://localhost:5001` | `/health`, `/api/v1/*`, `/execute` |
| Prometheus | `http://localhost:9090` | metrics scrape endpoint |
| Redis UI (optional) | `http://localhost:8080` | via `redis-commander` container if enabled |

## 3. Native Windows Installation

### 3.1 System Requirements

- Windows 10/11 (64-bit)
- Node.js v20 LTS (nodejs.org)
- PostgreSQL v15+ installed and running
- Redis (via WSL2 or Redis for Windows)
- 4+ GB RAM, 2+ CPU cores

### 3.2 Installation Steps

1. Install [Node.js](https://nodejs.org/) (v20 LTS)
2. Install [PostgreSQL](https://www.postgresql.org/download/windows/) — add to PATH
3. Install [Redis](https://redis.io/download/) (or use WSL2: `sudo apt-get install redis-server`)
4. Clone the repo: `git clone https://github.com/alrazihi/multilingual-ocr-service.git`
5. Install dependencies: `cd multilingual-ocr-service && npm ci --only=production`
6. Configure environment: copy `.env.example` to `.env` and set:
   - `DATABASE_URL=postgres://ocruser:ocrpass@localhost:5432/ocrdb`
   - `REDIS_URL=redis://localhost:6379`
   - `API_KEYS=my-api-key-1,my-api-key-2` (comma-separated)
   - `LOG_LEVEL=info`
7. Run database migrations: `node scripts\run-migrations.js`
8. Start the service: `node app.js`
9. Verify: `curl http://localhost:5001/health`

### 3.3 Service as Windows Service (optional)

Use [NSSM](https://nssm.cc/) (Non-Sucking Service Manager):

```cmd
nssm install multilingal-ocr
# Application: C:\Program Files\nodejs\node.exe
# Arguments: C:\path\to\multilingual-ocr-service\app.js
# Startup: Manual
# Working directory: C:\path\to\multilingual-ocr-service
nssm start multilingal-ocr
```

## 4. Native Linux Installation

### 4.1 System Requirements

- Ubuntu 22.04 LTS / Debian 12 (64-bit)
- Node.js v20 LTS
- PostgreSQL v15+
- Redis v7+
- 4+ GB RAM, 2+ CPU cores

### 4.2 Installation Steps

```bash
# 1. Install system dependencies
sudo apt-get update && sudo apt-get install -y \
    curl gnupg2 ca-certificates \
    postgresql postgresql-contrib redis-server

# 2. Start services
sudo systemctl start postgresql
sudo systemctl enable postgresql
sudo systemctl start redis-server
sudo systemctl enable redis-server

# 3. Node.js v20
curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
sudo apt-get install -y nodejs

# 4. Clone and install
git clone https://github.com/alrazihi/multilingual-ocr-service.git
cd multilingual-ocr-service
npm ci --only=production

# 5. Configure
cp .env.example .env
# Edit .env with DATABASE_URL, REDIS_URL, API_KEYS, etc.

# 6. Migrate database
node scripts/run-migrations.js

# 7. Start
node app.js
```

### 4.3 Systemd Service (optional)

```ini
# /etc/systemd/system/multilingal-ocr.service
[Unit]
Description=Multilingual OCR Service
After=postgresql.service redis-server.service
Wants=postgresql.service redis-server.service

[Service]
Type=simple
User=ocr
WorkingDirectory=/opt/multilingual-ocr-service
ExecStart=/usr/bin/node app.js
Restart=on-failure
StandardOutput=journal
StandardError=journal

[Install]
WantedBy=multi-user.target
```

Enable: `sudo systemctl enable --now multilingal-ocr`

## 5. Configuring OCR Engines

`config/ocr-engines/engines.json` is a reference inventory of engine adapters and language data files. It is not read by the engine factory at runtime — engine selection is performed in code by `src/modules/engines/factory.js` (`createEngine`). Edit that module (or the modular profiles in `src/config/profiles.js`) to change engine selection.

`src/modules/engines/factory.js` constructs adapters by name
(`tesseract-js`, `native-tesseract`, `paddleocr`, `easyocr`, `commercial`).
Only the Tesseract.js (WASM) adapter is exercised by the default `app.js`
entry point. The other adapters belong to the modular (`app.modular.js`)
surface and may require external binaries/services that are not installed
by `npm ci` — verify an adapter's prerequisites and tests before selecting
it. There is no priority-ordered engine fallback in the current code.

### 5.1 Offline Language Packs

Traineddata files are git-ignored (`*traineddata*`). To install offline packs into a directory of your choice:

```bash
# Download Arabic + French + English traineddata
node scripts/install-language-packs.js --lang eng,ara,fra --out ./packs/languages
```

See `scripts/install-language-packs.js` for list of supported languages and `--dry-run` flag.

## 6. Docker-Specific Notes

- The production Dockerfile (`Dockerfile.prod`) builds a non-root user `ocr` (uid/gid 10001)
- Writable directories: `/app/uploads`, `/app/logs`, `/app/backups`, `/app/config`
- Volume mounts at runtime: `-v ./uploads:/app/uploads -v ./logs:/app/logs -v ./backups:/app/backups -v ./config:/app/config`
- Healthcheck: `curl -sf http://localhost:5001/health`
- Graceful shutdown: `docker compose stop` sends SIGTERM; `process.exit(0)` is **never** called — the service exits cleanly via `tini`

## 7. Scaling

The default `app.js` service is a single Node process: OCR runs in-process
via a Tesseract.js scheduler with a per-job timeout (`OCR_TIMEOUT_MS`).
There is no Redis client in `package.json`; the `queue`/`ocr-worker`
services in `docker-compose.prod.yml` describe an enterprise topology
template and are **not** wired to the default entry point. The modular
enterprise components under `src/modules/enterprise/` (job queue,
worker pool, backpressure) are library code exercised by tests, not a
separate worker daemon in the current deployment. Plan capacity
accordingly; scale-out requires the unimplemented multi-process work
listed in `docs/phase4c/PHASE4C_1_KNOWN_LIMITATIONS.md` (L1).

## 8. Rollback Procedure

1. `docker compose down` — stops and removes containers (preserves volumes)
2. Replace `docker-compose.prod.yml` with previous version
3. `docker compose up -d --build` — redeploys previous image tags
4. Run migrations: `node scripts/run-migrations.js` (down migrations exist in `src/modules/document-repository/migrations/`)
5. Verify health: `curl http://localhost:5001/health`
