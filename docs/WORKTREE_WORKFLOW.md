# Workflow

How a change gets from the backlog to `main`. It is the same for people and AI agents. Anyone must be able to continue the work from the branch and its PR or issue alone.

## 1. Claim

1. Run `make check-roadmap`. Take an item only from **Ready now**. The other lines wait on the maintainer, on another item, or on being split.
2. Check that no open issue, PR or worktree (`make ws-list`) already covers it.
3. Record the claim in a [workstream issue](../.github/ISSUE_TEMPLATE/workstream.md): the item, who does it, who reviews it, and the port slot.
4. Create the worktree from the clean primary checkout:

```bash
git fetch origin && git pull --ff-only origin main
make ws-new SLUG=bl56-board-render SLOT=1
cd ../Kanban-worktrees/bl56-board-render
eval "$(./scripts/worktree.sh env)"   # ports, Compose project, image tag
```

`ws-new` creates the branch `ws/<slug>`, installs the packages, and runs `make verify`. Start the slug with the item's ID so the checks can match the merge to its row. At most four implementation worktrees run at once, one per slot. Use fewer when reviews pile up.

## 2. Plan

Read the item's spec and the matching section of the [knowledge map](KNOWLEDGE_MAP.md). Reproduce the problem or measure the starting point before changing anything.

Before coding, write down the smallest useful result, how it could fail, and how to roll it back. Get a second opinion on the design if the change touches the schema, an API contract, drag and drop, sign-in, ingress or Kubernetes security. A small change inside one track needs only a short note.

Files have one writer at a time. The item's `## Write paths` is the reservation, and the check fails if two open items overlap. Docs that your change makes untrue are always in scope and are not listed. Some files need extra care:

| Shared file | Rule |
| --- | --- |
| Migrations and `data-source.ts` | One branch in the whole repository. Test forward, back, and with the previous release's code |
| DTOs, `responses.dto.ts`, `api.ts`, `types.ts` | One writer. Settle the shapes, `null` handling and status codes first |
| `Board.tsx`, `Managers.tsx`, `styles.css` | One change after the other |
| `package.json`, lockfiles, CI, `Makefile`, image tags | In their own PR, not inside a feature |

If you need a file that is not in your write paths, stop, add it to the spec, and run `make check-roadmap` again. File unrelated discoveries separately.

## 3. Build and verify

Write a failing test first where that is practical, then the smallest fix. Update the docs in the same PR, and move the item's row to [DELIVERED.md](DELIVERED.md).

Run `make verify` and the extra checks from [AGENTS.md](../AGENTS.md#commands). For concurrency or ordering changes, also prove the result with a direct SQL query after competing requests.

## 4. Review

Every PR is reviewed by a person or a fresh AI session that did not write it. Approving your own work does not count.

```bash
make ws-review SLUG=bl56-board-render SHA=<head sha>
```

The reviewer works in that separate checkout, tries to break the change with at least one probe of their own, and comments on the PR with the reviewed SHA, what they ran, and `APPROVE` or `REQUEST CHANGES`. Any later change, including a rebase, needs a new look.

The maintainer also signs off on migrations, possible data loss, drag-and-drop architecture, sign-in, CORS, ingress, Kubernetes security and CI permissions.

## 5. Merge and clean up

Merge one PR at a time, with green CI on the reviewed SHA. Check that `main` stays green. Then, from the primary checkout:

```bash
git pull --ff-only origin main
make ws-rm SLUG=bl56-board-render
```

`ws-rm` stops the worktree's Compose stack and removes the checkout and its branch. It refuses if anything would be lost. Remove a review checkout with `SLUG=review-<slug>`.

After a merge, other open branches may conflict. `make ws-list` shows which ones.

## Port slots

Slots change host ports only. Inside the containers the ports stay the same.

| Slot | Frontend and Playwright | Backend | Database |
| --- | --- | --- | --- |
| Primary checkout | `3000` | `8080` | `5432` |
| 1 | `3100` | `8180` | `5532` |
| 2 | `3200` | `8280` | `5632` |
| 3 | `3300` | `8380` | `5732` |
| 4 | `3400` | `8480` | `5832` |

`eval "$(./scripts/worktree.sh env)"` exports the slot's ports with a unique Compose project name and a `dev-*` image tag, so a build never overwrites a release image. Load it in every new shell, also before `docker compose down`.

`tools/worktree-command-generator.html` is an offline page that writes these commands for a chosen slug and slot.

If a sandbox blocks a command, hand it to the user. For Antigravity, see [the worktree-ops skill](../.agents/skills/worktree-ops/SKILL.md).
