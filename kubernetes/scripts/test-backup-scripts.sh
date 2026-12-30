#!/usr/bin/env bash
# BL-25 regression tests for atomic backup publication:
# - partial/failed dumps leave no final archive and no temp files
# - interrupted dumps leave no partial archive
# - unreadable/truncated archives are rejected before publication
# - a failed backup targeting an existing archive preserves it byte-for-byte
# - the in-cluster CronJob script verifies before moving and prunes by retention
set -euo pipefail

repo_root="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd -P)"
host_script="$repo_root/kubernetes/scripts/backup-database.sh"
cluster_script="$repo_root/kubernetes/base/scripts/backup-database-cluster.sh"

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

fail() {
  echo "FAIL: $*" >&2
  exit 1
}
pass() {
  echo "PASS: $*"
}

valid_archive="$work/valid.dump"
printf 'PGDMP-fake-custom-archive\nTABLE public.tasks\nDATA\nENDMARK\n' > "$valid_archive"
export FAKE_VALID_ARCHIVE="$valid_archive"

# --- fake kubectl used by the host backup script -------------------------
mkdir -p "$work/bin"
cat > "$work/bin/kubectl" <<'KUBECTL'
#!/usr/bin/env bash
set -euo pipefail
joined=" $* "
if [[ "$joined" == *" pg_restore --list "* ]]; then
  tmp="$(mktemp)"
  trap 'rm -f "$tmp"' EXIT
  cat > "$tmp"
  if head -c 5 "$tmp" | grep -q '^PGDMP' && grep -q '^ENDMARK$' "$tmp"; then
    exit 0
  fi
  echo "fake pg_restore: unreadable or truncated archive" >&2
  exit 1
fi
if [[ "$joined" == *" pg_dump "* ]]; then
  case "${FAKE_KUBECTL_MODE:-valid}" in
    valid) cat "$FAKE_VALID_ARCHIVE" ;;
    garbage) printf 'this is not a PostgreSQL archive\n' ;;
    truncated) head -c 12 "$FAKE_VALID_ARCHIVE" ;;
    empty) : ;;
    fail)
      printf 'PGDMP-partial-before-failure\n'
      exit 7
      ;;
    interrupt)
      printf 'PGDMP-partial-before-interrupt\n'
      exec sleep 60
      ;;
    *) echo "unknown FAKE_KUBECTL_MODE" >&2; exit 1 ;;
  esac
  exit 0
fi
echo "fake kubectl: unsupported arguments: $*" >&2
exit 1
KUBECTL
chmod +x "$work/bin/kubectl"

no_hidden_temp() {
  local dir="$1"
  if find "$dir" -maxdepth 1 -type f -name '.*.tmp.*' | grep -q .; then
    fail "temporary archive left behind in $dir"
  fi
}
run_host_backup() { # mode, output
  PATH="$work/bin:$PATH" FAKE_KUBECTL_MODE="$1" "$host_script" "$2"
}

# 1. A successful backup is published with restrictive permissions.
out="$work/ok"
mkdir -p "$out"
run_host_backup valid "$out/backup.dump"
[[ -s "$out/backup.dump" ]] || fail "valid backup was not published"
cmp -s "$valid_archive" "$out/backup.dump" || fail "valid backup content mismatch"
[[ "$(stat -c %a "$out/backup.dump")" == "600" ]] || fail "backup file mode is not 600"
no_hidden_temp "$out"
pass "successful host backup publishes verified archive with mode 600"

# 2. Empty, corrupt, and truncated dumps are rejected before publication.
for mode in empty garbage truncated; do
  out="$work/reject-$mode"
  mkdir -p "$out"
  if run_host_backup "$mode" "$out/backup.dump"; then
    fail "$mode dump unexpectedly published"
  fi
  [[ ! -e "$out/backup.dump" ]] || fail "$mode dump left a final archive"
  no_hidden_temp "$out"
done
pass "unreadable/truncated/empty archives are rejected before publication"

# 2b. A directory destination is rejected without creating temp artifacts.
out="$work/dir-target"
mkdir -p "$out"
if run_host_backup valid "$out"; then
  fail "directory destination unexpectedly succeeded"
fi
if find "$out" -mindepth 1 | grep -q .; then
  fail "directory destination was modified"
fi
pass "backup refuses a directory destination without creating temp artifacts"

# 3. A dump process failing midway leaves no partial final archive.
out="$work/fail"
mkdir -p "$out"
if run_host_backup fail "$out/backup.dump"; then
  fail "failing dump unexpectedly published"
fi
[[ ! -e "$out/backup.dump" ]] || fail "failed dump left a final archive"
no_hidden_temp "$out"
pass "failed pg_dump leaves zero partial archives and zero temp files"

# 4. Interrupting a backup halfway leaves no partial archive or temp file.
out="$work/interrupt"
mkdir -p "$out"
PATH="$work/bin:$PATH" FAKE_KUBECTL_MODE=interrupt "$host_script" "$out/backup.dump" &
pid=$!
temp_seen=0
for _ in $(seq 1 100); do
  if find "$out" -maxdepth 1 -type f -name '.*.tmp.*' -size +0c | grep -q .; then
    temp_seen=1
    break
  fi
  sleep 0.05
done
[[ "$temp_seen" == "1" ]] || fail "host interrupt test never observed a temp file"
started="$(date +%s)"
kill -TERM "$pid"
status=0
wait "$pid" || status=$?
elapsed="$(( $(date +%s) - started ))"
[[ "$elapsed" -lt 5 ]] || fail "interrupted host backup did not exit promptly (${elapsed}s)"
[[ "$status" -ne 0 ]] || fail "interrupted backup returned success"
[[ ! -e "$out/backup.dump" ]] || fail "interrupted backup published a partial archive"
no_hidden_temp "$out"
pass "interrupted backup leaves zero partial final archive and zero temp files promptly"

# 5. A failed backup targeting an existing valid archive preserves it exactly.
out="$work/preserve"
mkdir -p "$out"
existing="$out/existing.dump"
printf 'previous-valid-archive-bytes\n' > "$existing"
chmod 640 "$existing"
before_hash="$(sha256sum "$existing" | awk '{print $1}')"
before_mode="$(stat -c %a "$existing")"
for mode in fail garbage truncated; do
  if PATH="$work/bin:$PATH" FAKE_KUBECTL_MODE="$mode" "$host_script" "$existing"; then
    fail "backup targeting existing archive unexpectedly succeeded in $mode mode"
  fi
  [[ "$(sha256sum "$existing" | awk '{print $1}')" == "$before_hash" ]] ||
    fail "existing archive changed after $mode failure"
  [[ "$(stat -c %a "$existing")" == "$before_mode" ]] ||
    fail "existing archive permissions changed after $mode failure"
  no_hidden_temp "$out"
done
pass "failed backup preserves a pre-existing archive byte-for-byte"
# --- fake pg_dump/pg_restore used by the in-cluster script ---------------
mkdir -p "$work/bin-pg"
cat > "$work/bin-pg/pg_dump" <<'PGDUMP'
#!/usr/bin/env bash
set -euo pipefail
case "${FAKE_CLUSTER_MODE:-valid}" in
  valid) cat "$FAKE_VALID_ARCHIVE" ;;
  garbage) printf 'corrupt\n' ;;
  truncated) head -c 12 "$FAKE_VALID_ARCHIVE" ;;
  empty) : ;;
  fail)
    printf 'PGDMP-partial-before-failure\n'
    exit 5
    ;;
  interrupt)
    printf 'PGDMP-partial-before-interrupt\n'
    exec sleep 60
    ;;
  *) echo "unknown FAKE_CLUSTER_MODE" >&2; exit 1 ;;
esac
PGDUMP
cat > "$work/bin-pg/pg_restore" <<'PGRESTORE'
#!/usr/bin/env bash
set -euo pipefail
archive="${!#}"
if head -c 5 "$archive" | grep -q '^PGDMP' && grep -q '^ENDMARK$' "$archive"; then
  exit 0
fi
echo "fake pg_restore: unreadable or truncated archive" >&2
exit 1
PGRESTORE
chmod +x "$work/bin-pg/pg_dump" "$work/bin-pg/pg_restore"

run_cluster_backup() { # mode, backup-dir, retention-days
  PATH="$work/bin-pg:$PATH" FAKE_CLUSTER_MODE="$1" BACKUP_DIR="$2" \
    BACKUP_RETENTION_DAYS="${3:-14}" sh "$cluster_script"
}

out="$work/cluster-ok"
mkdir -p "$out"
run_cluster_backup valid "$out"
published="$(find "$out" -maxdepth 1 -type f -name 'flowboard-backup-*.dump')"
[[ -n "$published" ]] || fail "cluster backup was not published"
cmp -s "$valid_archive" "$published" || fail "cluster backup content mismatch"
[[ "$(stat -c %a "$published")" == "600" ]] || fail "cluster backup mode is not 600"
no_hidden_temp "$out"
pass "in-cluster backup publishes verified archive with mode 600"

for mode in garbage truncated fail empty; do
  out="$work/cluster-reject-$mode"
  mkdir -p "$out"
  if run_cluster_backup "$mode" "$out"; then
    fail "cluster $mode dump unexpectedly published"
  fi
  if find "$out" -maxdepth 1 -type f | grep -q .; then
    fail "cluster $mode failure left files behind"
  fi
done
pass "in-cluster backup rejects corrupt/truncated/failed/empty dumps without leftovers"

out="$work/cluster-interrupt"
mkdir -p "$out"
PATH="$work/bin-pg:$PATH" FAKE_CLUSTER_MODE=interrupt BACKUP_DIR="$out" sh "$cluster_script" &
pid=$!
temp_seen=0
for _ in $(seq 1 100); do
  if find "$out" -maxdepth 1 -type f -name '.*.tmp.*' -size +0c | grep -q .; then
    temp_seen=1
    break
  fi
  sleep 0.05
done
[[ "$temp_seen" == "1" ]] || fail "cluster interrupt test never observed a temp file"
started="$(date +%s)"
kill -TERM "$pid"
status=0
wait "$pid" || status=$?
elapsed="$(( $(date +%s) - started ))"
[[ "$elapsed" -lt 5 ]] || fail "interrupted cluster backup did not exit promptly (${elapsed}s)"
[[ "$status" -ne 0 ]] || fail "interrupted cluster backup returned success"
if find "$out" -maxdepth 1 -type f | grep -q .; then
  fail "interrupted cluster backup left files behind"
fi
pass "interrupted in-cluster backup exits promptly and leaves no partial or temp archive"

out="$work/cluster-retention"
mkdir -p "$out"
old="$out/flowboard-backup-19990101T000000Z.dump"
recent="$out/flowboard-backup-20990101T000000Z.dump"
old_temp="$out/.flowboard-backup-19990101T000000Z.tmp.ABC123"
printf 'old\n' > "$old"
printf 'recent\n' > "$recent"
printf 'stale-temp\n' > "$old_temp"
touch -d '30 days ago' "$old" "$old_temp"
run_cluster_backup valid "$out" 14
[[ ! -e "$old" ]] || fail "expired backup was not pruned"
[[ ! -e "$old_temp" ]] || fail "expired orphaned temp file was not pruned"
[[ -e "$recent" ]] || fail "recent backup was pruned"
new_count="$(find "$out" -maxdepth 1 -type f -name 'flowboard-backup-*.dump' | wc -l || true)"
[[ "$new_count" == "2" ]] || fail "expected recent + new backup after retention, found $new_count"
no_hidden_temp "$out"
pass "in-cluster retention prunes expired archives and orphaned temp files after publication"

echo "Atomic backup script test suite: PASS"
