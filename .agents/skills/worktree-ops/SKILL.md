---
name: worktree-ops
description: >-
  What to do when Antigravity's terminal sandbox blocks a git, worktree, npm,
  .env or docker command in this repository, and how to run agy inside a
  Flowboard worktree. Activate when starting or removing a worktree, or when a
  command fails with a sandbox or permission error.
---

# Worktrees under Antigravity's sandbox

The commands themselves are in
[the workflow](../../../docs/WORKTREE_WORKFLOW.md). This skill covers only what
is different in Antigravity.

The sandbox limits commands to the open workspace. These may be blocked: sibling
folders such as `../flowboard-worktrees/`, `~/.ssh`, `.env`, network access
(`git fetch`, `git push`, `npm ci`) and Docker.

## What works

- **Inside a worktree that is already set up:** start with
  `cd ../flowboard-worktrees/<slug> && ./scripts/worktree.sh with-slot agy`. Editing, `make verify` and unit tests
  then run inside the sandbox.
- **Parallel research or review:** `invoke_subagent` with
  `Workspace: "share"` or `"branch"` stays inside the sandbox.
- **Checking Compose without reading `.env`:**
  `docker compose --env-file .env.example config --quiet`

## When a command is blocked

1. Stop. Do not try other flags or another way around it.
2. Say what was blocked, and print the exact commands for the user to run in
   their own terminal, with every value filled in.
3. Continue when the user says they have run.

If this happens often, the user can allow only Git: run `/permissions` in `agy`,
or edit `~/.gemini/antigravity-cli/settings.json`, and put `command(git)` and
`unsandboxed(git)` under **Ask**. Keep `git push --force`, `git push -f` and
`git reset --hard` under **Deny**. Turning the sandbox off is the user's own
decision, so do not suggest it.
