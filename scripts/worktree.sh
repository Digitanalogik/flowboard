#!/usr/bin/env bash
set -euo pipefail

PROGRAM=${0##*/}
HUB_DIR=
GIT_COMMON_DIR=
WORKTREES_DIR=
CURRENT_ROOT=
LOCK_FILE=
LOCK_DIR=
LOCK_FD=
LOCK_HELD=0
SLOT=
SLOT_OWNER=
FEATURE_COUNT=0
PRINT_PATH=0
WT_PATHS=()
WT_BRANCHES=()
WT_HEADS=()
SLOT_SETTINGS=()

die() {
  printf 'error: %s\n' "$*" >&2
  exit 1
}

warn() {
  printf 'warning: %s\n' "$*" >&2
}

usage() {
  printf '%s\n' \
    "Usage: $PROGRAM <command> [options]" \
    "" \
    "  new <slug> [--slot <1-4>] [--no-verify] [--print-path]" \
    "  review <slug> <sha> [--slot <1-4>] [--no-verify]" \
    "  init-slot <1-4> (reserve a free slot for a missing .worktree.env)" \
    "  with-slot <command> [args...] (run with validated slot settings)" \
    "  env" \
    "  list" \
    "  merge-check [<commit>]" \
    "  rm <slug> [--no-slot] (use review-<slug> for review checkouts)" \
    "  --no-slot removes only a pristine, slotless checkout and keeps its branch." \
    "  help | --help" \
    "" \
    "Create isolated feature/review worktrees with unique host slots." \
    "--no-verify skips make verify (make install still runs)." \
    "--print-path prints only the new absolute path on stdout." \
    "list shows whether each worktree, uncommitted work included, merges into" \
    "the last fetched origin/main." \
    "merge-check fetches origin/main and trial-merges HEAD or <commit> into it." \
    "rm refuses dirty worktrees and never force-deletes branches."
}

validate_slug() {
  local slug=$1
  if [[ ! $slug =~ ^[a-z0-9][a-z0-9-]{0,48}$ ]]; then
    die "invalid slug '$slug' (expected ^[a-z0-9][a-z0-9-]{0,48}$)"
  fi
  if [[ $slug == main || $slug == master || $slug == review-* || $slug == *..* ]]; then
    die "reserved or unsafe slug '$slug'"
  fi
}

validate_slot() {
  local slot=$1
  [[ $slot =~ ^[1-4]$ ]] || die "slot must be one of 1, 2, 3, or 4"
}

validate_sha() {
  local sha=$1
  [[ $sha =~ ^[0-9a-fA-F]{7,64}$ ]] ||
    die "invalid commit SHA '$sha' (expected a hexadecimal commit ID)"
}

init_repo() {
  local common
  if ! CURRENT_ROOT=$(git rev-parse --show-toplevel 2>/dev/null); then
    die "run this command from the hub or an existing Git worktree"
  fi
  if ! common=$(git -C "$CURRENT_ROOT" rev-parse --git-common-dir); then
    die "could not determine the Git common directory"
  fi
  common=${common%/}
  if [[ $common != /* ]]; then
    common="$CURRENT_ROOT/$common"
  fi
  if ! GIT_COMMON_DIR=$(cd "$common" && pwd -P); then
    die "could not locate the Git common directory"
  fi
  if [[ $GIT_COMMON_DIR == */.git ]]; then
    HUB_DIR=${GIT_COMMON_DIR%/.git}
  else
    HUB_DIR=$GIT_COMMON_DIR
  fi
  [[ -n $HUB_DIR && -d $HUB_DIR ]] || die "could not locate the repository hub"
  WORKTREES_DIR="$(dirname "$HUB_DIR")/flowboard-worktrees"
}

release_lock() {
  if [[ -n $LOCK_FD ]]; then
    exec 9>&-
    LOCK_FD=
  fi
  if ((LOCK_HELD)); then
    if ! rmdir "$LOCK_DIR" 2>/dev/null; then
      warn "could not release worktree lock: $LOCK_DIR"
    fi
    LOCK_HELD=0
  fi
}

acquire_lock() {
  LOCK_FILE="$GIT_COMMON_DIR/worktree-helper.lock"
  if command -v flock >/dev/null 2>&1; then
    if ! exec 9>>"$LOCK_FILE"; then
      die "could not open worktree lock: $LOCK_FILE"
    fi
    if ! flock -x 9; then
      die "could not acquire worktree lock: $LOCK_FILE"
    fi
    LOCK_FD=9
  else
    # Fallback for hosts without util-linux flock; the EXIT trap releases it.
    LOCK_DIR="$GIT_COMMON_DIR/worktree-helper.lock.d"
    while ! mkdir "$LOCK_DIR" 2>/dev/null; do
      sleep 0.05
    done
    LOCK_HELD=1
  fi
  trap release_lock EXIT
}

load_worktrees() {
  local listing='' line
  WT_PATHS=()
  WT_BRANCHES=()
  WT_HEADS=()
  if ! listing=$(git -C "$HUB_DIR" worktree list --porcelain); then
    die "could not list Git worktrees"
  fi
  while IFS= read -r line; do
    case $line in
      worktree\ *)
        WT_PATHS+=("${line#worktree }")
        WT_BRANCHES+=('(detached)')
        WT_HEADS+=('')
        ;;
      HEAD\ *)
        if ((${#WT_PATHS[@]} > 0)); then
          WT_HEADS[$((${#WT_PATHS[@]} - 1))]=${line#HEAD }
        fi
        ;;
      branch\ *)
        if ((${#WT_PATHS[@]} > 0)); then
          WT_BRANCHES[$((${#WT_PATHS[@]} - 1))]=${line#branch }
        fi
        ;;
      bare)
        if ((${#WT_PATHS[@]} > 0)); then
          WT_BRANCHES[$((${#WT_PATHS[@]} - 1))]='(bare)'
        fi
        ;;
    esac
  done <<< "$listing"
}

read_slot() {
  local file=$1 line='' value
  [[ -f $file ]] || return 1
  while IFS= read -r line || [[ -n $line ]]; do
    line=${line%$'\r'}
    line=${line#export }
    case $line in
      WORKTREE_SLOT=*)
        value=${line#WORKTREE_SLOT=}
        if [[ $value =~ ^[1-4]$ ]]; then
          printf '%s\n' "$value"
          return 0
        fi
        ;;
    esac
  done < "$file"
  return 1
}

slot_in_use() {
  local wanted=$1 except=${2:-} path slot=''
  SLOT_OWNER=
  for path in "${WT_PATHS[@]}"; do
    [[ $path == "$except" ]] && continue
    slot=$(read_slot "$path/.worktree.env" || true)
    if [[ $slot == "$wanted" ]]; then
      SLOT_OWNER=$path
      return 0
    fi
  done
  return 1
}

select_slot() {
  local requested=${1:-} n
  if [[ -n $requested ]]; then
    validate_slot "$requested"
    if slot_in_use "$requested"; then
      die "slot $requested is already in use by $SLOT_OWNER"
    fi
    SLOT=$requested
    return
  fi
  for n in 1 2 3 4; do
    if ! slot_in_use "$n"; then
      SLOT=$n
      return
    fi
  done
  die "no unused worktree slot remains in 1..4"
}

count_feature_worktrees() {
  local i
  FEATURE_COUNT=0
  for i in "${!WT_PATHS[@]}"; do
    if [[ ${WT_BRANCHES[$i]} == refs/heads/ws/* && ${WT_PATHS[$i]} != "$HUB_DIR" ]]; then
      FEATURE_COUNT=$((FEATURE_COUNT + 1))
    fi
  done
}

# Only generated values are exported. The directory includes the review-
# prefix for detached reviews, independent of the current branch.
set_slot_settings() {
  local dir=$1 slot=$2 name=${1##*/}
  [[ $dir != "$HUB_DIR" && $dir == "$WORKTREES_DIR/$name" ]] ||
    die "run this in a linked worktree under $WORKTREES_DIR"
  validate_slug "${name#review-}"
  validate_slot "$slot"
  SLOT_SETTINGS=(
    "WORKTREE_SLOT=$slot"
    "COMPOSE_PROJECT_NAME=flowboard-$name-slot$slot"
    "IMAGE_TAG=dev-$name-slot$slot"
    "FRONTEND_PORT=127.0.0.1:3${slot}00"
    "PLAYWRIGHT_PORT=3${slot}00"
    "BACKEND_PORT=8${slot}80"
    "DB_EXPOSE_PORT=$((5432 + slot * 100))"
    "CORS_ORIGINS=http://localhost:3${slot}00"
  )
}

write_slot_env() {
  local file=$1/.worktree.env
  set_slot_settings "$1" "$2"
  [[ ! -e $file && ! -L $file ]] || die "refusing to overwrite $file"
  (
    umask 077
    set -C
    printf '%s\n' "${SLOT_SETTINGS[@]}" > "$file"
  )
}

validate_slot_file() {
  local file=$1/.worktree.env slot line='' actual expected
  [[ -f $file && ! -L $file ]] ||
    die "missing or unsafe $file (see docs/WORKTREE_WORKFLOW.md#port-slots)"
  slot=$(read_slot "$file") || die "invalid WORKTREE_SLOT in $file"
  set_slot_settings "$1" "$slot"
  # Compare the complete lists, preserving duplicates. A first-match lookup
  # alone would miss a second assignment overriding an earlier one.
  expected=$(printf '%s\n' "${SLOT_SETTINGS[@]}" | LC_ALL=C sort)
  actual=$(
    while IFS= read -r line || [[ -n $line ]]; do
      line=${line%$'\r'}
      [[ -z $line || $line == \#* ]] && continue
      printf '%s\n' "${line#export }"
    done < "$file" | LC_ALL=C sort
  )
  [[ $actual == "$expected" ]] ||
    die "$file does not match the worktree and slot $slot (see docs/WORKTREE_WORKFLOW.md#port-slots)"
  load_worktrees
  if slot_in_use "$slot" "$1"; then
    die "slot $slot is also reserved by $SLOT_OWNER"
  fi
}

bootstrap_worktree() {
  local dir=$1 slot=$2 no_verify=$3
  (
    cd "$dir"
    test -e .env || install -m 600 .env.example .env
    write_slot_env "$dir" "$slot"
    export "${SLOT_SETTINGS[@]}"
    make install
    if [[ $no_verify == 0 ]]; then
      make verify
    fi
  )
}

fetch_origin() {
  git -C "$HUB_DIR" fetch origin
}

maybe_fast_forward_hub() {
  local branch='' status=''
  branch=$(git -C "$HUB_DIR" branch --show-current 2>/dev/null || true)
  if ! status=$(git -C "$HUB_DIR" status --porcelain 2>/dev/null); then
    return 0
  fi
  if [[ $branch == main && -z $status ]]; then
    git -C "$HUB_DIR" pull --ff-only origin main
  else
    printf 'Hub is not a clean main checkout; skipping fast-forward.\n' >&2
  fi
}

print_new_result() {
  local dir=$1
  if [[ $PRINT_PATH == 1 ]]; then
    printf '%s\n' "$dir" >&3
  else
    printf 'Created %s\n' "$dir"
    printf 'Next: cd %q && ./scripts/worktree.sh with-slot agy\n' "$dir"
  fi
}

cmd_new() {
  (($# >= 1)) || die "new requires a slug"
  local slug=$1
  shift
  local requested_slot='' no_verify=0 print_path=0
  while (($# > 0)); do
    case $1 in
      --slot)
        (($# >= 2)) || die "--slot requires a value from 1 to 4"
        requested_slot=$2
        shift 2
        ;;
      --no-verify)
        no_verify=1
        shift
        ;;
      --print-path)
        print_path=1
        shift
        ;;
      *)
        die "unknown new option '$1'"
        ;;
    esac
  done
  validate_slug "$slug"
  if ((print_path)); then
    PRINT_PATH=1
    exec 3>&1
    exec >&2
  fi

  init_repo
  acquire_lock
  local new_dir="$WORKTREES_DIR/$slug"
  if [[ -e $new_dir ]]; then
    die "worktree directory already exists: $new_dir"
  fi
  if git -C "$HUB_DIR" show-ref --verify --quiet "refs/heads/ws/$slug"; then
    die "local branch already exists: ws/$slug"
  fi
  load_worktrees
  count_feature_worktrees
  if ((FEATURE_COUNT >= 4)); then
    die "four non-review feature worktrees are already active"
  fi
  select_slot "$requested_slot"
  fetch_origin
  maybe_fast_forward_hub
  mkdir -p "$WORKTREES_DIR"
  git -C "$HUB_DIR" worktree add --no-track -b "ws/$slug" "$new_dir" origin/main
  bootstrap_worktree "$new_dir" "$SLOT" "$no_verify"
  print_new_result "$new_dir"
}

cmd_review() {
  (($# >= 2)) || die "review requires a slug and commit SHA"
  local slug=$1 sha=$2
  shift 2
  local requested_slot='' no_verify=0
  while (($# > 0)); do
    case $1 in
      --slot)
        (($# >= 2)) || die "--slot requires a value from 1 to 4"
        requested_slot=$2
        shift 2
        ;;
      --no-verify)
        no_verify=1
        shift
        ;;
      *)
        die "unknown review option '$1'"
        ;;
    esac
  done
  validate_slug "$slug"
  validate_sha "$sha"

  init_repo
  acquire_lock
  local review_dir="$WORKTREES_DIR/review-$slug"
  if [[ -e $review_dir ]]; then
    die "review worktree directory already exists: $review_dir"
  fi
  load_worktrees
  select_slot "$requested_slot"
  fetch_origin
  if ! git -C "$HUB_DIR" cat-file -e "${sha}^{commit}" 2>/dev/null; then
    die "commit not found in this repository: $sha"
  fi
  mkdir -p "$WORKTREES_DIR"
  git -C "$HUB_DIR" worktree add --detach "$review_dir" "$sha"
  bootstrap_worktree "$review_dir" "$SLOT" "$no_verify"
  printf 'Created review worktree %s\n' "$review_dir"
}

cmd_init_slot() {
  (($# == 1)) || die "init-slot requires a slot from 1 to 4"
  init_repo
  acquire_lock
  load_worktrees
  validate_slot "$1"
  select_slot "$1"
  write_slot_env "$CURRENT_ROOT" "$SLOT"
}

cmd_with_slot() {
  (($# > 0)) || die "with-slot requires a command"
  init_repo
  validate_slot_file "$CURRENT_ROOT"
  # A child Bash must not reload another worktree's exports on startup.
  unset BASH_ENV
  export "${SLOT_SETTINGS[@]}"
  exec "$@"
}

cmd_env() {
  (($# == 0)) || die "env takes no arguments"
  init_repo
  validate_slot_file "$CURRENT_ROOT"
  printf 'export %s\n' "${SLOT_SETTINGS[@]}"
}

# Trial merge that writes objects only: no ref, index, or file changes.
# Prints the conflicting paths. Returns 0 when clean, 1 on conflicts, and 2
# when Git could not run the merge.
conflicts_with_main() {
  local commit=$1 output='' code=0
  output=$(git -C "$HUB_DIR" merge-tree --write-tree --name-only --no-messages \
    refs/remotes/origin/main "$commit" 2>/dev/null) || code=$?
  case $code in
    0) return 0 ;;
    1)
      # The first line is the merged tree ID.
      printf '%s\n' "${output#*$'\n'}"
      return 1
      ;;
    *) return 2 ;;
  esac
}

# Commit-shaped copy of a worktree, including uncommitted and untracked files.
# It works on a copy of the index, so it never blocks an agent using the
# worktree at the same time.
snapshot_commit() {
  local path=$1 index='' temp='' tree='' commit=''
  index=$(git -C "$path" rev-parse --path-format=absolute --git-path index) ||
    return 1
  temp=$(mktemp) || return 1
  if cp "$index" "$temp" &&
    GIT_INDEX_FILE=$temp git -C "$path" add -A >/dev/null 2>&1 &&
    tree=$(GIT_INDEX_FILE=$temp git -C "$path" write-tree 2>/dev/null); then
    commit=$(
      GIT_AUTHOR_NAME=worktree-helper GIT_AUTHOR_EMAIL=helper@example.invalid \
        GIT_COMMITTER_NAME=worktree-helper \
        GIT_COMMITTER_EMAIL=helper@example.invalid \
        git -C "$path" commit-tree "$tree" -p HEAD -m snapshot 2>/dev/null
    ) || commit=''
  fi
  rm -f -- "$temp" "$temp.lock"
  [[ -n $commit ]] || return 1
  printf '%s\n' "$commit"
}

merge_state() {
  local path=$1 status=$2 commit='' code=0
  if [[ $status == clean ]]; then
    commit=$(git -C "$path" rev-parse HEAD 2>/dev/null) || commit=''
  else
    commit=$(snapshot_commit "$path") || commit=''
  fi
  [[ -n $commit ]] || {
    printf 'unknown\n'
    return
  }
  conflicts_with_main "$commit" >/dev/null || code=$?
  case $code in
    0) printf 'ok\n' ;;
    1) printf 'CONFLICT\n' ;;
    *) printf 'unknown\n' ;;
  esac
}

update_advice() {
  # No upstream does not prove that the branch has never been published.
  printf '%s\n' \
    "Before the first push, use git rebase origin/main." \
    "For a published branch, use git merge origin/main when an update is needed. Never force-push."
}

cmd_merge_check() {
  (($# <= 1)) || die "merge-check takes at most one commit"
  local commit=${1:-} status='' files='' code=0 behind
  init_repo
  if [[ -z $commit ]]; then
    if ! status=$(git -C "$CURRENT_ROOT" status --porcelain); then
      die "could not inspect worktree status: $CURRENT_ROOT"
    fi
    [[ -z $status ]] ||
      die "commit your work first: merge-check only sees committed changes"
    commit=HEAD
  fi
  commit=$(git -C "$CURRENT_ROOT" rev-parse --verify --quiet "$commit^{commit}") ||
    die "commit not found: ${1:-HEAD}"
  # Never fall back to a stale origin/main: that would pass a real conflict.
  git -C "$HUB_DIR" fetch --quiet origin \
    '+refs/heads/main:refs/remotes/origin/main' ||
    die "could not fetch origin/main; merge state is unknown"
  files=$(conflicts_with_main "$commit") || code=$?
  if ((code == 1)); then
    printf 'Conflicts with origin/main:\n' >&2
    printf '%s\n' "$files" | sed 's/^/  /' >&2
    update_advice >&2
    printf 'Resolve conflicts, then rerun make verify and make merge-check.\n' >&2
    exit 1
  fi
  ((code == 0)) || die "git merge-tree failed (Git 2.38 or newer is required)"
  behind=$(git -C "$HUB_DIR" rev-list --count "$commit..refs/remotes/origin/main")
  printf 'Merges cleanly into origin/main (%s commit(s) behind).\n' "$behind"
  if ((behind > 0)); then
    update_advice
  fi
  # Asked here because this runs before every push, when work changes hands.
  printf 'Has someone who did not write it approved %s? %s\n' "${commit:0:7}" \
    'If not, hand it over with a review request: docs/REVIEW.md'
}

cmd_list() {
  (($# == 0)) || die "list takes no arguments"
  init_repo
  load_worktrees
  local i path branch head status_text slot merge
  local path_width=9 branch_width=6 head_width=4 status_width=20 slot_width=4
  local merge_width=15
  local -a branches=() heads=() statuses=() slots=() merges=()
  for i in "${!WT_PATHS[@]}"; do
    path=${WT_PATHS[$i]}
    branch=${WT_BRANCHES[$i]#refs/heads/}
    head=${WT_HEADS[$i]}
    [[ -n $head ]] || head='-'
    if status_text=$(git -C "$path" status --porcelain 2>/dev/null); then
      if [[ -z $status_text ]]; then
        status_text=clean
      else
        status_text=dirty
      fi
    else
      status_text=dirty
    fi
    slot=$(read_slot "$path/.worktree.env" || true)
    if [[ ! $slot =~ ^[1-4]$ ]]; then
      slot='-'
    fi
    branches[$i]=$branch
    heads[$i]=$head
    statuses[$i]=$status_text
    slots[$i]=$slot
    if [[ $path == "$HUB_DIR" ]]; then
      merge='-'
    else
      merge=$(merge_state "$path" "$status_text")
    fi
    merges[$i]=$merge
    if ((${#path} > path_width)); then path_width=${#path}; fi
    if ((${#branch} > branch_width)); then branch_width=${#branch}; fi
    if ((${#head} > head_width)); then head_width=${#head}; fi
    if ((${#status_text} > status_width)); then status_width=${#status_text}; fi
    if ((${#slot} > slot_width)); then slot_width=${#slot}; fi
  done
  printf '%-*s | %-*s | %-*s | %-*s | %-*s | %-*s\n' \
    "$path_width" WORKTREE "$branch_width" BRANCH "$head_width" HEAD \
    "$status_width" 'STATUS (clean/dirty)' "$slot_width" SLOT \
    "$merge_width" 'MERGE INTO MAIN'
  for i in "${!WT_PATHS[@]}"; do
    printf '%-*s | %-*s | %-*s | %-*s | %-*s | %-*s\n' \
      "$path_width" "${WT_PATHS[$i]}" "$branch_width" "${branches[$i]}" \
      "$head_width" "${heads[$i]}" "$status_width" "${statuses[$i]}" \
      "$slot_width" "${slots[$i]}" "$merge_width" "${merges[$i]}"
  done
}

assert_detached_head_reachable() {
  local dir=$1 head='' refs='' ref=''
  if git -C "$dir" symbolic-ref -q HEAD >/dev/null; then
    return 0
  fi
  if ! head=$(git -C "$dir" rev-parse --verify 'HEAD^{commit}'); then
    die "could not resolve detached HEAD: $dir"
  fi
  if ! refs=$(git -C "$HUB_DIR" for-each-ref --contains="$head" --format='%(refname)'); then
    die "could not check persistent references for detached HEAD $head"
  fi
  while IFS= read -r ref; do
    case $ref in
      refs/heads/*|refs/remotes/*|refs/tags/*)
        return 0
        ;;
    esac
  done <<< "$refs"
  die "refusing to remove detached worktree with unreferenced HEAD $head: $dir"
}

cmd_rm() {
  [[ $# == 1 || ( $# == 2 && $2 == --no-slot ) ]] || die "usage: rm <slug> [--no-slot]"
  local target=$1 review=0 feature_slug=''
  feature_slug=$target
  if [[ $target == main || $target == master || $target == *..* || $target == */* ]]; then
    die "unsafe worktree slug '$target'"
  fi
  if [[ $target == review-* ]]; then
    review=1
    feature_slug=${target#review-}
    validate_slug "$feature_slug"
  else
    validate_slug "$target"
  fi

  init_repo
  acquire_lock
  local dir="$WORKTREES_DIR/$target"
  [[ -d $dir ]] || die "worktree directory not found: $dir"
  [[ ! -L $dir ]] || die "refusing to remove a worktree through a symlink: $dir"
  [[ $dir != "$HUB_DIR" ]] || die "refusing to remove the repository hub"

  local status=''
  if ! status=$(git -C "$dir" status --porcelain); then
    die "could not inspect worktree status: $dir"
  fi
  if [[ -n $status ]]; then
    die "refusing to remove dirty worktree: $dir"
  fi
  assert_detached_head_reachable "$dir"

  # Raw setup can stop before it reserves a slot. Without a trusted project
  # name we cannot touch Compose. Preserve the branch and any ignored data.
  if [[ ${2:-} == --no-slot ]]; then
    [[ ! -e $dir/.worktree.env && ! -L $dir/.worktree.env ]] ||
      die "use normal removal for a worktree with a slot file"
    status=$(git -C "$dir" status --porcelain --ignored --untracked-files=all) ||
      die "could not inspect ignored files: $dir"
    [[ -z $status ]] || die "save or move untracked and ignored files first: $dir"
    git -C "$HUB_DIR" worktree remove "$dir"
    printf 'Removed checkout only. Branch and Compose resources left untouched.\n'
    return
  fi

  validate_slot_file "$dir"
  if ! command -v docker >/dev/null 2>&1; then
    die "cannot safely stop Compose: docker is unavailable; keeping $dir"
  fi
  if ! (
    cd "$dir" &&
      export "${SLOT_SETTINGS[@]}" &&
      docker compose down
  ); then
    die "Compose teardown failed; keeping worktree and slot reservation: $dir"
  fi

  git -C "$HUB_DIR" worktree remove "$dir"
  if ((review == 0)); then
    if ! git -C "$HUB_DIR" branch -d "ws/$target"; then
      warn "could not delete ws/$target; keeping branch (it may be unmerged)"
    fi
  fi
  git -C "$HUB_DIR" worktree prune
  printf 'Removed %s\n' "$dir"
}

main() {
  local command=${1:-help}
  if (($# > 0)); then
    shift
  fi
  case $command in
    new)
      cmd_new "$@"
      ;;
    review)
      cmd_review "$@"
      ;;
    init-slot)
      cmd_init_slot "$@"
      ;;
    with-slot)
      cmd_with_slot "$@"
      ;;
    env)
      cmd_env "$@"
      ;;
    list)
      cmd_list "$@"
      ;;
    merge-check)
      cmd_merge_check "$@"
      ;;
    rm)
      cmd_rm "$@"
      ;;
    help|--help|-h)
      usage
      ;;
    *)
      die "unknown command '$command' (try $PROGRAM help)"
      ;;
  esac
}

main "$@"
