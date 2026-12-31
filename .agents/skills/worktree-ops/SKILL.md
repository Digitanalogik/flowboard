---
name: worktree-ops
description: >-
  Operational runbook for creating, syncing, verifying, reviewing, and cleaning
  up Flowboard Git worktrees under Antigravity's terminal sandbox. Activate when
  starting a workstream, creating or removing a Git worktree, preparing a review
  handoff, or handling a sandbox/permission block on git, worktree, .env, or
  docker commands in this repository.
---

# Flowboard Worktree Operations & Antigravity Sandbox Guide

Use this skill alongside [`AGENTS.md`](../../../AGENTS.md),
[`docs/WORKTREE_WORKFLOW.md`](../../../docs/WORKTREE_WORKFLOW.md), and
[`docs/ROADMAP_BACKLOG.md`](../../../docs/ROADMAP_BACKLOG.md).

---

## 1. Choose the Right Execution Path Under Antigravity's Terminal Sandbox

Antigravity's terminal sandbox isolates shell commands to the active workspace
by default. Sibling paths (`../Kanban-worktrees/<slug>`), `~/.ssh`, `.env`,
external `git fetch`/`push`, `npm ci` network calls, and host Docker sockets may
be blocked.

1. **Working inside an existing bootstrapped worktree (`cd ../Kanban-worktrees/<slug> && agy`):**
   Code edits, `make check-roadmap`, linters, builds, and unit tests run cleanly
   inside the sandbox (once `node_modules` are installed).
2. **Delegating parallel research or review inside one `agy` session:**
   Use `invoke_subagent(..., Workspace: "share" | "branch")` so Antigravity
   provisions isolated workspaces inside its trusted sandbox boundary.
3. **Creating/syncing/pushing a sibling worktree or running Docker/Postgres:**
   Run the commands below if permissions allow. If **any** command is blocked by
   the sandbox or a permission deny rule, **stop immediately** (never attempt
   workarounds) and use the **Sandbox-Blocked Handoff** in Section 3.

---

## 2. Exact Flowboard Worktree Commands

### A. Create & Bootstrap a Feature Worktree (run on `main` hub)

Verify recorded assignment within the **4 durable tracks (`WS-1`–`WS-4`)** in
`.github/ISSUE_TEMPLATE/workstream.md` first, then substitute `<slug>` (e.g.
Wave 0: `bl35-worktree-toolchain`, `bl38-ci-compose-smoke`, `bl09-pg-harness`,
`bl39-openapi-contract`; Wave 1: `bl29-targeted-patch`,
`bl07-ordering-constraints`, `bl31-keyboard-dnd`, `bl06-nginx-headers`):

```bash
set -e
git status --short --branch
test "$(git branch --show-current)" = main
test -z "$(git status --porcelain)"
git worktree list
git fetch origin
git pull --ff-only origin main
slug=<slug>
mkdir -p ../Kanban-worktrees
git worktree add --no-track -b "ws/$slug" "../Kanban-worktrees/$slug" origin/main
cd "../Kanban-worktrees/$slug"
git rev-parse HEAD
test -e .env || install -m 600 .env.example .env
make install && make verify
```

Keep isolated `npm ci` `node_modules` per worktree (never symlink `node_modules`
across worktrees). Feature PRs do **not** edit `docs/ROADMAP_BACKLOG.md`,
`docs/AUDIT_REPORT.md`, or `CHANGELOG.md` mid-wave—those roll up in batched
coordinator checkpoints.

Start a dedicated sandboxed `agy` session inside the worktree:

```bash
cd "../Kanban-worktrees/$slug" && agy
```

### B. Reserve a Host Port Slot (Compose & Playwright Isolation)

| Slot    | `FRONTEND_PORT` / `PLAYWRIGHT_PORT` | `BACKEND_PORT` | `DB_EXPOSE_PORT` |
| ------- | ----------------------------------- | -------------- | ---------------- |
| Primary | `3000`                              | `8080`         | `5432`           |
| 1       | `127.0.0.1:3100` (`3100`)           | `8180`         | `5532`           |
| 2       | `127.0.0.1:3200` (`3200`)           | `8280`         | `5632`           |
| 3       | `127.0.0.1:3300` (`3300`)           | `8380`         | `5732`           |
| 4       | `127.0.0.1:3400` (`3400`)           | `8480`         | `5832`           |

```bash
export COMPOSE_PROJECT_NAME=flowboard-<slug>-slot<N>
export IMAGE_TAG=dev-<slug>-slot<N>
export FRONTEND_PORT=127.0.0.1:3<N>00 BACKEND_PORT=8<N>80 DB_EXPOSE_PORT=5<N>32
export CORS_ORIGINS=http://localhost:3<N>00
docker compose --env-file .env.example config --quiet
docker compose config --images
```

- Run `CI=1 PLAYWRIGHT_PORT=3<N>00 make e2e` inside your assigned slot
  (default `3000` when the variable is unset). An explicit custom port never
  reuses an existing server.
- Using `--env-file .env.example` validates `compose.yaml` without reading
  `.env` (avoiding sandbox blocks on `.env`).

### C. Sync Worktree Before Review / Merge

```bash
git status --short --branch
make merge-check             # fetches origin/main; lists conflicts, changes nothing
git rebase origin/main       # never pushed; otherwise: git merge origin/main
git rev-parse origin/main HEAD
git diff --stat origin/main...HEAD
git diff --check origin/main...HEAD
make verify && make merge-check
```

The `pre-push` hook repeats `merge-check`. Never bypass it with `--no-verify`.

### D. Independent Reviewer Checkout (Detached Worktree, Isolated `node_modules`)

```bash
git fetch origin
git worktree add --detach "../Kanban-worktrees/review-<slug>" <reviewed-sha>
cd "../Kanban-worktrees/review-<slug>"
test -e .env || install -m 600 .env.example .env
make install && make verify
```

Record `APPROVE` or `REQUEST CHANGES` using `.github/pull_request_template.md`
with reviewer identity, base/head SHAs, independent adverse test results, file
references, and residual risk. Renew review after any code edit or rebase.

### E. Teardown After Verified Merge (run on `main` hub)

```bash
# Stop only this worktree's Compose project first (with its exported env vars):
# docker compose down
cd /home/tatu/Code/Kanban
git worktree remove "../Kanban-worktrees/<slug>"
git fetch origin
git switch main && git pull --ff-only origin main
git branch -d "ws/$slug"
git worktree prune
git worktree list
```

---

### Helper shortcuts

The lifecycle commands are also available through `scripts/worktree.sh` and Make:

```bash
make ws-new SLUG=bl35-worktree-toolchain SLOT=1 WS_FLAGS=--no-verify
make ws-list
make ws-review SLUG=bl35-worktree-toolchain SHA="$(git rev-parse HEAD)" WS_FLAGS=--no-verify
make ws-rm SLUG=bl35-worktree-toolchain
```

Use `./scripts/worktree.sh new <slug> --print-path` for path-only stdout and
`eval "$(./scripts/worktree.sh env)"` for safe slot exports. Lifecycle mutations
use a repository-wide lock. `rm` refuses dirty worktrees, unreachable detached
heads, and mismatched Compose projects; failed teardown preserves the checkout
and slot reservation. Use an explicit `review-<slug>` target for review
checkouts; `rm <slug>` never falls back to one. It never force-deletes branches.

## 3. Sandbox-Blocked Handoff (Mandatory Fallback)

Whenever a `git`, `worktree`, `.env`, `npm`, or `docker` command fails with a
sandbox or permission error:

1. **Report the exact block** and do **not** attempt bypasses or alternate flags.
2. **Print the exact pre-filled shell commands** for the user to copy-paste in
   their host terminal.
3. **Include this concise `agy` permission guide** so the user can choose how
   permissive they want the session to be:
   - **Safest (keep sandbox ON):** Run the host bootstrap command above, then
     launch `cd "../Kanban-worktrees/<slug>" && agy`.
   - **Targeted Git access in `agy`:** Run `/permissions` inside `agy` (or edit
     `~/.gemini/antigravity-cli/settings.json`), remove broad `deny` rules on
     `git`, and add `command(git)` + `unsandboxed(git)` under **Ask** or
     **Allow** while keeping `git push --force`, `git push -f`, and
     `git reset --hard` in **Deny** (`Deny > Ask > Allow`).
   - **Trusted local machine (disable sandbox):** Run `/config` (or set
     `"enableTerminalSandbox": false` in `~/.gemini/antigravity-cli/settings.json`),
     or launch a one-off session with `agy --dangerously-skip-permissions`.
