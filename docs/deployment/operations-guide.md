# Operations Guide — Multilingual OCR Service

## 1. Observability Stack

### 1.1 Structured Logging

All service components emit structured JSON logs via `src/middleware/observability/index.js`.

- **Log format**: JSON, one line per event
- **Fields**: `time`, `level`, `message`, `correlationId`, `requestId`, plus operation metadata (path, status, contentLength)
- **Correlation**: Each request gets a `correlationId` (UUID) used in all related log lines (request start → finish, job execution steps, webhook deliveries)
- **Log destination**: stdout (Docker) or log files (`/app/logs` volume)

### 1.2 Prometheus Metrics

Metrics are exposed at `/metrics` on the API service (default port 5001). Configure Prometheus to scrape this endpoint (see `monitoring/prometheus.yml`).

Core metrics:
- `ocr_requests_total` (counter)
- `ocr_requests_success_total` / `ocr_requests_failure_total`
- `ocr_request_duration_ms` (histogram)
- `ocr_active_jobs` (gauge)
- `ocr_jobs_processed_total` / `ocr_jobs_failed_total`
- `ocr_queue_depth` (gauge)

### 1.3 Grafana Dashboards

A minimal Grafana dashboard JSON is provided in `monitoring/grafana/dashboard.json` (import via Grafana → Dashboards → Import). It shows:
- Request rate over time
- Error rate
- Latency percentiles (p50/p95/p99)
- Queue depth
- Active workers

## 2. Health Checks

- `GET /health` — service is up
- `GET /health/ready` — readiness (job queue, DB, storage reachable)

Docker healthcheck uses `/health`.

## 3. Common Operational Tasks

### 3.1 View logs

```bash
docker compose logs -f ocr-api
docker compose logs -f ocr-worker
```

### 3.2 Query metrics

```bash
# Using the running Prometheus
curl "http://localhost:9090/api/v1/query?query=ocr_requests_total"
```

### 3.3 Check queue depth

```bash
docker compose exec queue redis-cli INFO queue
curl "http://localhost:9090/api/v1/query?query=ocr_queue_depth"
```

### 3.4 Trigger database migration

```bash
node scripts/run-migrations.js
```

### 3.5 Create a backup

```bash
node scripts/backup.js    # (or ./scripts/backup.sh on Linux)
```

### 3.6 Manual pipeline execution

```bash
curl -X POST http://localhost:5001/execute \
  -H "Content-Type: application/json" \
  -H "x-api-key: <your-api-key>" \
  -d '{"pipelineId": "invoice-pipeline", "input": {"tenantId": "t1", "title": "Invoice 1", "content": "Invoice total $100"}}'
```

## 4. Common Troubleshooting

| Symptom | Action |
|---------|--------|
| API returns 401 | Check `x-api-key` header or Authorization Bearer |
| 503 on /metrics | Prometheus not configured or metrics not exposed |
| Jobs stuck in `queued` | Check Redis `LRPOP`; if full, increase `maxPendingJobs` |
| Documents archived but missing | Check retention policy evaluation (`/api/v1/admin/retention/evaluate`) |
| OCR failures | Check worker logs; OCR failure tracking metrics (`ocr_jobs_failed_total`) |

## 5. Scaling

- Increase workers: `docker compose up -d --scale ocr-worker=4`
- Tune `MAX_CONCURRENT_JOBS`, `MAX_WORKERS_PER_LANG` env vars
- Set `maxPending` in JobQueue config to prevent overload
- Use `memory-aware-pdf` for PDF processing under memory limits

## 6. Security Operations

- Rotate API keys: update `API_KEYS` env var and restart
- Rotate encryption keys: set `SECRET_ENCRYPTION_KEYS=v1:...,v2:...` before deploying (supports key rotation without data loss for v1)
- Review audit log periodically: `GET /api/v1/audit` (repository audit trail)

## 7. Upgrade Procedure

1. `git pull` on the host
2. `docker compose pull` (if using registry) or rebuild: `docker compose up -d --build`
3. Run migrations: `node scripts/run-migrations.js`
4. Verify health: `curl http://localhost:5001/health`

## 8. Rollback Procedure

See `docs/deployment/deployment-guide.md` section 8.
