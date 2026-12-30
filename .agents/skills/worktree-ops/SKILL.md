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
external `git fetch`/`push`, and host Docker sockets may be blocked.

1. **Working inside an existing worktree (`cd ../Kanban-worktrees/<slug> && agy`):**
   Code edits, `make verify`, builds, linters, and unit tests run cleanly inside
   the sandbox.
2. **Delegating parallel work inside one `agy` session:**
   Use `invoke_subagent(..., Workspace: "share" | "branch")` so Antigravity
   provisions isolated worktrees inside its trusted sandbox boundary.
3. **Creating/syncing/pushing a sibling worktree from the `main` hub:**
   Run the commands below if permissions allow. If **any** command is blocked by
   the sandbox or a permission deny rule, **stop immediately** (never attempt
   workarounds) and use the **Sandbox-Blocked Handoff** in Section 3.

---

## 2. Exact Flowboard Worktree Commands

### A. Create & Bootstrap a Feature Worktree (run on `main` hub)

Verify coordinator assignment in `.github/ISSUE_TEMPLATE/workstream.md` first,
then substitute `<slug>` (e.g. `bl29-task-patch`, `bl09-pg-harness`,
`bl31-keyboard`, `bl06-nginx`):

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

Then start a dedicated sandboxed `agy` session inside the new worktree:

```bash
cd "../Kanban-worktrees/$slug" && agy
```

### B. Reserve a Host Port Slot (for Live Compose Runs)

| Slot | `FRONTEND_PORT` | `BACKEND_PORT` | `DB_EXPOSE_PORT` |
| --- | --- | --- | --- |
| Primary / Playwright | `3000` | `8080` | `5432` |
| 1 | `127.0.0.1:3100` | `8180` | `5532` |
| 2 | `127.0.0.1:3200` | `8280` | `5632` |
| 3 | `127.0.0.1:3300` | `8380` | `5732` |
| 4 | `127.0.0.1:3400` | `8480` | `5832` |

```bash
export COMPOSE_PROJECT_NAME=flowboard-<slug>-slot<N>
export IMAGE_TAG=dev-<slug>-slot<N>
export FRONTEND_PORT=127.0.0.1:3<N>00 BACKEND_PORT=8<N>80 DB_EXPOSE_PORT=5<N>32
export CORS_ORIGINS=http://localhost:3<N>00
docker compose config --quiet
docker compose config --images
```

Reserve port `3000` exclusively when running `CI=1 make e2e`.

### C. Sync Worktree Before Review / Merge

```bash
git status --short --branch
git fetch origin
git rebase origin/main
git rev-parse origin/main HEAD
git diff --stat origin/main...HEAD
git diff --check origin/main...HEAD
make verify
```

### D. Independent Reviewer Checkout (Detached Read-Only Worktree)

```bash
git fetch origin
git worktree add --detach "../Kanban-worktrees/review-<slug>" <reviewed-sha>
cd "../Kanban-worktrees/review-<slug>"
test -e .env || install -m 600 .env.example .env
make install && make verify
```

Record `APPROVE` or `REQUEST CHANGES` using `.github/pull_request_template.md`
with reviewer identity, base/head SHAs, file references, and residual risk.

### E. Teardown After Verified Merge (run on `main` hub)

```bash
# Stop only this worktree's Compose project first (with its exported env vars):
# docker compose down
cd /home/tatu/Code/Kanban
git worktree remove "../Kanban-worktrees/<slug>"
git fetch origin
git switch main && git pull --ff-only origin main
git branch -d "ws/<slug>"
git worktree prune
git worktree list
```

---

## 3. Sandbox-Blocked Handoff (Mandatory Fallback)

Whenever a `git`, `worktree`, `.env`, or `docker` command fails with a sandbox
or permission error:

1. **Report the exact block** and do **not** attempt bypasses or alternate flags.
2. **Print the exact pre-filled shell commands** for the user to copy-paste in
   their host terminal.
3. **Include this concise `agy` permission guide** so the user can choose how
   permissive they want the session to be:
   - **Safest (keep sandbox ON):** Run the host worktree command above, then
     launch `cd "../Kanban-worktrees/<slug>" && agy`.
   - **Targeted Git access in `agy`:** Run `/permissions` inside `agy` (or edit
     `~/.gemini/antigravity-cli/settings.json`), remove broad `deny` rules on
     `git`, and add `command(git)` + `unsandboxed(git)` under **Ask** or
     **Allow** while keeping `git push --force`, `git push -f`, and
     `git reset --hard` in **Deny** (`Deny > Ask > Allow`).
   - **Trusted local machine (disable sandbox):** Run `/config` (or set
     `"enableTerminalSandbox": false` in `~/.gemini/antigravity-cli/settings.json`),
     or launch a one-off session with `agy --dangerously-skip-permissions`.
