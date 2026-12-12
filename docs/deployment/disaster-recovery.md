# Disaster Recovery Guide — Multilingual OCR Service

## 1. Scope

This guide covers recovery from data loss, service outage, and configuration
corruption. It assumes the Docker volumes (`ocr-db`, `ocr-uploads`,
`ocr-logs`, `ocr-config`) and/or the PostgreSQL database are the primary
recovery targets.

## 2. Recovery Scenarios

### 2.1 Complete Service Failure (cluster outage)

1. Bring the environment back online (reinstall Docker / native install).
2. Restore from the latest backup (section 3):
   ```bash
   # Docker compose restore
   docker compose -f docker-compose.prod.yml down
   ./scripts/restore.sh /data/backups/ocr/20261101_120000
   docker compose -f docker-compose.prod.yml up -d --build
   ```
3. Verify:
   ```bash
   curl http://localhost:5001/health
   ```

### 2.2 Database Corruption

1. Stop the service:
   ```bash
   docker compose stop ocr-api ocr-worker
   ```
2. Restore the `ocr-db` volume from backup:
   ```bash
   docker volume restore -o backup-dir=/data/backups/ocr/20261101_120000 ocr-db
   ```
3. Or via pg_restore (if using custom-format dump):
   ```bash
   pg_restore -d "${DATABASE_URL:-postgres://ocruser:ocrpass@localhost:5432/ocrdb}" /data/backups/ocr/20261101_120000/database.dump
   ```
4. Start services:
   ```bash
   docker compose up -d
   ```

### 2.3 Accidental Document Deletion (soft-delete)

If a document was soft-deleted (`status = 'deleted'`) but should not have been:

```sql
UPDATE documents SET status = 'archived', deleted_at = NULL WHERE status = 'deleted';
```

If the deletion was permanent (rare — requires DB admin to bypass the soft-delete pattern):

1. Restore from the latest backup.
2. Run: `SELECT id, version FROM document_versions WHERE document_id = '<id>' ORDER BY version DESC LIMIT 1;` to recover the latest version metadata.
3. Run `DocumentRepository.createVersion()` to restore versioned data.

### 2.4 Configuration Drift / Secrets Leak

1. Rotate all secrets (see Security Guide §5):
   - `API_KEYS` — update .env + restart
   - `SECRET_ENCRYPTION_KEYS` — add new version, re-encrypt on read
2. Restart the service to pick up new values.

## 3. Backup Verification

After every backup:

```bash
# Verify PostgreSQL dump can be listed
pg_restore -L /data/backups/ocr/20261101_120000/database.dump

# Verify upload archive integrity
tar -tzf /data/backups/ocr/20261101_120000/uploads.tar.gz | wc -l  # should be > 0

# Verify manifest matches stored checksums (if present)
cat /data/backups/ocr/20261101_120000/manifest.json
```

## 4. Point-in-Time Recovery (PITR)

If PostgreSQL is configured with WAL archiving:

```bash
# Set up base backup (taken when service is down)
pg_basebackup -D /var/lib/postgresql/backups/base

# Restore to a target time
pg_resetwal -D /tmp/reset-pg /var/lib/postgresql/backups/base
pg_restore -T "2026-11-01 03:00:00"  # pseudo-syntax; actual PITR uses pg_probackup or wal-e
```

> **Warning**: PITR requires careful PostgreSQL WAL setup. For most
> deployments, periodic volume backups (section 3) are sufficient.

## 5. Service Interruption Recovery

### 5.1 Planned Interruption (maintenance)

1. `docker compose down` — graceful stop (SIGTERM → processes finish work in-flight)
2. `docker compose up -d` — redeploy
3. Run migrations if schema changed: `node scripts/run-migrations.js`

### 5.2 Unplanned Outage (crash, OOM, etc.)

1. The service uses `tini` as PID 1 — on SIGTERM it exits cleanly, no zombie processes.
2. On OOM kill, the Docker `OOMScoreAdj` defaults to `preferred` — the container is restarted by the orchestrator (if using Docker Swarm/K8s).
3. Redis job queue preserves in-flight jobs — on restart, workers pick up where they left off (idempotency keys prevent duplicate processing).
4. PostgreSQL WAL ensures no committed transaction data loss.

### 5.2 Job State Recovery After Crash

- Redis `pending` set → jobs are re-enqueued on restart if the worker crashed mid-processing.
- `Dead Letter Queue` holds permanently failed jobs (DLQ tab visible in monitoring).
- Run `./scripts/run-migrations.js` after restart to ensure schema_migrations table is consistent.

## 6. Checklist After Any Disaster

- [ ] Backup restored to a test namespace / isolated DB
- [ ] Service health: `curl http://localhost:5001/health`
- [ ] Audit trail intact: `GET /api/v1/audit` (full entries count matches pre-disaster)
- [ ] All tenants still accessible (tenant isolation verified)
- [ ] Encryption keys still functional (re-decrypt sample documents)
- [ ] Latest backup verified (integrity checks)
- [ ] Monitoring alerts silenced / confirmed cleared

## 6. Communication Plan

- **Incident lead**: on-call engineer (PagerDuty/Slack #ocr-incidents)
- **Stakeholder notification**: within 1 hour of confirmed data-loss scenario
- **Post-incident review**: within 48 hours — root cause, timeline, action items
- **Post-incident report**: stored in `docs/post-mortems/` directory, retained per `docs/security/security-guide.md` retention policy
