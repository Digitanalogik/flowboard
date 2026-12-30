#!/usr/bin/env bash
# BL-25: create a verified, restrictive-permission, custom-format Flowboard
# database backup and publish it atomically.
#
# The dump is streamed from the PostgreSQL pod into a private temp file in the
# destination directory, validated with `pg_restore --list` inside the pod,
# and only then renamed onto the final path. Any failure or interruption
# removes the temp file and leaves an existing destination untouched.
set -euo pipefail

namespace="${FLOWBOARD_NAMESPACE:-flowboard}"
output="${1:-flowboard-backup-$(date -u +%Y%m%dT%H%M%SZ).dump}"

if [[ -z "$output" ]]; then
  echo "Usage: $0 [output-file]" >&2
  exit 2
fi
if ! command -v "${KUBECTL:-kubectl}" >/dev/null 2>&1; then
  echo "Required command is missing: ${KUBECTL:-kubectl}" >&2
  exit 1
fi
if [[ -d "$output" ]]; then
  echo "Backup destination must be a file, not a directory: $output" >&2
  exit 1
fi

output_dir="$(dirname -- "$output")"
output_base="$(basename -- "$output")"
if [[ ! -d "$output_dir" ]]; then
  echo "Backup destination directory does not exist: $output_dir" >&2
  exit 1
fi
output_dir="$(cd -- "$output_dir" && pwd -P)"
output="${output_dir}/${output_base}"

umask 077
tmp="$(mktemp "${output_dir}/.${output_base}.tmp.XXXXXX")"
dump_pid=""

cleanup() {
  rm -f -- "$tmp"
}
on_signal() {
  local code="$1"
  if [[ -n "$dump_pid" ]]; then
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

# Stream without buffering a full archive in shell variables and stop the
# child immediately when this script is interrupted mid-dump.
"${KUBECTL:-kubectl}" -n "$namespace" exec statefulset/flowboard-database -- sh -c \
  'PGPASSWORD="$POSTGRES_PASSWORD" pg_dump --host=127.0.0.1 --username="$POSTGRES_USER" --dbname="$POSTGRES_DB" --format=custom --no-owner --no-privileges' \
  > "$tmp" &
dump_pid=$!
set +e
wait "$dump_pid"
status=$?
set -e
dump_pid=""
if [[ "$status" -ne 0 ]]; then
  echo "pg_dump failed with exit status ${status}; no backup was published" >&2
  exit "$status"
fi

if [[ ! -s "$tmp" ]]; then
  echo "Refusing to publish an empty backup: $output" >&2
  exit 1
fi

# Verify archive readability with the PostgreSQL client tooling in the pod;
# the host does not need any PostgreSQL binaries installed.
if ! "${KUBECTL:-kubectl}" -n "$namespace" exec -i statefulset/flowboard-database -- \
  sh -c 'pg_restore --list >/dev/null' < "$tmp"; then
  echo "Backup archive failed pg_restore --list verification; no backup was published" >&2
  exit 1
fi

mv -f -- "$tmp" "$output"
echo "Database backup created and verified: $output"
