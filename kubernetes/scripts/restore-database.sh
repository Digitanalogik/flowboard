#!/usr/bin/env bash
# BL-25: verified, atomic single-transaction restore of a Flowboard backup.
#
# Safety contract:
# - fails closed unless it can prove the backend Deployment is at 0 replicas
#   and no backend Pod (Pending init/migration, Running, etc.) still exists
# - fails closed while an active flowboard-backup Pod holds database locks
# - verifies the archive with `pg_restore --list` before touching the database
# - takes and verifies a pre-restore safety backup first
# - restores with --single-transaction --exit-on-error so a corrupt or
#   incompatible archive rolls back atomically instead of leaving a partial DB
# - requires a clean target database: --clean drops only objects listed in
#   the archive, so tables or rows from a newer schema that the archive does
#   not mention would survive and the migrations log would revert under them.
#   Restore into a fresh/empty database (or a fresh volume), never onto a
#   live one that may hold objects the archive predates.
# - restores objects as the least-privilege application role via --role
# - verifies the application role can authenticate and read the restored schema
set -euo pipefail

namespace="${FLOWBOARD_NAMESPACE:-flowboard}"
archive="${1:-}"
confirm="${2:-}"

if [[ -z "$archive" || "$confirm" != "--confirm" ]]; then
  echo "Usage: $0 <verified-backup.dump> --confirm" >&2
  echo "Restore is destructive; scale deployment/flowboard-backend to 0 first." >&2
  echo "Restore only into a clean target database: --clean cannot remove objects the archive does not list." >&2
  exit 2
fi
if [[ ! -f "$archive" || ! -r "$archive" || ! -s "$archive" ]]; then
  echo "Restore archive is missing, unreadable, or empty: $archive" >&2
  exit 1
fi
if ! command -v "${KUBECTL:-kubectl}" >/dev/null 2>&1; then
  echo "Required command is missing: ${KUBECTL:-kubectl}" >&2
  exit 1
fi

archive_dir="$(cd -- "$(dirname -- "$archive")" && pwd -P)"
archive="${archive_dir}/$(basename -- "$archive")"

if ! replicas="$("${KUBECTL:-kubectl}" -n "$namespace" get deployment flowboard-backend \
  -o jsonpath='{.spec.replicas}')"; then
  echo "Refusing restore: unable to query deployment/flowboard-backend; refusing to guess backend state" >&2
  exit 1
fi
if [[ -z "$replicas" ]]; then
  replicas=1
fi
if [[ ! "$replicas" =~ ^[0-9]+$ ]]; then
  echo "Refusing restore: deployment/flowboard-backend has unexpected spec.replicas='${replicas}'" >&2
  exit 1
fi
if ((replicas != 0)); then
  echo "Refusing restore: scale deployment/flowboard-backend to 0 first (spec.replicas=${replicas})" >&2
  exit 1
fi

if ! backend_pods="$("${KUBECTL:-kubectl}" -n "$namespace" get pods \
  -l app.kubernetes.io/name=flowboard-backend \
  -o jsonpath='{range .items[*]}{.metadata.name}{"("}{.status.phase}{") "}{end}')"; then
  echo "Refusing restore: unable to list flowboard-backend Pods; refusing to guess writer state" >&2
  exit 1
fi
if [[ -n "$backend_pods" ]]; then
  echo "Refusing restore: backend pod(s) still exist (including Pending migration init Pods): ${backend_pods}" >&2
  exit 1
fi

if ! backup_pods_raw="$("${KUBECTL:-kubectl}" -n "$namespace" get pods \
  -l app.kubernetes.io/name=flowboard-backup,app.kubernetes.io/component=database-backup \
  -o jsonpath='{range .items[*]}{.metadata.name}{"|"}{.status.phase}{"\n"}{end}')"; then
  echo "Refusing restore: unable to list flowboard-backup Pods; refusing to guess backup lock state" >&2
  exit 1
fi
active_backup_pods=""
while IFS='|' read -r pod_name pod_phase; do
  if [[ -z "$pod_name" ]]; then
    continue
  fi
  case "$pod_phase" in
    Succeeded | Failed) ;;
    *) active_backup_pods+="${pod_name}(${pod_phase}) " ;;
  esac
done <<<"$backup_pods_raw"
if [[ -n "$active_backup_pods" ]]; then
  echo "Refusing restore: active backup Pod(s) may hold locks: ${active_backup_pods}; wait for the backup Job or suspend the CronJob first" >&2
  exit 1
fi

# Reject unreadable/truncated archives before any destructive action.
if ! "${KUBECTL:-kubectl}" -n "$namespace" exec -i statefulset/flowboard-database -- \
  sh -c 'pg_restore --list >/dev/null' < "$archive"; then
  echo "Restore archive failed pg_restore --list verification: $archive" >&2
  exit 1
fi

safety_backup="${archive%.dump}.pre-restore-safety-$(date -u +%Y%m%dT%H%M%SZ).dump"
FLOWBOARD_NAMESPACE="$namespace" "$(dirname -- "$0")/backup-database.sh" "$safety_backup"

"${KUBECTL:-kubectl}" -n "$namespace" exec -i statefulset/flowboard-database -- sh -c \
  'PGPASSWORD="$POSTGRES_PASSWORD" pg_restore --host=127.0.0.1 --single-transaction --exit-on-error --clean --if-exists --no-owner --no-privileges --role="${FLOWBOARD_APP_USER:-flowboard_app}" --username="$POSTGRES_USER" --dbname="$POSTGRES_DB"' \
  < "$archive"

"${KUBECTL:-kubectl}" -n "$namespace" exec statefulset/flowboard-database -- sh -c \
  'PGPASSWORD="$FLOWBOARD_APP_PASSWORD" psql --host=127.0.0.1 --username="$FLOWBOARD_APP_USER" --dbname="$POSTGRES_DB" --tuples-only --no-align --set=ON_ERROR_STOP=1 --command="SELECT count(*) FROM workflow_states"' \
  >/dev/null

echo "Database restore completed atomically and verified for the application role: $archive"
echo "Pre-restore safety backup: $safety_backup"
