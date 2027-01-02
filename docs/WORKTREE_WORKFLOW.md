# Workflow

## 1. Claim

1. Run `make check-roadmap`. Choose from **Ready now**, starting with the next release.
2. Check that no open issue, PR or worktree (`make ws-list`) already covers it.
3. Record the claim in a [workstream issue](../.github/ISSUE_TEMPLATE/workstream.md): the item, who does it, who reviews it, and the port slot.
4. Create the worktree from the clean primary checkout:

```bash
git fetch origin && git pull --ff-only origin main
make ws-new SLUG=bl56-four-columns SLOT=1
cd ../flowboard-worktrees/bl56-four-columns
```

`ws-new` creates `ws/<slug>`, installs packages and runs `make verify`. Start the slug with the item's ID. Then [load the slot](#port-slots).

Of four slots, use two for writers, one for review and one for fixes or a second review.

### Who does what

| Who | Suits | Pass it on when |
| --- | --- | --- |
| A local model | One file: a test, a measurement, a survey | The same error comes back after one targeted fix |
| A low-cost hosted model | A contained change against a settled contract | The contract or the write paths would have to change, or it is about caching and races |
| A strong model | SQL, contracts, caching, drag and drop, security | It is ready for another session to review |
| The maintainer | Sign-offs, staging, releases, what to build | - |

Use **Made with** in the next five PRs to compare similar items and refine this table.

Any agent can start from this prompt:

```text
Do BL-<nn>. Read AGENTS.md, docs/backlog/BL-<nn>.md and the code it names.
First confirm the origin/main commit, your write paths, your port slot and who
reviews. Stay inside the spec. If something it needs is missing or reserved,
stop and say so. Use made-up data. Finish with the review request described in
docs/REVIEW.md. Never merge, deploy or release.
```

## 2. Plan

Read the item's spec and the matching section of the [knowledge map](KNOWLEDGE_MAP.md). Reproduce the problem or measure the starting point before changing anything.

Before coding, write down the smallest useful result, how it could fail, and how to roll it back. Get a second opinion on the design if the change touches the schema, an API contract, drag and drop, sign-in, ingress or Kubernetes security. A small change inside one track needs only a short note.

Files have one writer at a time. The item's `## Write paths` is the reservation, and the check fails if two open items overlap. Docs that your change makes untrue are always in scope and are not listed. Some files need extra care:

| Shared file | Rule |
| --- | --- |
| Migrations and `data-source.ts` | One branch in the whole repository. Test forward and back; no previous-release compatibility is required until the first official external release |
| DTOs, `responses.dto.ts`, `api.ts`, `types.ts` | One writer. Settle the shapes, `null` handling and status codes first |
| `Board.tsx`, `Managers.tsx`, `styles.css` | One change after the other |
| `package.json`, lockfiles, CI, `Makefile`, image tags | In their own PR, not inside a feature |

If several items need the same file, split it first in its own PR. If you need a file that is not in your write paths, stop, add it to the spec, and run `make check-roadmap` again. File unrelated discoveries separately.

## 3. Build and verify

Write a failing test first where that is practical, then the smallest fix. Update the docs in the same PR, and move the item's row to [DELIVERED.md](DELIVERED.md).

Run `make verify` and the extra checks from [AGENTS.md](../AGENTS.md#commands). For concurrency or ordering changes, also prove the result with a direct SQL query after competing requests.

## 4. Hand over

Fetch and sync with `origin/main` before [first review](REVIEW.md). Rebase before the first push. After publication, merge updates into the branch. Never force-push. Pass `make verify` and `make merge-check` before each push. Use a branch name in the archive or verify the SHA after rebasing.

## 5. Merge and clean up

Merge one approved head at a time. Prefer green CI. If the maintainer merges without CI, run equivalent checks and record the results in the PR.

Check that `main` stays green. Then, from the primary checkout:

```bash
git pull --ff-only origin main
make ws-rm SLUG=bl56-four-columns
```

`ws-rm` stops Compose and removes the checkout and its merged branch. For reviews use `SLUG=review-<slug>`. If raw setup failed before reserving a slot, `./scripts/worktree.sh rm <slug> --no-slot` removes only a pristine checkout without a slot file or ignored files. It keeps the branch and skips Docker.

Check other branches with `make ws-list`. Follow the [review rules](REVIEW.md) if main advanced.

## Port slots

| Slot | Frontend and Playwright | Backend | Database |
| --- | --- | --- | --- |
| Primary checkout | `3000` | `8080` | `5432` |
| 1 | `3100` | `8180` | `5532` |
| 2 | `3200` | `8280` | `5632` |
| 3 | `3300` | `8380` | `5732` |
| 4 | `3400` | `8480` | `5832` |

Only linked worktrees have slots. Reload after switching shells or worktrees. Stop on error.

```bash
unset WORKTREE_SLOT COMPOSE_PROJECT_NAME IMAGE_TAG FRONTEND_PORT PLAYWRIGHT_PORT
unset BACKEND_PORT DB_EXPOSE_PORT CORS_ORIGINS
slot_env=$(./scripts/worktree.sh env) && eval "$slot_env"
```

If `.worktree.env` is missing or stale after a rename, check the original reservation and `make ws-list`. Confirm the old stack is stopped. Move a stale file outside the repo. Never copy another worktree's file. From the worktree root run `./scripts/worktree.sh init-slot 2` (use your free slot), then reload. The helper locks the reservation and refuses overwrites.

Use `./scripts/worktree.sh with-slot agy` to launch a single command. The [test commands](KNOWLEDGE_MAP.md#integration-tests) delete the slot's database.

`tools/worktree-command-generator.html` generates setup commands offline.

If a sandbox blocks a command, hand it to the user. For Antigravity, see [the worktree-ops skill](../.agents/skills/worktree-ops/SKILL.md).
