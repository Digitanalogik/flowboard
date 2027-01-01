# Workflow

How a change gets from the backlog to `main`. It is the same for people and AI agents. Anyone must be able to continue the work from the branch and its PR or issue alone.

## 1. Claim

1. Run `make check-roadmap`. Take an item only from **Ready now**, and the items of the next release first. The other lines wait on the maintainer, on another item, or on being split.
2. Check that no open issue, PR or worktree (`make ws-list`) already covers it.
3. Record the claim in a [workstream issue](../.github/ISSUE_TEMPLATE/workstream.md): the item, who does it, who reviews it, and the port slot.
4. Create the worktree from the clean primary checkout:

```bash
git fetch origin && git pull --ff-only origin main
make ws-new SLUG=bl56-four-columns SLOT=1
cd ../Kanban-worktrees/bl56-four-columns
```

`ws-new` creates `ws/<slug>`, installs packages and runs `make verify`. Start the slug with the item's ID. Then [load the slot](#port-slots).

There are four slots, and a review checkout takes one too. Start with two writers and one reviewer, and keep the fourth for fixes or a second review.

### Who does what

| Who | Suits | Pass it on when |
| --- | --- | --- |
| A local model | One file: a test, a measurement, a survey | The same error comes back after one targeted fix |
| A low-cost hosted model | A contained change against a settled contract | The contract or the write paths would have to change, or it is about caching and races |
| A strong model | SQL, contracts, caching, drag and drop, security | It is ready for another session to review |
| The maintainer | Sign-offs, staging, releases, what to build | - |

This is a first guess, not a measurement. Fill in **Made with** in the PR for the next five items, compare items of the same size, and then correct the table.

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
| Migrations and `data-source.ts` | One branch in the whole repository. Test forward, back, and with the previous release's code |
| DTOs, `responses.dto.ts`, `api.ts`, `types.ts` | One writer. Settle the shapes, `null` handling and status codes first |
| `Board.tsx`, `Managers.tsx`, `styles.css` | One change after the other |
| `package.json`, lockfiles, CI, `Makefile`, image tags | In their own PR, not inside a feature |

If you need a file that is not in your write paths, stop, add it to the spec, and run `make check-roadmap` again. File unrelated discoveries separately.

## 3. Build and verify

Write a failing test first where that is practical, then the smallest fix. Update the docs in the same PR, and move the item's row to [DELIVERED.md](DELIVERED.md).

Run `make verify` and the extra checks from [AGENTS.md](../AGENTS.md#commands). For concurrency or ordering changes, also prove the result with a direct SQL query after competing requests.

## 4. Hand over

Commit, rebase on `origin/main`, and pass the checks again. Then hand the work over for an [independent review](REVIEW.md). Approving your own work does not count.

## 5. Merge and clean up

Merge one PR at a time, and only a commit that was approved. Prefer green CI on it, because CI is the only run on a clean machine. The maintainer may merge without it, for example when GitHub is down. Then run the same checks on that commit and write the results in the PR.

Check that `main` stays green. Then, from the primary checkout:

```bash
git pull --ff-only origin main
make ws-rm SLUG=bl56-four-columns
```

`ws-rm` stops the worktree's Compose stack and removes the checkout and its branch. It refuses if anything would be lost. Remove a review checkout with `SLUG=review-<slug>`.

After a merge, rebase the other open branches. `make ws-list` shows which ones conflict.

## Port slots

Slots change host ports only. Inside the containers the ports stay the same.

| Slot | Frontend and Playwright | Backend | Database |
| --- | --- | --- | --- |
| Primary checkout | `3000` | `8080` | `5432` |
| 1 | `3100` | `8180` | `5532` |
| 2 | `3200` | `8280` | `5632` |
| 3 | `3300` | `8380` | `5732` |
| 4 | `3400` | `8480` | `5832` |

Load the slot in every new shell and after switching worktrees. If this fails, stop before running any Compose command.

```bash
unset WORKTREE_SLOT COMPOSE_PROJECT_NAME IMAGE_TAG FRONTEND_PORT PLAYWRIGHT_PORT
unset BACKEND_PORT DB_EXPOSE_PORT CORS_ORIGINS
slot_env=$(./scripts/worktree.sh env) && eval "$slot_env" &&
  : "${WORKTREE_SLOT:?}" "${COMPOSE_PROJECT_NAME:?}" "${IMAGE_TAG:?}" \
    "${FRONTEND_PORT:?}" "${PLAYWRIGHT_PORT:?}" "${BACKEND_PORT:?}" \
    "${DB_EXPOSE_PORT:?}" "${CORS_ORIGINS:?}"
```

For disposable tests, use the [guarded commands](KNOWLEDGE_MAP.md#integration-tests).

`tools/worktree-command-generator.html` generates setup commands offline.

If a sandbox blocks a command, hand it to the user. For Antigravity, see [the worktree-ops skill](../.agents/skills/worktree-ops/SKILL.md).
