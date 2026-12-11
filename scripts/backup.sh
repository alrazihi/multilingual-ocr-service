#!/bin/bash
# =============================================================================
# Backup Script (Linux / Bash)
# Usage: ./scripts/backup.sh [/data/backups/ocr]
# =============================================================================
set -euo pipefail

DESTINATION=${1:-/data/backups/ocr}
TIMESTAMP=$(date +%Y%m%d_%H%M%S)
BACKUP_DIR="$DESTINATION/$TIMESTAMP"

DB_URL=${DATABASE_URL:-postgres://ocruser:ocrpass@localhost:5432/ocrdb}
APP_ROOT=${APP_ROOT:-/opt/multilingual-ocr/app}

echo "Creating backup: $BACKUP_DIR"
mkdir -p "$BACKUP_DIR"

# 1. Database dump (pg_dump binary format)
if command -v pg_dump >/dev/null 2>&1; then
    pg_dump "$DB_URL" -Fc -f "$BACKUP_DIR/database.dump"
    echo "Database dump: $BACKUP_DIR/database.dump"
else
    echo "WARNING: pg_dump not found — skipping database backup."
fi

# 2. Uploads
if [ -d "$APP_ROOT/uploads" ]; then
    tar -czf "$BACKUP_DIR/uploads.tar.gz" -C "$APP_ROOT" uploads
    echo "Uploads archive: $BACKUP_DIR/uploads.tar.gz"
fi

# 3. Logs (last 30 days of logs)
if [ -d "$APP_ROOT/logs" ]; then
    find "$APP_ROOT/logs" -name "*.log" -mtime -30 -print0 | tar --null -czf "$BACKUP_DIR/logs.tar.gz" --files-from - || true
    echo "Logs archive: $BACKUP_DIR/logs.tar.gz"
fi

# 4. Config (excluding secrets files)
if [ -d "$APP_ROOT/config" ]; then
    tar --exclude='*secret*' --exclude='*.key' --exclude='*.pem' \
        -czf "$BACKUP_DIR/config.tar.gz" -C "$APP_ROOT" config
    echo "Config archive: $BACKUP_DIR/config.tar.gz"
fi

# 5. Manifest
cat > "$BACKUP_DIR/manifest.txt" <<EOF
Created: $(date -u +%Y-%m-%dT%H:%M:%SZ)
Host: $(hostname)
User: $(whoami)
Files:
$(ls -1 "$BACKUP_DIR" 2>/dev/null)
EOF
echo "Manifest: $BACKUP_DIR/manifest.txt"

echo ""
echo "Backup complete: $BACKUP_DIR"
du -sh "$BACKUP_DIR"
