# Flowboard delivery plan

**Register state · 2027-01-02 · rolled up through `0f5e3cf` (`v1.0.7`).** The original plan was written at baseline `75ca639`.

Open work only. Finished items are in [DELIVERED.md](DELIVERED.md); every open item has a spec in [backlog/](backlog/).

**Release verdict · Wave 0 and Wave 1 are delivered.** Partial updates persist relations and preserve overlapping edits, ordering is constrained and row-locked in PostgreSQL, keyboard drag pickup and drop geometry are stable, and CI boots the real read-only container stack ([DELIVERED.md](DELIVERED.md)). Wave 2's delivery slices are complete, and `1.0.7` is released for trusted LANs. The `BL-21` child slices continue beside the value releases below. Keep deployments on a trusted LAN until Wave 4's **Public-Internet Launch Gate** (`BL-27`, whose child slices are delivered, on top of the delivered `BL-42` staging ingress) passes full negative-access verification and the live ingress evidence linked from `BL-42` is recorded.

---

## Strategic horizons & release gates

| Wave & horizon                                                                                   | User, operator, and integration capability                                                                                                                                                                                                                                                     | Hard exit gate before advancing                                                                                                                                                                          |
| ------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Wave 0 · Verification & parallelism foundations**                                              | Contributors and 4 parallel AI/human worktrees run isolated browser, PostgreSQL 19, OpenAPI contract, and real-stack Compose checks without port `3000` or `.env` collisions.                                                                                                                  | `BL-35`, `BL-38`, and `BL-09` merged to `main` (`BL-39` immediately follows `BL-09`); full repo passes lint/format, PG 19 integration harness, and Compose `smoke-test.sh` in CI.                        |
| **Wave 1 · Trusted-LAN data integrity (`delivered`)**                                                  | Concurrent task edits, reassignments, moves, archives, and state deletions persist accurately in PostgreSQL with rollback-safe ordering constraints; keyboard DnD and column drop geometry are rock-solid; the fresh-install clean slate lands with all legacy upgrade support removed.        | Every `P0` closed with empirical SQL/browser/container evidence. Clean install verified on a new immutable image tag.                                                                                    |
| **Wave 2 · Multi-device UX & contract completeness (`delivered`)**                                    | Fluid keyboard, touch, and screen-reader operation across smartphones (`320×568` / `390×844`), palmbooks (`1024×600`), tablets, ultrabooks, and desktops; configurable completion columns; local overdue dates; sanitized health probes and production Swagger gating.                         | Full task/state/assignee lifecycle verified by keyboard, touch, and narrow/short viewports; OpenAPI 3.1 parity and `BL-37` HTTP resource matrix passing in CI.                                           |
| **Wave 3 · Measured scale & production operations (`BL-21` children open)**                                    | Fast active boards (500+ tasks, 12+ columns) and paginated 10k+ archives; viewport-scroll evaluation; correlation-ID logs; non-superuser PostgreSQL role and automated off-node backups.                                                                                                       | Latency/heap benchmarks recorded (`BL-22`), symmetric cardinality limits enforced on creation and reorder, and timed K8s backup/restore drill verified (`BL-25`).                                        |
| **Wave 4 · Public-Internet Launch Gate, M2M & multi-tenant platform (`Internet & ERP Horizon`)** | Live public-internet deployment behind TLS 1.3, rate limiting, OIDC/session AuthN, and default-deny RBAC; headless server-to-server (M2M) integration via scoped API tokens & OpenAPI 3.1; clean PostgreSQL RLS multi-workspace seam toward multi-project task management & observability ERP. | **Mandatory before any internet exposure:** `BL-42` and `BL-27` verified with automated `401`/`403`/`429` adversarial suites. Multi-workspace routing gated on `BL-44` cross-tenant RLS isolation proof. |

---

## Value releases after 1.0.7

Waves 0–2 built the foundation. The next three releases are ordered by what the person using the board gains, and the remaining wave items below are scheduled around them. Each release closes one theme and ends in one decision by the maintainer.

| Release | Target      | Theme                   | What changes for the person using it                                                                 | Gate before the next release                                         |
| ------- | ----------- | ----------------------- | ---------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| 1.1.0   | 30 Jan 2027 | Phone held upright      | A phone layout of its own, cards that move by tapping, one-step archiving, a reading view            | Ship, revise or retire the phone layout (`BL-61`)                    |
| 1.2.0   | 27 Feb 2027 | Google sign-in          | Only listed accounts get in, and sign-in works on a phone at home                                     | Live evidence and the maintainer's approval on issue #24 (`BL-27`)   |
| 1.3.0   | 30 Apr 2027 | Ready to announce       | A licence, a clear README, ready-made images, a demo in the browser, and labels for several projects  | A stranger starts Flowboard from the README alone                    |

The targets come from the maintainer's own board. They are aims, not promises.

### 1.0.7 · Daily use runs smoothly (released 2027-01-01)

Delivered, in [DELIVERED.md](DELIVERED.md): `BL-19`, `BL-55`, `BL-56`, `BL-57`, `BL-58`, `BL-59`, `BL-60`, `BL-65`, `BL-78`, `BL-79` and `BL-80`. `BL-52` is retired. Gate before the next release: one week of daily use of 1.0.7 itself without a blocking problem. The maintainer's own board has run it since 2 January 2027, and their target for the gate is 16 January. The maintainer picks the next goal; `BL-27` and `BL-28` are not conditions for it, and no remote-hosting work comes first. The releases after it are a plan: `BL-76` tries 1.0.7 with real people and then confirms or changes them.

### 1.1.0 · Phone held upright

**Responsive strategy, decided by the maintainer in the phone workshop on 2027-01-01:** dragging moves a card on a computer and a tablet; on a phone held upright a Move button on the card does, and there is no dragging. That phone shows one state at a time with a tab for each, one fixed Add button and, during a search, one list with the hits of every state. This layout was built first, after the maintainer tried 1.0.7 on a phone on 2027-01-02. The Move button on other screens, the read view and one-step archiving come next. `BL-76` checks these choices on real phones.

| ID    | Priority / size | Stream | After                                       | Evidence | Outcome |
| ----- | --------------- | ------ | ------------------------------------------- | -------- | ------- |
| BL-62 | P1 S            | WS-3   | BL-55, BL-56                                | -        | Bring the phone's Move menu to every other screen, beside the drag handle: any state in two taps, also while filters are active. |
| BL-64 | P1 M            | WS-3   | BL-55, BL-62                                | -        | Open cards in a read view with the full description and working links; editing becomes a separate step. |
| BL-63 | P1 M            | WS-1   | BL-62                                       | -        | Archive every task of a completion column in one confirmed action through a transactional endpoint. |
| BL-61 | P1 S            | WS-3   | BL-55, BL-56, BL-58                         | -        | Decide whether phones keep one state at a time with tabs: ship, revise or retire. **Waits on maintainer:** seven days of use on a real phone |

### 1.2.0 · Google sign-in

Check sign-in on the target stack and on a real phone. The member/admin decision is separate from making the viewer UI read-only. Plan `BL-91` before inviting viewers. If the archive crosses its threshold earlier, reorder its overlapping UI reservations with the coordinator.

| ID    | Priority / size | Stream | After | Evidence | Outcome |
| ----- | --------------- | ------ | ----- | -------- | ------- |
| BL-66 | P1 M            | WS-4   | BL-65, BL-77 | AUD-29   | Run the ingress overlay on the home network under a real name with HTTPS, so that Google sign-in works on a phone at home. |
| BL-67 | P2 M            | WS-1   | BL-65, BL-80 | -        | Store sessions in PostgreSQL as digests, so a backend restart or deployment no longer signs everyone out. |
| BL-77 | P1 M | WS-4 | BL-65 | AUD-29 | Choose the deployment to rehearse for issue #24, then prove it with the intended provider. **Waits on maintainer:** Kubernetes with a maintained controller or an isolated Compose rehearsal |
| BL-91 | P2 M | WS-3 | BL-61, BL-62, BL-63, BL-64, BL-65 | AUD-29 | Give signed-in viewers a read-only board, details and archive. Preserve the existing member and trusted-LAN workflows. |

Start the archive slices when the [measured triggers](backlog/BL-21.md#trigger) apply. Keep one writer for each shared screen or API contract.

### 1.3.0 · Ready to announce

| ID    | Priority / size | Stream | After               | Evidence | Outcome |
| ----- | --------------- | ------ | ------------------- | -------- | ------- |
| BL-68 | P2 S            | WS-2   | BL-60, BL-64        | -        | Add the licence the maintainer chooses, a security policy, and a README that opens with pictures and the shortest working start. |
| BL-69 | P2 M            | WS-4   | BL-65, BL-68, BL-93 | -        | Publish versioned, immutable container images from release tags, so nobody has to build Flowboard to run it. |
| BL-70 | P2 S            | WS-4   | BL-55               | -        | Publish the browser version from every release tag. `aws/demo/demo.sh` puts it on AWS for nothing a month. **Waits on maintainer:** choose the new AWS address or the present host, then try it on a real phone |
| BL-71 | P2 L            | WS-1   | BL-64               | -        | Add coloured labels and a label filter, so several projects share one board. **Split:** pending — schema and API first, then card, form and filter UI |

---

## Product discovery

[Proposed ADR 0001](adr/0001-protect-attention.md) aims to reduce the work of keeping a board useful. These are experiments with suggested targets, outside the release commitments.

1. **Capture.** In [BL-76](backlog/BL-76.md), time five phone entries of “Buy coffee” from Add to confirmed save. Target a median of five seconds or less with the title alone. A failed save keeps the draft. If both checks pass, skip the shortcut.
2. **Resume.** On a test board paused a month ago, find the correct next action in 30 seconds without help or sorting. Try a single cue only if people get stuck.
3. **Decide.** With a named client, replay 1,000 synthetic events for three open decisions in a read-only prototype. Expect three requests even after retries. Resolve one at the source and replay. Only two should remain. Machine access still depends on [BL-43](backlog/BL-43.md).

Use [BL-28](backlog/BL-28.md) to file one small trial at a time. Compare with the current flow, count extra upkeep and decide after two weeks whether to keep, change or remove it.

---

## Trusted-LAN release evidence

Follow [Release a new version](../KUBERNETES.md#release-a-new-version). For 1.0.7 include the UI changes and the upgrade notes for account admission, browser requests and database timeouts. Record the candidate SHA and image identifiers, fresh install, tests and rollback to the actual previous images on the same disposable database. Keep rollback isolated because older images lack the current access policy. Do not rebuild an old tag. Link independent review of the final change and the maintainer's decisions on sign-in and CORS. Green CI on main alone does not establish these facts.

For 1.0.7 the [approval on PR #84](https://github.com/Digitanalogik/flowboard/pull/84#issuecomment-8290026703) records the clean start, the tests and a rollback to 1.0.6 and back. It names no image identifiers and did not cover a live cluster, a real sign-in provider or real phones.

Use `BL-76` for field feedback. Confirm a week of daily use without a blocker before the next release. Neither staging, AWS, nor the idea list blocks this LAN release.

### Audit follow-up · 2027-01-01

[Kimi K3.1 Pro](audit/audit-kimi-2027-01-01.md) (K) and [DeepSeek V4.1 Flash](audit/audit-deepseek-2027-01-01.md) (D) reviewed `925b656`. D also checked `8336022`. Their section names below are independent of the older `AUD-*` register. Use the linked specs for proof and [delivery history](DELIVERED.md) for merged work.

| Finding | Disposition and next check |
| --- | --- |
| K A1/B, D A1–2/B1 · request origin and database waits | `BL-79` and `BL-80` merged, including discarding a timed-out connection. Check the real candidate through its proxy. A per-statement limit is not a request deadline. |
| K A2/D, D A3/B1 · authority | [Session invalidation](backlog/BL-67.md), [viewer controls](backlog/BL-91.md) and [role policy](backlog/BL-27.md) have separate checks. Decide who may administer a shared board before inviting others. |
| K A3/D, D D1–3 · phone | `BL-58` reached the 170 px target with a pinned header. Phones have the Move menu, and [other screens](backlog/BL-62.md) come next. Filtered results allow a state change. Reordering requires the full list. The maintainer chose tabs after comparing both layouts. Validate them on [real devices](backlog/BL-76.md). |
| K A4/B, D A4–5/B2 · environments | [Choose the target](backlog/BL-77.md) before building. [Private testing](backlog/BL-83.md) uses disposable data. Neither a reboot nor a different identity provider proves launch readiness. |
| K C, D C1–2 · scale and tenancy | [Measure the serving process](backlog/BL-21.md). Replace full-list counts before pagination. Keep drag rollback. Require a real machine client for `BL-43` and a second team for [isolation](backlog/BL-44.md). Labels group work without changing access. |
| K A5/E, D A6/E · process | Keep independent review and reservations. Compare active branches to the register at handoff. Record the exact tested image in the release PR. Keep `BL-52` retired. File individual [experiments](backlog/BL-28.md) only for observed friction. Mine, quick add, undo and history are suggestions, not commitments. |

## Durable tracks & parallel execution waves

To maximize parallel velocity across Flowboard's small codebase (current size and test inventory: [`FACTS.md`](FACTS.md)) without file-lock thrashing, all work maps to **4 durable file-aligned tracks** (`WS-1`–`WS-4`). Keep at most **4 concurrent active worktrees**, isolated `npm ci` `node_modules` per checkout, and mandatory independent review per [worktree workflow](WORKTREE_WORKFLOW.md).

| Track                                                 | Scope & primary owned paths                                                                                         | Architectural guardrails                                                                                                                                                    |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **WS-1 · Backend domain, persistence & auth**         | `backend/src/{database,tasks,states,assignees,health,auth,common.ts,main.ts}`, TypeORM migrations                   | Single active migration writer; targeted column-only SQL `UPDATE`s (never `repository.save(loadedEntity)` on partial updates); ascending-UUID `workflow_states` lock order. |
| **WS-2 · Verification, contracts & governance**       | `backend/test/**`, `scripts/**`, `Makefile`, `eslint.config.*`, `.prettierrc*`, `.nvmrc`, OpenAPI contract checks   | Lands Wave 0 harnesses first (`BL-35` → `BL-09` → `BL-39`) so `WS-1` and `WS-3` code against stable fixtures and contract snapshots.                                        |
| **WS-3 · Frontend UX, multi-device a11y & DnD**       | `frontend/src/**`, `frontend/e2e/**`, `frontend/playwright.config.ts`, `frontend/vite.config.ts`                    | Preserves projected-order DnD invariants ([rules that must hold](../AGENTS.md#rules-that-must-hold)); extracts `Board.tsx` seams (`BL-18`) before Wave 2 modal/filter additions.                                       |
| **WS-4 · Infrastructure, proxy, K8s & edge security** | `frontend/nginx.conf`, `*/Dockerfile`, `compose.yaml`, `kubernetes/**`, `aws/**`, `.github/workflows/ci.yml`, `KUBERNETES.md` | Enforces Compose ↔ K8s `Restricted` PSS parity, immutable tags, atomic `pg_restore -1 -e`, and TLS/rate-limit edge controls.                                                |

### Launch sequence (waves 0–2 delivered)

Wave 0 (`BL-35`, `BL-38`, `BL-09`, `BL-39`) and Wave 1 (`BL-29`, `BL-07`, `BL-31`, `BL-32`, `BL-33`, `BL-06`, `BL-36`, `BL-40`) landed between `f047d08` and `d1887d8`; their merge SHAs are in the `Delivered` table. Wave 2's delivery slices (`BL-16`, `BL-10`, `BL-41`, `BL-48`, `BL-22`, `BL-50`, `BL-49`, `BL-54`, `BL-53`, `BL-17`) landed after that window, also recorded in the `Delivered` table. The same fan-out rules now apply to the remaining open rows:

1. **Claim one slice per [workstream issue](../.github/ISSUE_TEMPLATE/workstream.md)** with exact write paths, base SHA, reviewer, and host slot; check open issues and PRs first.
2. **Respect the shared-resource locks** in the [worktree workflow](WORKTREE_WORKFLOW.md): one migration writer, one contract writer per DTO/OpenAPI change, and a separate window for `package.json`/lockfile edits.
3. **Move its row in the same PR** to `Delivered` with the merged branch head SHA (see *How to read and maintain the queue*) — never in a follow-up commit or PR.

---

## How to read and maintain the queue

- **Priority & size:** **`P0`** blocks the next trusted-LAN release (`Wave 0–1`); **`P1`** targets everyday multi-device usability and contract completeness (`Wave 1–2`); **`P2`** covers measured scale, operations, and the **mandatory Public-Internet Launch & M2M Gate** (`Wave 3–4`); **`P3`** covers evidence-gated collaboration, multi-tenant ERP architecture seams, and workflow experiments (`Wave 4`). `S` fits a fast-track focused PR, `M` is a standard single-concern PR, and `L` MUST be split into reviewable sub-PRs before coding.
- **Tables are an index; playbooks live in `docs/backlog/<BL-id>.md`:** Each open row keeps six compact columns (`ID`, `Priority / size`, `Stream`, `After`, `Evidence`, and a one-line `Outcome` cell `<= 300` characters including any `**Split:**` or `**Parent:**` structural tokens). Every open ID has a spec file at `docs/backlog/<BL-id>.md` with five required non-empty H2 sections in order (`## Goal`, `## Depends on`, `## Write paths`, `## Steps`, `## Accept`). `## Depends on` must match `After`, `## Write paths` must list only backticked repo paths (or `None` when no files are touched), and delivered rows in [DELIVERED.md](DELIVERED.md) carry no spec file (stale or orphan files in `docs/backlog/` fail `make check-roadmap`).
- **Strict DAG hygiene:** `After` lists required predecessors (`-` for none); it keeps historical predecessors even after they are `DONE`, so [DELIVERED.md](DELIVERED.md) is the archive and `After` stays the record. A higher-priority item may **never** depend on a lower-priority item (`P0` cannot wait on `P1`–`P3`, `P1` cannot wait on `P2`–`P3`, `P2` cannot wait on `P3`). **`make check-roadmap` prints the frontier** — claimable rows whose `After` is fully resolved and whose write paths (read from `## Write paths` in `docs/backlog/<BL-id>.md`) are disjoint (*Ready now*), `L` rows described as umbrellas or waiting for a split (*Umbrellas* / *Needs split*), the rest with their blockers (*Blocked*), and any write-path overlap between open rows that `After` does not serialize (which fails the check) — so claim work from that line and verify IDs, spec sections, dependency parity, cell-size limits, audit coverage, cycles, priority monotonicity, split hygiene, and cross-doc references (including `docs/backlog/*.md`) at the same time.
- **Preserved IDs & bookkeeping (updated 2026-12-31):** Keep all historical `BL-*` IDs stable (one Markdown table row per ID). **A merging PR adds its own row to [DELIVERED.md](DELIVERED.md)** — in numeric `BL-*` ID order, with the audit findings it resolves, the merged branch head SHA (the merge commit SHA is equally valid), and a one-line outcome of at most 200 characters — for `S`/`M` slices of a delivered single item (or a child slice of an `L` split), and **deletes its `docs/backlog/<BL-id>.md` spec file**. Name the branch `ws/bl<nn>-<slug>` so `make docs-check` can tell a merged slice apart from an idle row; if the branch name carries no BL id, cite that branch name in the DELIVERED.md outcome (as `BL-45` does) or `docs-check --strict` warns. Keep `AUDIT_REPORT.md` and `CHANGELOG.md` batched for wave/release checkpoints, and keep wave-level rollups (converting a whole wave, editing release verdicts, moving `L` items) with the coordinator. A finding in `AUDIT_REPORT.md` counts as resolved when its owning `BL-*` row appears in [DELIVERED.md](DELIVERED.md); the finding row itself is historical and stays unchanged.
- **`After` is a real reservation too:** if two open rows declare overlapping paths in `docs/backlog/<BL-id>.md` `## Write paths`, one of them must name the other in `After` (for example `BL-22` waits on `BL-23` because both touch `backend/src/states/states.dto.ts`). `make check-roadmap` **fails** when two open rows overlap without one naming the other in `After`, so the conflict surfaces while the spec is being written instead of after a sibling slice merges, and parallel lanes are file-disjoint by construction instead of by memory.
- **`L` rows are never claimable directly:** an `L` row carries a `**Split:**` field in its table `Outcome` cell holding either its child slice IDs (`**Split:** BL-48, BL-49`) or a triage note (`**Split:** pending — …` / `**Split:** none — …`). Child slices are ordinary `S`/`M` siblings in the same wave that carry `**Parent:** BL-xx` in their table `Outcome` cell while open and never wait on their umbrella. `make check-roadmap` prints umbrellas and un-split rows separately from the claimable list, so nothing sized `L` can be picked up by accident.

### Definition of ready & how to claim a slice

A row is claimable only when **all** of these hold; `make check-roadmap` prints exactly this split:

1. **Ready now** — its `After` list is fully `DONE`, it is sized `S` or `M` (a child slice, not an umbrella or un-split `L` row), and no other open row declares an overlapping path in `docs/backlog/<BL-id>.md` `## Write paths` without `After` serializing the pair.
2. **Exact write set** — its `docs/backlog/<BL-id>.md` spec file declares file- or directory-level tokens under `## Write paths` and states the steps and falsifiable proof under `## Steps` and `## Accept`.
3. **Shared lock** — if its spec's `## Write paths` touches a migration, DTO/OpenAPI contract, `Board.tsx`/`styles.css`, or `package.json`/lockfile, record the reservation in the workstream issue first (see [worktree workflow](WORKTREE_WORKFLOW.md)).
4. **Slot & branch** — `make ws-new SLUG=bl<nn>-<short-slug> SLOT=<1-4>` on `ws/bl<nn>-<short-slug>`, never the primary `main` checkout.
5. **Reviewer named** — an independent human or fresh AI session that did not implement the slice.

Follow the [claim and setup steps](WORKTREE_WORKFLOW.md#1-claim) and confirm that `make verify` passes before the first edit.

---

## Continuous governance (WS-2)

| ID    | Priority / size | Stream | After | Evidence | Outcome |
| ----- | --------------- | ------ | ----- | -------- | ------- |
| BL-76 | P2 S            | WS-2   | BL-56, BL-57, BL-58 | -        | Try 1.0.7 with real people on real devices, then hold a planning session for the releases after it. **Waits on maintainer:** people, devices and a date |
| BL-93 | P1 S            | WS-2   | -     | -        | Keep development away from a board in daily use. Today a migration or a development page started in a worktree can reach the maintainer's own board. |

---

## Beside the releases (WS-4)

| ID    | Priority / size | Stream | After | Evidence | Outcome |
| ----- | --------------- | ------ | ----- | -------- | ------- |
| BL-83 | P2 M            | WS-4   | -     | -        | Give the maintainer a private test server on AWS that is off unless somebody starts it, has no open port, and costs about a dollar a month. It ran on AWS on 2027-01-02. **Waits on maintainer:** `open`, `remove`, the week's bill |
| BL-92 | P2 S            | WS-4   | BL-25 | -        | Back up and restore a board that runs in Compose with one command each. Only the cluster has backups today, and a board in daily use should not depend on one disk. |

Neither holds up a release. `BL-92` can start at any time. `BL-83` ran on AWS on 2027-01-02, with `open` and `remove` untried; [Flowboard on AWS](AWS.md) has its commands, decisions and prices.

---

## Wave 0 · Verification & parallelism foundations (delivered)

All four Wave 0 items (`BL-35`, `BL-38`, `BL-09`, `BL-39`) are in [DELIVERED.md](DELIVERED.md): the repo passes full-repo lint/format, the PostgreSQL 19 integration harness and `compose-smoke` run in CI, and `openapi:check` gates the contract.

---

## Wave 1 · Trusted-LAN data integrity, concurrency & upgrade safety (delivered)

All eight Wave 1 items (`BL-29`, `BL-07`, `BL-31`, `BL-32`, `BL-33`, `BL-06`, `BL-36`, `BL-40`) are in [DELIVERED.md](DELIVERED.md). **Trusted-LAN entry gate:** closed on the evidence recorded there — re-verify with full CI, a clean Compose install, and a fresh-install check on the candidate immutable tag before cutting the next release. Network exposure stays restricted to the trusted LAN.

---

## Wave 2 · Multi-device usability, modular UI & API hardening (delivered)

All Wave 2 items (`BL-16`, `BL-10`, `BL-41`, `BL-48`, `BL-22`, `BL-50`, `BL-49`, `BL-54`, `BL-53`, `BL-17`, `BL-19`) are in [DELIVERED.md](DELIVERED.md): fluid keyboard, touch and screen-reader operation, configurable completion columns, local overdue dates, sanitized health probes and gated API docs, plus browser coverage of the daily paths no UI test exercised.

---

## Wave 3 · Measured scalability & production operations (only `BL-21` and its child slices)

| ID    | Priority / size | Stream | After                      | Evidence               | Outcome |
| ----- | --------------- | ------ | -------------------------- | ---------------------- | ------- |
| BL-21 | P2 L            | WS-3   | BL-11, BL-17, BL-22        | AUD-17, AUD-23, AUD-42 | Keep 500-task boards and 10k+ archives fast. Start when the archive passes 1,000 tasks; lighter cards get a row when a board passes 300 (measurements in the spec). **Split:** BL-72, BL-73, BL-74, BL-75 |
| BL-72 | P2 M            | WS-1   | BL-63                      | AUD-17                 | Return the active and archived task counts of one state or assignee in a single small read. **Parent:** BL-21 |
| BL-73 | P2 M            | WS-3   | BL-19, BL-63, BL-65, BL-72, BL-91 | AUD-23                 | Use those counts in both delete warnings, so opening a manager no longer downloads the whole archive twice. **Parent:** BL-21 |
| BL-74 | P2 M            | WS-1   | BL-63, BL-72               | AUD-17                 | Page and search the archive on the server with a stable order, keeping today's list response for existing clients. **Parent:** BL-21 |
| BL-75 | P2 M            | WS-3   | BL-19, BL-55, BL-63, BL-73, BL-74, BL-91 | AUD-17, AUD-42  | Search and restore across archive pages without loading the rest of the archive. **Parent:** BL-21 |

---

## Wave 4 · Public-Internet Launch Gate, M2M Integration & Multi-Tenant Platform (`Internet & ERP Horizon`)

**Mandatory security boundary:** Do **not** expose Flowboard to the public internet (or port-forward `3000`/`8080`/`30080` across WAN/cloud ingress) until **`BL-27`** (delivered as child slices `BL-48` and `BL-49`), the live ingress evidence and the maintainer’s approval are recorded on issue #24, and adversarial `401`/`403`/`429` negative-access suites pass on the deployed stack.

| ID    | Priority / size | Stream | After                      | Evidence               | Outcome |
| ----- | --------------- | ------ | -------------------------- | ---------------------- | ------- |
| BL-27 | P2 L            | WS-1   | BL-39, BL-42, BL-77        | AUD-29                 | Enforce default-deny `RequestPrincipal` AuthN/AuthZ and OIDC PKCE session login for public-internet readiness. **Split:** BL-48, BL-49 **Waits on maintainer:** staging-cluster evidence and the security sign-off on issue #24 |
| BL-43 | P2 M            | WS-1   | BL-23, BL-27, BL-39, BL-49, BL-63, BL-65, BL-67, BL-72, BL-74, BL-79, BL-80 | AUD-29, AUD-34, AUD-35 | Add hashed, scoped M2M Bearer `api_tokens` (plus optional OIDC Client Credentials) and publish OpenAPI 3.1 security, error, and concurrency contracts. |
| BL-34 | P3 S            | WS-3   | BL-17, BL-21, BL-27, BL-54, BL-56, BL-57, BL-58, BL-62, BL-73, BL-91 | AUD-22                 | Disambiguate assignees who share a display name via optional handle/email metadata or duplicate-name warnings across selectors and filters. |
| BL-44 | P3 L            | WS-1   | BL-25, BL-27, BL-43        | AUD-29, AUD-38         | Design and prove composite workspace FKs and PostgreSQL `FORCE ROW LEVEL SECURITY` tenant isolation. **Split:** pending — split into the RLS schema/policy migration and the isolation proof before coding |
| BL-28 | P3 L            | WS-3   | BL-18                      | -                      | Discovery-only menu for single-hypothesis workflow experiments, each trialed behind its own `BL-*` row. **Split:** none — discovery-only menu; every experiment is filed as its own `BL-*` row first |

The ideas that `BL-28` collects are in [its spec](backlog/BL-28.md).

---

## Delivered

History lives in [DELIVERED.md](DELIVERED.md) — one line per item, in ID order. A merging PR adds its row there and deletes its spec. Longer accounts of everything up to 1.0.6 are in `git show v1.0.6:docs/ROADMAP_BACKLOG.md`.
