#!/usr/bin/env bash
set -euo pipefail

# Restore PostgreSQL backup and pause all pending background jobs so recovery
# never blindly replays external publish/shipment writes (see TK-Studio-开发方案.md §8).
# Usage: DATABASE_URL=postgres://... ./infra/restore.sh <dump_file>

if [ -z "${DATABASE_URL:-}" ] || [ $# -lt 1 ]; then
  echo "Usage: DATABASE_URL=postgres://... $0 <dump_file>" >&2
  exit 1
fi

DUMP_FILE="$1"
if [ ! -f "$DUMP_FILE" ]; then
  echo "ERROR: Dump file not found: $DUMP_FILE" >&2
  exit 1
fi

if [ -f "${DUMP_FILE}.sha256" ]; then
  shasum -a 256 -c "${DUMP_FILE}.sha256"
fi

pg_restore --clean --if-exists --no-owner --no-privileges --dbname="$DATABASE_URL" "$DUMP_FILE"

psql "$DATABASE_URL" -v ON_ERROR_STOP=1 <<'SQL'
UPDATE jobs
SET state = 'CANCELLED',
    lease_until = NULL,
    last_error = COALESCE(last_error, 'PAUSED_AFTER_RESTORE'),
    updated_at = now()
WHERE state IN ('READY', 'RETRY', 'RUNNING');
SQL

echo "Restore complete. Pending jobs have been paused; verify remote platform state before re-enabling writes."
