#!/usr/bin/env bash
# BL-25 disposable PostgreSQL 19 disaster-recovery drill:
# - separated least-privilege application role cannot perform admin operations
# - fresh installation, migrations and HTTP CRUD work as the application role
# - backups are atomic, verified, and reject truncated/unreadable archives
# - failed backups preserve existing archives byte-for-byte
# - populated backups restore into a fresh PG 19 environment with exact data,
#   relationships and ordering preserved
# - deliberately failed restores roll back atomically
# Requires Docker, Docker Compose v2, curl, jq, and installed backend deps.
set -euo pipefail

repo_root="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd -P)"
cd "$repo_root"

for tool in docker curl jq node npm stat sha256sum; do
  if ! command -v "$tool" >/dev/null 2>&1; then
    echo "Required command is missing: $tool" >&2
    exit 1
  fi
done

work="$(mktemp -d)"
run_id="$(date -u +%Y%m%d%H%M%S)-$$"
source_project="flowboard-bl25-drill-src-${run_id}"
target_project="flowboard-bl25-drill-tgt-${run_id}"
source_port="${FLOWBOARD_DRILL_SOURCE_PORT:-5598}"
target_port="${FLOWBOARD_DRILL_TARGET_PORT:-5599}"
source_backend_port="${FLOWBOARD_DRILL_SOURCE_BACKEND_PORT:-18180}"
target_backend_port="${FLOWBOARD_DRILL_TARGET_BACKEND_PORT:-18181}"
app_user="flowboard_app"
admin_user="flowboard_admin"
app_password="bl25_app_${run_id//-/_}"
admin_password="bl25_admin_${run_id//-/_}"
source_container=""
target_container=""
source_backend_pid=""
target_backend_pid=""

fail() {
  echo "FAIL: $*" >&2
  exit 1
}
pass() {
  echo "PASS: $*"
}
run_compose() { # project, port, docker-compose args...
  local project="$1" port="$2"
  shift 2
  COMPOSE_PROJECT_NAME="$project" DB_EXPOSE_PORT="$port" DB_USER="$app_user" \
    DB_PASSWORD="$app_password" DB_ADMIN_USER="$admin_user" \
    DB_ADMIN_PASSWORD="$admin_password" \
    docker compose --env-file .env.example "$@"
}
cleanup() {
  local status=$?
  trap - EXIT
  if [[ -n "$source_backend_pid" ]]; then
    kill "$source_backend_pid" >/dev/null 2>&1 || true
    wait "$source_backend_pid" >/dev/null 2>&1 || true
  fi
  if [[ -n "$target_backend_pid" ]]; then
    kill "$target_backend_pid" >/dev/null 2>&1 || true
    wait "$target_backend_pid" >/dev/null 2>&1 || true
  fi
  run_compose "$source_project" "$source_port" down --volumes --remove-orphans >/dev/null 2>&1 || true
  run_compose "$target_project" "$target_port" down --volumes --remove-orphans >/dev/null 2>&1 || true
  rm -rf -- "$work"
  exit "$status"
}
trap cleanup EXIT

psql_admin() { # container, psql args...
  local container="$1"
  shift
  docker exec -e PGPASSWORD="$admin_password" "$container" psql -X -q \
    -h 127.0.0.1 -U "$admin_user" -d flowboard "$@"
}
psql_app() { # container, psql args...
  local container="$1"
  shift
  docker exec -e PGPASSWORD="$app_password" "$container" psql -X -q \
    -h 127.0.0.1 -U "$app_user" -d flowboard "$@"
}
snapshot() { # container
  local container="$1"
  psql_admin "$container" -tA \
    -c "SELECT 'workflow_states:'||count(*)||':'||coalesce(md5(string_agg(t::text,'|' ORDER BY t::text)),'') FROM (SELECT * FROM workflow_states) t" \
    -c "SELECT 'assignees:'||count(*)||':'||coalesce(md5(string_agg(t::text,'|' ORDER BY t::text)),'') FROM (SELECT * FROM assignees) t" \
    -c "SELECT 'tasks:'||count(*)||':'||coalesce(md5(string_agg(t::text,'|' ORDER BY t::text)),'') FROM (SELECT * FROM tasks) t" \
    -c "SELECT 'board_backups:'||count(*)||':'||coalesce(md5(string_agg(t::text,'|' ORDER BY t::text)),'') FROM (SELECT * FROM board_backups) t"
}
migrate_as_app() { # port
  local port="$1"
  (
    cd backend
    DB_HOST=127.0.0.1 DB_PORT="$port" DB_NAME=flowboard DB_USER="$app_user" \
      DB_PASSWORD="$app_password" DB_SSL=false npm run migration:run \
      >"$work/migrate-$port.log" 2>&1
  )
}
wait_ready() { # url
  local url="$1" attempt
  for attempt in $(seq 1 80); do
    if curl -fsS "$url/api/health/ready" >/dev/null 2>&1; then
      return 0
    fi
    sleep 0.25
  done
  return 1
}
start_backend() { # port, db_port, log -> sets STARTED_PID
  local port="$1" db_port="$2" log="$3"
  (cd backend && exec env DB_HOST=127.0.0.1 DB_PORT="$db_port" DB_NAME=flowboard \
    DB_USER="$app_user" DB_PASSWORD="$app_password" DB_SSL=false PORT="$port" \
    CORS_ORIGINS=http://localhost:3100 node dist/main.js) >"$log" 2>&1 &
  STARTED_PID=$!
  if ! wait_ready "http://127.0.0.1:${port}"; then
    cat "$log" >&2
    fail "backend on port ${port} did not become ready"
  fi
}

echo "[1/9] Build backend and start disposable source PostgreSQL 19"
(cd backend && npm run build) >"$work/backend-build.log" 2>&1 || {
  cat "$work/backend-build.log" >&2
  fail "backend build failed"
}
docker compose --env-file .env.example config --quiet
run_compose "$source_project" "$source_port" up -d --wait database >/dev/null
source_container="$(run_compose "$source_project" "$source_port" ps -q database)"
[[ -n "$source_container" ]] || fail "source database container did not start"
pass "fresh hardened PostgreSQL 19 database started via Compose with role-init script"

echo "[2/9] Verify least-privilege application role and denied admin operations"
attrs="$(psql_admin "$source_container" -tA -c "SELECT rolname||':'||rolsuper||':'||rolbypassrls||':'||rolcreatedb||':'||rolcreaterole||':'||rolinherit||':'||rolreplication FROM pg_roles WHERE rolname='${app_user}'")"
echo "application role attributes: ${attrs}"
[[ "$attrs" == "${app_user}:false:false:false:false:false:false" ]] ||
  fail "application role has unexpected privileges: ${attrs}"
for sql in "CREATE DATABASE bl25_probe" "CREATE ROLE bl25_probe" \
  "ALTER SYSTEM SET work_mem = '64MB'" "SELECT * FROM pg_authid LIMIT 1"; do
  if psql_app "$source_container" -c "$sql" >/dev/null 2>&1; then
    fail "application role unexpectedly succeeded: ${sql}"
  fi
done
if psql_app "$source_container" -c "SELECT 1 FROM pg_roles WHERE rolname='${admin_user}'" >/dev/null 2>&1; then
  : # reading pg_roles is allowed; the denied probes above are the security boundary
fi
pass "rolsuper/rolbypassrls/rolcreatedb/rolcreaterole/rolinherit/rolreplication are all false and admin operations are denied"

echo "[3/9] Run migrations as the application role and exercise HTTP CRUD"
migrate_as_app "$source_port"
migrate_as_app "$source_port"
psql_admin "$source_container" -tA -c "SELECT count(*) FROM workflow_states" | grep -qx '4' ||
  fail "migration did not seed four workflow states"
owner_check="$(psql_admin "$source_container" -tA -c "SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind='r' AND pg_get_userbyid(c.relowner) <> '${app_user}'")"
[[ "$owner_check" == "0" ]] || fail "migration created objects not owned by the application role"
start_backend "$source_backend_port" "$source_port" "$work/source-backend.log"
source_backend_pid="$STARTED_PID"

api="http://127.0.0.1:${source_backend_port}"
states="$(curl -fsS "$api/api/states")"
todo_id="$(jq -r '.[]|select(.name=="ToDo")|.id' <<<"$states")"
done_id="$(jq -r '.[]|select(.name=="Done")|.id' <<<"$states")"
qa_id="$(curl -fsS -X POST -H 'Content-Type: application/json' \
  -d '{"name":"QA Review","color":"#0ea5e9"}' "$api/api/states" | jq -r .id)"
alice_id="$(curl -fsS -X POST -H 'Content-Type: application/json' \
  -d '{"name":"Alice Backup","avatarColor":"#22c55e"}' "$api/api/assignees" | jq -r .id)"
bob_id="$(curl -fsS -X POST -H 'Content-Type: application/json' \
  -d '{"name":"Bob Backup","avatarColor":"#f97316"}' "$api/api/assignees" | jq -r .id)"
create_task() { # payload
  curl -fsS -X POST -H 'Content-Type: application/json' -d "$1" "$api/api/tasks" | jq -r .id
}
t1_id="$(create_task "$(jq -nc --arg stateId "$todo_id" --arg assigneeId "$alice_id" \
  '{title:"BL-25 restore seed one",description:"first task",stateId:$stateId,assigneeId:$assigneeId,priority:"HIGH",dueDate:"2027-01-15"}')")"
t2_id="$(create_task "$(jq -nc --arg stateId "$todo_id" --arg assigneeId "$bob_id" \
  '{title:"BL-25 restore seed two",description:"second task",stateId:$stateId,assigneeId:$assigneeId,priority:"CRITICAL"}')")"
t3_id="$(create_task "$(jq -nc --arg stateId "$todo_id" \
  '{title:"BL-25 restore seed three",description:"third task",stateId:$stateId,assigneeId:null,priority:"LOW"}')")"
[[ -n "$qa_id" && -n "$alice_id" && -n "$bob_id" && -n "$t1_id" && -n "$t2_id" && -n "$t3_id" ]] ||
  fail "seed CRUD did not return all expected IDs"
[[ "$(curl -sS -o /dev/null -w '%{http_code}' -X PATCH -H 'Content-Type: application/json' \
  -d '{"title":"BL-25 restore seed two patched","assigneeId":null}' "$api/api/tasks/$t2_id")" == "200" ]] ||
  fail "PATCH task failed"
[[ "$(curl -sS -o /dev/null -w '%{http_code}' -X PATCH -H 'Content-Type: application/json' \
  -d "$(jq -nc --arg stateId "$done_id" '{stateId:$stateId,targetIndex:0}')" \
  "$api/api/tasks/$t3_id/move")" == "200" ]] || fail "move task failed"
[[ "$(curl -sS -o /dev/null -w '%{http_code}' -X POST "$api/api/tasks/$t1_id/archive")" == "200" ]] ||
  fail "archive task failed"
temp_assignee="$(curl -fsS -X POST -H 'Content-Type: application/json' \
  -d '{"name":"BL-25 temp CRUD"}' "$api/api/assignees" | jq -r .id)"
[[ "$(curl -sS -o /dev/null -w '%{http_code}' -X DELETE "$api/api/assignees/$temp_assignee")" == "204" ]] ||
  fail "DELETE assignee failed"
pass "migrations, states/assignees/tasks create+patch+move+archive+delete work through HTTP as the app role"

# Import the exported board back: a replace saves the previous board into
# board_backups, so the snapshot and restore below compare a non-empty table.
curl -fsS -D "$work/export-headers.txt" "$api/api/board/export" > "$work/export.json" ||
  fail "board export failed"
export_revision="$(grep -i '^x-board-revision:' "$work/export-headers.txt" | head -n 1 | awk '{print $2}' | tr -d '\r')"
[[ -n "$export_revision" ]] || fail "board export gave no revision"
[[ "$(curl -sS -o /dev/null -w '%{http_code}' -X POST -H 'Content-Type: application/json' \
  -H "X-Board-Revision: $export_revision" --data @"$work/export.json" \
  "$api/api/board/import")" == "204" ]] || fail "board import failed"
psql_admin "$source_container" -tA -c "SELECT count(*) FROM board_backups" | grep -qx '1' ||
  fail "board import did not save one board into board_backups"
pass "board import saved one previous board into board_backups"

snapshot "$source_container" > "$work/source-snapshot.txt"
echo "[4/9] Probe atomic backup failure, interruption, truncation and preservation against real PostgreSQL"
mkdir -p "$work/bin"
cat > "$work/bin/kubectl" <<'KUBECTL'
#!/usr/bin/env bash
set -euo pipefail
container="${FAKE_KUBECTL_CONTAINER:?}"
guard_mode="${FAKE_RESTORE_GUARD:-ok}"
joined=" $* "
if [[ "$joined" == *" get deployment flowboard-backend "* ]]; then
  case "$guard_mode" in
    forbidden)
      echo 'Error from server (Forbidden): deployments.apps "flowboard-backend" is forbidden' >&2
      exit 1
      ;;
    missing-replicas)
      exit 0
      ;;
    *)
      printf '0'
      exit 0
      ;;
  esac
fi
if [[ "$joined" == *" get pods "* ]]; then
  case "$guard_mode" in
    forbidden)
      echo 'Error from server (Forbidden): pods is forbidden' >&2
      exit 1
      ;;
    pending)
      if [[ "$joined" == *"flowboard-backend"* ]]; then
        printf 'flowboard-backend-pending|Pending\n'
      fi
      exit 0
      ;;
    backup-running)
      if [[ "$joined" == *"flowboard-backup"* ]]; then
        printf 'bl25-backup-active|Running\n'
      fi
      exit 0
      ;;
    *)
      exit 0
      ;;
  esac
fi
args=("$@")
interactive=0
for ((i = 0; i < ${#args[@]}; i++)); do
  if [[ "${args[$i]}" == "-i" ]]; then
    interactive=1
  fi
  if [[ "${args[$i]}" == "--" ]]; then
    cmd=("${args[@]:i+1}")
    if [[ "${cmd[*]}" == *"pg_dump"* && -n "${FAKE_DUMP_OVERRIDE:-}" ]]; then
      cat "$FAKE_DUMP_OVERRIDE"
      exit 0
    fi
    if [[ "${cmd[*]}" == *"pg_dump"* && -n "${FAKE_SLOW_DUMP_FILE:-}" ]]; then
      while IFS= read -r line || [[ -n "$line" ]]; do
        printf '%s\n' "$line"
        sleep 0.02
      done < "$FAKE_SLOW_DUMP_FILE"
      exit 0
    fi
    if [[ "$interactive" -eq 1 ]]; then
      docker exec -i "$container" "${cmd[@]}"
    else
      docker exec "$container" "${cmd[@]}"
    fi
    exit $?
  fi
done
echo "fake kubectl: unsupported arguments: $*" >&2
exit 1
KUBECTL
chmod +x "$work/bin/kubectl"
shim_path="$work/bin:$PATH"

backup="$work/backup.dump"
PATH="$shim_path" FAKE_KUBECTL_CONTAINER="$source_container" \
  FLOWBOARD_NAMESPACE=flowboard ./kubernetes/scripts/backup-database.sh "$backup" >/dev/null
[[ -s "$backup" ]] || fail "host backup did not publish an archive"
[[ "$(stat -c %a "$backup")" == "600" ]] || fail "published backup mode is not 600"
docker exec -i "$source_container" pg_restore --list < "$backup" >/dev/null ||
  fail "published backup failed real pg_restore --list"
pass "host backup published a verified mode-600 archive"

truncated="$work/truncated.dump"
head -c 300 "$backup" > "$truncated"
existing="$work/existing.dump"
cp "$backup" "$existing"
chmod 640 "$existing"
before_hash="$(sha256sum "$existing" | awk '{print $1}')"
before_mode="$(stat -c %a "$existing")"
if PATH="$shim_path" FAKE_KUBECTL_CONTAINER="$source_container" \
  FAKE_DUMP_OVERRIDE="$truncated" ./kubernetes/scripts/backup-database.sh "$existing" >/dev/null 2>&1; then
  fail "truncated backup unexpectedly replaced the existing archive"
fi
[[ "$(sha256sum "$existing" | awk '{print $1}')" == "$before_hash" ]] ||
  fail "existing archive changed after failed backup"
[[ "$(stat -c %a "$existing")" == "$before_mode" ]] ||
  fail "existing archive permissions changed after failed backup"
if find "$work" -maxdepth 1 -type f -name '.*.tmp.*' | grep -q .; then
  fail "failed backup left a temporary archive"
fi
if PATH="$shim_path" FAKE_KUBECTL_CONTAINER="$source_container" \
  FAKE_DUMP_OVERRIDE="$truncated" ./kubernetes/scripts/backup-database.sh "$work/rejected.dump" >/dev/null 2>&1; then
  fail "truncated backup unexpectedly published a new archive"
fi
[[ ! -e "$work/rejected.dump" ]] || fail "rejected backup left a final archive"
pass "truncated archives are rejected before publication and existing archives stay byte-for-byte identical"

interrupted="$work/interrupted.dump"
PATH="$shim_path" FAKE_KUBECTL_CONTAINER="$source_container" \
  FAKE_SLOW_DUMP_FILE="$backup" ./kubernetes/scripts/backup-database.sh "$interrupted" >/dev/null 2>&1 &
interrupt_pid=$!
for _ in $(seq 1 100); do
  if find "$work" -maxdepth 1 -type f -name '.*.tmp.*' -size +0c | grep -q .; then
    break
  fi
  sleep 0.05
done
kill -TERM "$interrupt_pid"
status=0
wait "$interrupt_pid" || status=$?
[[ "$status" -ne 0 ]] || fail "interrupted backup returned success"
[[ ! -e "$interrupted" ]] || fail "interrupted backup published a partial archive"
if find "$work" -maxdepth 1 -type f -name '.*.tmp.*' | grep -q .; then
  fail "interrupted backup left a temporary archive"
fi
pass "interrupted backup left no partial final archive and no temp file"
echo "[5/9] Start a second disposable PostgreSQL 19 target with stale data"
run_compose "$target_project" "$target_port" up -d --wait database >/dev/null
target_container="$(run_compose "$target_project" "$target_port" ps -q database)"
[[ -n "$target_container" ]] || fail "target database container did not start"
migrate_as_app "$target_port"
psql_app "$target_container" -v ON_ERROR_STOP=1 \
  -c "INSERT INTO assignees(name,avatar_color) VALUES ('STALE TARGET ASSIGNEE','#000000')" \
  -c "INSERT INTO workflow_states(name,color,position) VALUES ('STALE TARGET STATE','#000000',4)" \
  -c "INSERT INTO tasks(title,description,state_id,priority,position) SELECT 'STALE TARGET TASK','stale',id,'LOW',0 FROM workflow_states WHERE name='STALE TARGET STATE'" >/dev/null
[[ "$(psql_admin "$target_container" -tA -c "SELECT count(*) FROM workflow_states WHERE name='STALE TARGET STATE'")" == "1" ]] ||
  fail "target stale seed failed"
pass "target environment initialized with stale data before restore"

echo "[6/9] Restore populated backup into the disposable target and verify data/relationships/ordering"
for guard in forbidden missing-replicas pending backup-running; do
  before_safety="$(find "$work" -maxdepth 1 -type f -name 'backup.pre-restore-safety-*.dump' | wc -l)"
  set +e
  PATH="$shim_path" FAKE_KUBECTL_CONTAINER="$target_container" FAKE_RESTORE_GUARD="$guard" \
    FLOWBOARD_NAMESPACE=flowboard ./kubernetes/scripts/restore-database.sh "$backup" --confirm \
    >"$work/guard-$guard.log" 2>&1
  guard_rc=$?
  set -e
  [[ "$guard_rc" -ne 0 ]] || fail "restore guard $guard unexpectedly succeeded"
  grep -q 'Refusing restore' "$work/guard-$guard.log" ||
    fail "restore guard $guard did not emit a refusal: $(cat "$work/guard-$guard.log")"
  after_safety="$(find "$work" -maxdepth 1 -type f -name 'backup.pre-restore-safety-*.dump' | wc -l)"
  [[ "$after_safety" == "$before_safety" ]] ||
    fail "restore guard $guard reached safety-backup creation before refusing"
done
pass "restore guards fail closed on kubectl errors, omitted replicas, pending backend Pods and active backup Pods"

PATH="$shim_path" FAKE_KUBECTL_CONTAINER="$target_container" \
  FLOWBOARD_NAMESPACE=flowboard ./kubernetes/scripts/restore-database.sh "$backup" --confirm >/dev/null
safety_count="$(find "$work" -maxdepth 1 -type f -name 'backup.pre-restore-safety-*.dump' | wc -l)"
[[ "$safety_count" == "1" ]] || fail "restore did not create exactly one pre-restore safety backup"
safety_file="$(find "$work" -maxdepth 1 -type f -name 'backup.pre-restore-safety-*.dump' | head -1)"
[[ "$(stat -c %a "$safety_file")" == "600" ]] || fail "pre-restore safety backup mode is not 600"
docker exec -i "$target_container" pg_restore --list < "$safety_file" >/dev/null ||
  fail "pre-restore safety backup failed pg_restore --list"
snapshot "$target_container" > "$work/target-snapshot.txt"
diff -u "$work/source-snapshot.txt" "$work/target-snapshot.txt" ||
  fail "restored data does not exactly match the source snapshot"
stale_count="$(psql_admin "$target_container" -tA -c "SELECT count(*) FROM workflow_states WHERE name LIKE 'STALE TARGET%'")"
[[ "$stale_count" == "0" ]] || fail "stale target rows survived restore"
owner_check="$(psql_admin "$target_container" -tA -c "SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind='r' AND pg_get_userbyid(c.relowner) <> '${app_user}'")"
[[ "$owner_check" == "0" ]] || fail "restored objects are not owned by the application role"
fk_violations="$(psql_admin "$target_container" -tA -c "SELECT count(*) FROM tasks t LEFT JOIN workflow_states ws ON ws.id=t.state_id LEFT JOIN assignees a ON a.id=t.assignee_id WHERE ws.id IS NULL OR (t.assignee_id IS NOT NULL AND a.id IS NULL)")"
[[ "$fk_violations" == "0" ]] || fail "restored tasks have broken relationships"
active_gaps="$(psql_admin "$target_container" -tA -c "SELECT count(*) FROM (SELECT state_id FROM tasks WHERE archived_at IS NULL GROUP BY state_id HAVING min(position) <> 0 OR max(position) <> count(*) - 1 OR count(DISTINCT position) <> count(*)) bad")"
[[ "$active_gaps" == "0" ]] || fail "restored active task ordering is not contiguous 0..N-1 per state"
state_gaps="$(psql_admin "$target_container" -tA -c "SELECT CASE WHEN min(position)=0 AND max(position)=count(*)-1 THEN 0 ELSE 1 END FROM workflow_states")"
[[ "$state_gaps" == "0" ]] || fail "restored workflow state ordering is not contiguous"
archived_count="$(psql_admin "$target_container" -tA -c "SELECT count(*) FROM tasks WHERE archived_at IS NOT NULL")"
[[ "$archived_count" == "1" ]] || fail "restored archive state is not preserved"
pass "restore matched source data exactly, removed stale rows, preserved FKs/ordering/ownership and the app role can read it"
echo "[7/9] Exercise HTTP CRUD against the restored target as the application role"
start_backend "$target_backend_port" "$target_port" "$work/target-backend.log"
target_backend_pid="$STARTED_PID"
target_api="http://127.0.0.1:${target_backend_port}"
target_states="$(curl -fsS "$target_api/api/states")"
[[ "$(jq 'length' <<<"$target_states")" == "5" ]] || fail "restored API does not expose five states"
restored_state="$(jq -r '.[]|select(.name=="QA Review")|.id' <<<"$target_states")"
post_restore_task="$(curl -fsS -X POST -H 'Content-Type: application/json' \
  -d "$(jq -nc --arg stateId "$restored_state" '{title:"BL-25 post-restore CRUD probe",stateId:$stateId,priority:"MEDIUM"}')" \
  "$target_api/api/tasks" | jq -r .id)"
[[ -n "$post_restore_task" ]] || fail "post-restore task create failed"
[[ "$(curl -sS -o /dev/null -w '%{http_code}' -X PATCH -H 'Content-Type: application/json' \
  -d '{"title":"BL-25 post-restore CRUD probe patched"}' "$target_api/api/tasks/$post_restore_task")" == "200" ]] ||
  fail "post-restore task patch failed"
[[ "$(curl -sS -o /dev/null -w '%{http_code}' -X DELETE "$target_api/api/tasks/$post_restore_task")" == "204" ]] ||
  fail "post-restore task delete failed"
pass "restored database supports HTTP create/patch/delete as the non-superuser app role"

kill "$target_backend_pid" >/dev/null 2>&1 || true
wait "$target_backend_pid" >/dev/null 2>&1 || true
target_backend_pid=""

echo "[8/9] Deliberately fail a restore and verify atomic rollback"
size="$(stat -c %s "$backup")"
cut_file=""
cut_amount=""
for cut in 100 200 300 500 800 1200; do
  if ((cut < size)); then
    head -c "$((size - cut))" "$backup" > "$work/cut-$cut.dump"
    if docker exec -i "$target_container" pg_restore --list < "$work/cut-$cut.dump" >/dev/null 2>&1; then
      cut_file="$work/cut-$cut.dump"
      cut_amount="$cut"
      break
    fi
  fi
done
[[ -n "$cut_file" ]] || fail "could not build an archive that passes --list but fails mid-restore"
snapshot "$target_container" > "$work/target-before-failed-restore.txt"
set +e
PATH="$shim_path" FAKE_KUBECTL_CONTAINER="$target_container" \
  FLOWBOARD_NAMESPACE=flowboard ./kubernetes/scripts/restore-database.sh "$cut_file" --confirm \
  >"$work/failed-restore.log" 2>&1
status=$?
set -e
[[ "$status" -ne 0 ]] || fail "deliberately truncated restore unexpectedly succeeded"
snapshot "$target_container" > "$work/target-after-failed-restore.txt"
diff -u "$work/target-before-failed-restore.txt" "$work/target-after-failed-restore.txt" ||
  fail "failed restore did not roll back atomically"
[[ "$(psql_app "$target_container" -tA -c "SELECT count(*) FROM workflow_states")" == "5" ]] ||
  fail "application role cannot read the target after rolled-back restore"
pass "mid-restore failure after passing --list (tail cut ${cut_amount}B) rolled back atomically with identical data"

echo "[9/9] Disaster-recovery drill summary"
echo "All BL-25 disposable drill scenarios passed (source/target projects: ${source_project}, ${target_project})."
