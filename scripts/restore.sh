#!/bin/bash
# =============================================================================
# Restore Script (Linux / Bash)
# Usage: ./scripts/restore.sh <backup_dir>
# =============================================================================
set -euo pipefail

SOURCE=${1:-}
if [ -z "$SOURCE" ]; then
    echo "Usage: $0 <backup_dir>"
    exit 1
fi

RESTORE_DIR=$(mktemp -d /tmp/restore_XXXXXX)
echo "Restoring to $RESTORE_DIR"

# Unpack archives
if compgen -G "$SOURCE/*.zip" > /dev/null; then
    for zip in "$SOURCE"/*.zip; do
        unzip -o "$zip" -d "$RESTORE_DIR"
        echo "Unpacked $(basename "$zip")"
    done
elif compgen -G "$SOURCE/*.tar.gz" > /dev/null; then
    for tgz in "$SOURCE"/*.tar.gz; do
        tar -xzf "$tgz" -C "$RESTORE_DIR"
        echo "Unpacked $(basename "$tgz")"
    done
fi

# Restore database (custom format dump)
if [ -f "$SOURCE/database.dump" ]; then
    echo "Restoring database dump (pg_restore)..."
    pg_restore -d "${DATABASE_URL:-postgres://ocruser:ocrpass@localhost:5432/ocrdb}" "$SOURCE/database.dump"
fi

echo "Restore complete. Files extracted to $RESTORE_DIR"
echo "Copy extracted files to their destinations."

