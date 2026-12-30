#!/usr/bin/env bash
set -euo pipefail

# Backup PostgreSQL database with custom compressed format and SHA-256 checksum.
# Usage: DATABASE_URL=postgres://... ./infra/backup.sh [output_dir]

if [ -z "${DATABASE_URL:-}" ]; then
  echo "ERROR: DATABASE_URL is required" >&2
  exit 1
fi

OUT_DIR="${1:-.local/backups}"
mkdir -p "$OUT_DIR"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
FILE="$OUT_DIR/tk_studio_${STAMP}.dump"

pg_dump --format=custom --no-owner --no-privileges --dbname="$DATABASE_URL" --file="$FILE"
shasum -a 256 "$FILE" > "${FILE}.sha256"
echo "Backup written: $FILE"
