#!/usr/bin/env bash
set -euo pipefail

namespace="${FLOWBOARD_NAMESPACE:-flowboard}"
output="${1:-flowboard-backup-$(date -u +%Y%m%dT%H%M%SZ).dump}"
umask 077

kubectl -n "$namespace" exec statefulset/flowboard-database -- sh -c \
  'PGPASSWORD="$POSTGRES_PASSWORD" pg_dump --username="$POSTGRES_USER" --dbname="$POSTGRES_DB" --format=custom' \
  > "$output"

if [[ ! -s "$output" ]]; then
  echo "Backup is empty: $output" >&2
  exit 1
fi

echo "Database backup created: $output"
