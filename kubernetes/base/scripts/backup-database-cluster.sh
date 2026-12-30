#!/bin/sh
# BL-25: in-cluster backup used by the optional flowboard-backup CronJob.
#
# Writes a custom-format dump to a private temp file on the backup PVC,
# verifies it with `pg_restore --list`, atomically moves it to its final
# timestamped name, and only then prunes dumps older than the retention window.
# Any failure or signal removes the temp file and preserves existing backups.
set -eu

backup_dir="${BACKUP_DIR:-/backups}"
retention_days="${BACKUP_RETENTION_DAYS:-14}"
pg_host="${PGHOST:-database}"
pg_port="${PGPORT:-5432}"
pg_database="${PGDATABASE:-flowboard}"
pg_user="${PGUSER:-flowboard_admin}"

case "$retention_days" in
  '' | *[!0-9]* | 0)
    echo "BL-25 backup: BACKUP_RETENTION_DAYS must be a positive integer" >&2
    exit 1
    ;;
esac

if [ ! -d "$backup_dir" ]; then
  echo "BL-25 backup: backup directory does not exist: $backup_dir" >&2
  exit 1
fi

umask 077
timestamp="$(date -u +%Y%m%dT%H%M%SZ)"
output="$backup_dir/flowboard-backup-$timestamp.dump"
tmp="$(mktemp "$backup_dir/.flowboard-backup-$timestamp.tmp.XXXXXX")"
dump_pid=""

cleanup() {
  rm -f -- "$tmp"
}
on_signal() {
  code="$1"
  if [ -n "$dump_pid" ]; then
    kill -TERM "$dump_pid" 2>/dev/null || true
    wait "$dump_pid" 2>/dev/null || true
    dump_pid=""
  fi
  exit "$code"
}
trap cleanup EXIT
trap 'on_signal 129' HUP
trap 'on_signal 130' INT
trap 'on_signal 143' TERM

# Background the dump so a POSIX shell can handle kubelet SIGTERM immediately
# instead of deferring the trap until the foreground child exits.
pg_dump --host="$pg_host" --port="$pg_port" --username="$pg_user" \
  --dbname="$pg_database" --format=custom --no-owner --no-privileges \
  > "$tmp" &
dump_pid=$!
set +e
wait "$dump_pid"
status=$?
set -e
dump_pid=""
if [ "$status" -ne 0 ]; then
  echo "BL-25 backup: pg_dump failed with exit status $status; no backup was published" >&2
  exit "$status"
fi

if [ ! -s "$tmp" ]; then
  echo "BL-25 backup: refusing to publish an empty backup" >&2
  exit 1
fi

if ! pg_restore --list "$tmp" >/dev/null; then
  echo "BL-25 backup: archive failed pg_restore --list verification; no backup was published" >&2
  exit 1
fi

mv -f -- "$tmp" "$output"
echo "BL-25 backup: created and verified $output"

# Retention: prune only verified timestamped archives and any stale temp files
# (e.g. left by an abrupt node/pod SIGKILL) older than the retention window.
find "$backup_dir" -maxdepth 1 -type f -name 'flowboard-backup-*.dump' \
  -mtime "+$retention_days" -exec rm -f -- {} +
find "$backup_dir" -maxdepth 1 -type f -name '.flowboard-backup-*.tmp.*' \
  -mtime "+$retention_days" -exec rm -f -- {} +
