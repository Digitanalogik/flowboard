# Flowboard delivery plan

**Register state · 2027-01-01 · rolled up through `86b81c2` (`main` and tag `v1.0.6`).** The original plan was written at baseline `75ca639`.

**Release verdict · Wave 0 and Wave 1 are delivered.** Partial updates persist relations and preserve overlapping edits, ordering is constrained and row-locked in PostgreSQL, keyboard drag pickup and drop geometry are stable, and CI boots the real read-only container stack (`Delivered` table below). Wave 2's delivery slices are complete, and `1.0.6` is released for trusted LANs. The remaining UI test gaps (`BL-19`) and the `BL-21` child slices continue beside the value releases below. Keep deployments on a trusted LAN until Wave 4's **Public-Internet Launch Gate** (`BL-27`, whose child slices are delivered, on top of the delivered `BL-42` staging ingress) passes full negative-access verification and the live ingress evidence linked from `BL-42` is recorded.

---

## Strategic horizons & release gates

| Wave & horizon                                                                                   | User, operator, and integration capability                                                                                                                                                                                                                                                     | Hard exit gate before advancing                                                                                                                                                                          |
| ------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Wave 0 · Verification & parallelism foundations**                                              | Contributors and 4 parallel AI/human worktrees run isolated browser, PostgreSQL 19, OpenAPI contract, and real-stack Compose checks without port `3000` or `.env` collisions.                                                                                                                  | `BL-35`, `BL-38`, and `BL-09` merged to `main` (`BL-39` immediately follows `BL-09`); full repo passes lint/format, PG 19 integration harness, and Compose `smoke-test.sh` in CI.                        |
| **Wave 1 · Trusted-LAN data integrity (`delivered`)**                                                  | Concurrent task edits, reassignments, moves, archives, and state deletions persist accurately in PostgreSQL with rollback-safe ordering constraints; keyboard DnD and column drop geometry are rock-solid; the fresh-install clean slate lands with all legacy upgrade support removed.        | Every `P0` closed with empirical SQL/browser/container evidence. Clean install verified on a new immutable image tag.                                                                                    |
| **Wave 2 · Multi-device UX & contract completeness (delivered except `BL-19`)**                                    | Fluid keyboard, touch, and screen-reader operation across smartphones (`320×568` / `390×844`), palmbooks (`1024×600`), tablets, ultrabooks, and desktops; configurable completion columns; local overdue dates; sanitized health probes and production Swagger gating.                         | Full task/state/assignee lifecycle verified by keyboard, touch, and narrow/short viewports; OpenAPI 3.1 parity and `BL-37` HTTP resource matrix passing in CI.                                           |
| **Wave 3 · Measured scale & production operations (`BL-21` children open)**                                    | Fast active boards (500+ tasks, 12+ columns) and paginated 10k+ archives; viewport-scroll evaluation; correlation-ID logs; non-superuser PostgreSQL role and automated off-node backups.                                                                                                       | Latency/heap benchmarks recorded (`BL-22`), symmetric cardinality limits enforced on creation and reorder, and timed K8s backup/restore drill verified (`BL-25`).                                        |
| **Wave 4 · Public-Internet Launch Gate, M2M & multi-tenant platform (`Internet & ERP Horizon`)** | Live public-internet deployment behind TLS 1.3, rate limiting, OIDC/session AuthN, and default-deny RBAC; headless server-to-server (M2M) integration via scoped API tokens & OpenAPI 3.1; clean PostgreSQL RLS multi-workspace seam toward multi-project task management & observability ERP. | **Mandatory before any internet exposure:** `BL-42` and `BL-27` verified with automated `401`/`403`/`429` adversarial suites. Multi-workspace routing gated on `BL-44` cross-tenant RLS isolation proof. |

---

## Value releases after 1.0.6

Waves 0–2 built the foundation. The next four releases are ordered by what the person using the board gains, and the remaining wave items below are scheduled around them. Each release closes one theme and ends in one decision by the maintainer.

| Release | Theme                   | What changes for the person using it                                                                 | Gate before the next release                                         |
| ------- | ----------------------- | ---------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| 1.0.7   | Daily use runs smoothly | Four columns fit a half-width window, the form is readable, phone filters stay out of the way         | One week of daily use without a blocking problem                     |
| 1.1.0   | Phone held upright      | Every state in one vertical scroll, moves without dragging, one-step archiving, a reading view       | Ship, revise or retire the stacked layout (`BL-61`)                  |
| 1.2.0   | Google sign-in          | Only listed accounts get in, and sign-in works on a phone at home                                     | Live evidence and the maintainer's approval on issue #24 (`BL-27`)   |
| 1.3.0   | Ready to announce       | A licence, a clear README, ready-made images, a demo in the browser, and labels for several projects  | A stranger starts Flowboard from the README alone                    |

### 1.0.7 · Daily use runs smoothly

| ID    | Priority / size | Stream | After | Evidence | Outcome |
| ----- | --------------- | ------ | ----- | -------- | ------- |
| BL-55 | P1 S            | WS-3   | -     | -        | Split `styles.css` and `board.spec.ts` by component with no behavior change, so the UX slices below can run in parallel. |
| BL-56 | P1 S            | WS-3   | BL-55 | -        | Fit the four default columns from 1,100 px by lowering the column minimum to 250 px, and shorten card due dates. |
| BL-57 | P1 S            | WS-3   | BL-55 | -        | Make the task form readable: 16 px fields on phones and 14 px on desktops, aligned required marks, and a quieter permanent delete. |
| BL-58 | P1 S            | WS-3   | BL-55 | -        | Put the phone filters behind one button with an active count, so tasks start near the top of the screen. |
| BL-59 | P2 S            | WS-3   | -     | -        | Add an app icon and a home-screen manifest, including the Dockerfile copy they need in the image. |
| BL-60 | P2 S            | WS-2   | -     | -        | Correct stale living-doc statements, clear 17 dev-only `glob` advisories, and let browser tests start beside a running dev server. |

`BL-19` (Wave 2 table) runs beside these slices as the test lane. It covers archive search, restore and column order before `BL-63`, `BL-73` and `BL-75` change them.

### 1.1.0 · Phone held upright

| ID    | Priority / size | Stream | After                      | Evidence | Outcome |
| ----- | --------------- | ------ | -------------------------- | -------- | ------- |
| BL-61 | P1 M            | WS-3   | BL-55, BL-56, BL-58        | -        | Stack workflow states in one vertical scroll on portrait phones, with collapsible states; a seven-day trial decides ship, revise or retire. |
| BL-62 | P1 M            | WS-3   | BL-55, BL-56, BL-61        | -        | Add a shared Move menu so any card changes state or position in two taps without dragging, also while filters are active. |
| BL-63 | P1 M            | WS-1   | BL-61, BL-62               | -        | Archive every task of a completion column in one confirmed action through a transactional endpoint. |
| BL-64 | P1 M            | WS-3   | BL-55, BL-62               | -        | Open cards in a read view with the full description and working links; editing becomes a separate step. |

### 1.2.0 · Google sign-in

| ID    | Priority / size | Stream | After | Evidence | Outcome |
| ----- | --------------- | ------ | ----- | -------- | ------- |
| BL-65 | P1 S            | WS-1   | -     | AUD-29   | Refuse sign-ins that map to no role by default, instead of giving every accepted account read access to the whole board. |
| BL-66 | P1 M            | WS-4   | BL-65 | AUD-29   | Run the ingress overlay on the home network under a real name with HTTPS, and record the live evidence issue #24 waits for. |
| BL-67 | P2 M            | WS-1   | BL-65 | -        | Store sessions in PostgreSQL as digests, so a backend restart or deployment no longer signs everyone out. |

The frontend lane is free during this release. `BL-72` and `BL-73` (Wave 3 table) fit there once the archive passes 1,000 tasks; with 100 archived tasks the delete warning they speed up is ready in 42 ms.

### 1.3.0 · Ready to announce

| ID    | Priority / size | Stream | After               | Evidence | Outcome |
| ----- | --------------- | ------ | ------------------- | -------- | ------- |
| BL-68 | P2 S            | WS-2   | BL-60, BL-64        | -        | Add the licence the maintainer chooses, a security policy, and a README that opens with pictures and the shortest working start. |
| BL-69 | P2 M            | WS-4   | BL-65, BL-68        | -        | Publish versioned, immutable container images from release tags, so nobody has to build Flowboard to run it. |
| BL-70 | P2 M            | WS-3   | BL-55, BL-64, BL-68 | -        | Publish a static demo that keeps tasks in the visitor's browser and needs no server, sign-in or database. |
| BL-71 | P2 L            | WS-1   | BL-64               | -        | Add coloured labels and a label filter, so several projects share one board. **Split:** pending — schema and API first, then card, form and filter UI |

---

## Durable tracks & parallel execution waves

To maximize parallel velocity across Flowboard's small codebase (current size and test inventory: [`FACTS.md`](FACTS.md)) without file-lock thrashing, all work maps to **4 durable file-aligned tracks** (`WS-1`–`WS-4`). Keep at most **4 concurrent active worktrees**, isolated `npm ci` `node_modules` per checkout, and mandatory independent review per [worktree workflow](WORKTREE_WORKFLOW.md).

| Track                                                 | Scope & primary owned paths                                                                                         | Architectural guardrails                                                                                                                                                    |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **WS-1 · Backend domain, persistence & auth**         | `backend/src/{database,tasks,states,assignees,health,auth,common.ts,main.ts}`, TypeORM migrations                   | Single active migration writer; targeted column-only SQL `UPDATE`s (never `repository.save(loadedEntity)` on partial updates); ascending-UUID `workflow_states` lock order. |
| **WS-2 · Verification, contracts & governance**       | `backend/test/**`, `scripts/**`, `Makefile`, `eslint.config.*`, `.prettierrc*`, `.nvmrc`, OpenAPI contract checks   | Lands Wave 0 harnesses first (`BL-35` → `BL-09` → `BL-39`) so `WS-1` and `WS-3` code against stable fixtures and contract snapshots.                                        |
| **WS-3 · Frontend UX, multi-device a11y & DnD**       | `frontend/src/**`, `frontend/e2e/**`, `frontend/playwright.config.ts`, `frontend/vite.config.ts`                    | Preserves projected-order DnD invariants (`AGENTS.md §4`); extracts `Board.tsx` seams (`BL-18`) before Wave 2 modal/filter additions.                                       |
| **WS-4 · Infrastructure, proxy, K8s & edge security** | `frontend/nginx.conf`, `*/Dockerfile`, `compose.yaml`, `kubernetes/**`, `.github/workflows/ci.yml`, `KUBERNETES.md` | Enforces Compose ↔ K8s `Restricted` PSS parity, immutable tags, atomic `pg_restore -1 -e`, and TLS/rate-limit edge controls.                                                |

### Launch sequence (waves 0–2 delivered)

Wave 0 (`BL-35`, `BL-38`, `BL-09`, `BL-39`) and Wave 1 (`BL-29`, `BL-07`, `BL-31`, `BL-32`, `BL-33`, `BL-06`, `BL-36`, `BL-40`) landed between `f047d08` and `d1887d8`; their merge SHAs are in the `Delivered` table. Wave 2's delivery slices (`BL-16`, `BL-10`, `BL-41`, `BL-48`, `BL-22`, `BL-50`, `BL-49`, `BL-54`, `BL-53`, `BL-17`) landed after that window, also recorded in the `Delivered` table, leaving only the `BL-19` coverage tail open there. The same fan-out rules now apply to the remaining open rows:

1. **Claim one slice per [workstream issue](../.github/ISSUE_TEMPLATE/workstream.md)** with exact write paths, base SHA, reviewer, and host slot; check open issues and PRs first.
2. **Respect the shared-resource locks** in the [worktree workflow](WORKTREE_WORKFLOW.md): one migration writer, one contract writer per DTO/OpenAPI change, and a separate window for `package.json`/lockfile edits.
3. **Move its row in the same PR** to `Delivered` with the merged branch head SHA (see *How to read and maintain the queue*) — never in a follow-up commit or PR.

---

## How to read and maintain the queue

- **Priority & size:** **`P0`** blocks the next trusted-LAN release (`Wave 0–1`); **`P1`** targets everyday multi-device usability and contract completeness (`Wave 1–2`); **`P2`** covers measured scale, operations, and the **mandatory Public-Internet Launch & M2M Gate** (`Wave 3–4`); **`P3`** covers evidence-gated collaboration, multi-tenant ERP architecture seams, and workflow experiments (`Wave 4`). `S` fits a fast-track focused PR, `M` is a standard single-concern PR, and `L` MUST be split into reviewable sub-PRs before coding.
- **Tables are an index; playbooks live in `docs/backlog/<BL-id>.md`:** Each open row keeps six compact columns (`ID`, `Priority / size`, `Stream`, `After`, `Evidence`, and a one-line `Outcome` cell `<= 300` characters including any `**Split:**` or `**Parent:**` structural tokens). Every open ID has a spec file at `docs/backlog/<BL-id>.md` with five required non-empty H2 sections in order (`## Goal`, `## Depends on`, `## Write paths`, `## Steps`, `## Accept`). `## Depends on` must match `After`, `## Write paths` must list only backticked repo paths (or `None` when no files are touched), and `Delivered` rows carry no spec file (stale or orphan files in `docs/backlog/` fail `make check-roadmap`).
- **Strict DAG hygiene:** `After` lists required predecessors (`-` for none); it keeps historical predecessors even after they are `DONE`, so `Delivered` is the archive and `After` stays the record. A higher-priority item may **never** depend on a lower-priority item (`P0` cannot wait on `P1`–`P3`, `P1` cannot wait on `P2`–`P3`, `P2` cannot wait on `P3`). **`make check-roadmap` prints the frontier** — claimable rows whose `After` is fully resolved and whose write paths (read from `## Write paths` in `docs/backlog/<BL-id>.md`) are disjoint (*Ready now*), `L` rows described as umbrellas or waiting for a split (*Umbrellas* / *Needs split*), the rest with their blockers (*Blocked*), and any write-path overlap between open rows that `After` does not serialize (which fails the check) — so claim work from that line and verify IDs, spec sections, dependency parity, cell-size limits, audit coverage, cycles, priority monotonicity, split hygiene, and cross-doc references (including `docs/backlog/*.md`) at the same time.
- **Preserved IDs & bookkeeping (updated 2026-12-31):** Keep all historical `BL-*` IDs stable (one Markdown table row per ID). **A merging PR moves its own row to `Delivered`** — inserted in numeric `BL-*` ID order so concurrent deliveries do not collide at the end of the table, with `DONE`, `Core`, `-`, the evidence IDs, the merged branch head SHA (the merge commit SHA is equally valid), and a one-line outcome — for `S`/`M` slices of a delivered single item (or a child slice of an `L` split), and **deletes its `docs/backlog/<BL-id>.md` spec file**. Name the branch `ws/bl<nn>-<slug>` so `make docs-check` can tell a merged slice apart from an idle row; if the branch name carries no BL id, cite that branch name in the `Delivered` outcome (as `BL-45` does) or `docs-check --strict` warns. Keep `AUDIT_REPORT.md` and `CHANGELOG.md` batched for wave/release checkpoints, and keep wave-level rollups (converting a whole wave, editing release verdicts, moving `L` items) with the coordinator. A finding in `AUDIT_REPORT.md` counts as resolved when its owning `BL-*` row appears in `Delivered`; the finding row itself is historical and stays unchanged.
- **`After` is a real reservation too:** if two open rows declare overlapping paths in `docs/backlog/<BL-id>.md` `## Write paths`, one of them must name the other in `After` (for example `BL-22` waits on `BL-23` because both touch `backend/src/states/states.dto.ts`). `make check-roadmap` **fails** when two open rows overlap without one naming the other in `After`, so the conflict surfaces while the spec is being written instead of after a sibling slice merges, and parallel lanes are file-disjoint by construction instead of by memory.
- **`L` rows are never claimable directly:** an `L` row carries a `**Split:**` field in its table `Outcome` cell holding either its child slice IDs (`**Split:** BL-48, BL-49`) or a triage note (`**Split:** pending — …` / `**Split:** none — …`). Child slices are ordinary `S`/`M` siblings in the same wave that carry `**Parent:** BL-xx` in their table `Outcome` cell while open and never wait on their umbrella. `make check-roadmap` prints umbrellas and un-split rows separately from the claimable list, so nothing sized `L` can be picked up by accident.

### Definition of ready & how to claim a slice

A row is claimable only when **all** of these hold; `make check-roadmap` prints exactly this split:

1. **Ready now** — its `After` list is fully `DONE`, it is sized `S` or `M` (a child slice, not an umbrella or un-split `L` row), and no other open row declares an overlapping path in `docs/backlog/<BL-id>.md` `## Write paths` without `After` serializing the pair.
2. **Exact write set** — its `docs/backlog/<BL-id>.md` spec file declares file- or directory-level tokens under `## Write paths` and states the steps and falsifiable proof under `## Steps` and `## Accept`.
3. **Shared lock** — if its spec's `## Write paths` touches a migration, DTO/OpenAPI contract, `Board.tsx`/`styles.css`, or `package.json`/lockfile, record the reservation in the workstream issue first (see [worktree workflow](WORKTREE_WORKFLOW.md)).
4. **Slot & branch** — `make ws-new SLUG=bl<nn>-<short-slug> SLOT=<1-4>` on `ws/bl<nn>-<short-slug>`, never the primary `main` checkout.
5. **Reviewer named** — an independent human or fresh AI session that did not implement the slice.

```bash
make check-roadmap                 # frontier: ready / umbrellas / needs split / blocked / overlaps
make ws-new SLUG=bl16-modal-focus SLOT=2 WS_FLAGS=--no-verify
cd ../Kanban-worktrees/bl16-modal-focus && eval "$(./scripts/worktree.sh env)"
make verify                        # baseline must be green before the first edit
```

---

## Continuous governance (WS-2)

| ID    | Priority / size | Stream | After | Evidence | Outcome |
| ----- | --------------- | ------ | ----- | -------- | ------- |
| BL-52 | P3 L            | WS-2   | BL-46 | -        | Local EC2-style dashboard to see worktrees and start, open, and retire agent sessions. **Split:** pending — design note and maintainer decision come first |

---

## Wave 0 · Verification & parallelism foundations (delivered)

All four Wave 0 items (`BL-35`, `BL-38`, `BL-09`, `BL-39`) are in the `Delivered` table: the repo passes full-repo lint/format, the PostgreSQL 19 integration harness and `compose-smoke` run in CI, and `openapi:check` gates the contract.

---

## Wave 1 · Trusted-LAN data integrity, concurrency & upgrade safety (delivered)

All eight Wave 1 items (`BL-29`, `BL-07`, `BL-31`, `BL-32`, `BL-33`, `BL-06`, `BL-36`, `BL-40`) are in the `Delivered` table. **Trusted-LAN entry gate:** closed on the evidence recorded in that table — re-verify with full CI, a clean Compose install, and a fresh-install check on the candidate immutable tag before cutting the next release. Network exposure stays restricted to the trusted LAN.

---

## Wave 2 · Multi-device usability, modular UI & API hardening (delivered except `BL-19`)

| ID    | Priority / size | Stream | After               | Evidence       | Outcome |
| ----- | --------------- | ------ | ------------------- | -------------- | ------- |
| BL-19 | P2 M            | WS-2   | BL-10, BL-16, BL-17 | AUD-08         | Test the daily paths no UI test exercises yet: creating a task in the browser, archive search and restore to the board, and moving columns left or right. |

---

## Wave 3 · Measured scalability & production operations (only `BL-21` and its child slices)

| ID    | Priority / size | Stream | After                      | Evidence               | Outcome |
| ----- | --------------- | ------ | -------------------------- | ---------------------- | ------- |
| BL-21 | P2 L            | WS-3   | BL-11, BL-17, BL-22        | AUD-17, AUD-23, AUD-42 | Keep 500-task boards and 10k+ archives fast. Start when the archive passes 1,000 tasks; lighter cards get a row when a board passes 300 (measurements in the spec). **Split:** BL-72, BL-73, BL-74, BL-75 |
| BL-72 | P2 M            | WS-1   | BL-63                      | AUD-17                 | Return the active and archived task counts of one state or assignee in a single small read. **Parent:** BL-21 |
| BL-73 | P2 M            | WS-3   | BL-19, BL-63, BL-65, BL-72 | AUD-23                 | Use those counts in both delete warnings, so opening a manager no longer downloads the whole archive twice. **Parent:** BL-21 |
| BL-74 | P2 M            | WS-1   | BL-43, BL-63, BL-72        | AUD-17                 | Page and search the archive on the server with a stable order, keeping today's list response for existing clients. **Parent:** BL-21 |
| BL-75 | P2 M            | WS-3   | BL-19, BL-55, BL-63, BL-73, BL-74 | AUD-17, AUD-42  | Search and restore across archive pages without loading the rest of the archive. **Parent:** BL-21 |

---

## Wave 4 · Public-Internet Launch Gate, M2M Integration & Multi-Tenant Platform (`Internet & ERP Horizon`)

**Mandatory security boundary:** Do **not** expose Flowboard to the public internet (or port-forward `3000`/`8080`/`30080` across WAN/cloud ingress) until **`BL-27`** (delivered as child slices `BL-48` and `BL-49`), the live ingress evidence linked from the delivered **`BL-42`** staging overlay is recorded, and adversarial `401`/`403`/`429` negative-access suites pass on the deployed stack.

| ID    | Priority / size | Stream | After                      | Evidence               | Outcome |
| ----- | --------------- | ------ | -------------------------- | ---------------------- | ------- |
| BL-27 | P2 L            | WS-1   | BL-39, BL-42               | AUD-29                 | Enforce default-deny `RequestPrincipal` AuthN/AuthZ and OIDC PKCE session login for public-internet readiness. **Split:** BL-48, BL-49 |
| BL-43 | P2 M            | WS-1   | BL-23, BL-27, BL-39, BL-49, BL-63, BL-65, BL-67, BL-72 | AUD-29, AUD-34, AUD-35 | Add hashed, scoped M2M Bearer `api_tokens` (plus optional OIDC Client Credentials) and publish OpenAPI 3.1 security, error, and concurrency contracts. |
| BL-34 | P3 S            | WS-3   | BL-17, BL-21, BL-27, BL-54, BL-56, BL-57, BL-62, BL-73 | AUD-22                 | Disambiguate assignees who share a display name via optional handle/email metadata or duplicate-name warnings across selectors and filters. |
| BL-44 | P3 L            | WS-1   | BL-25, BL-27, BL-43        | AUD-29, AUD-38         | Design and prove composite workspace FKs and PostgreSQL `FORCE ROW LEVEL SECURITY` tenant isolation. **Split:** pending — split into the RLS schema/policy migration and the isolation proof before coding |
| BL-28 | P3 L            | WS-3   | BL-18                      | -                      | Discovery-only menu for single-hypothesis workflow experiments, each trialed behind its own `BL-*` row. **Split:** none — discovery-only menu; every experiment is filed as its own `BL-*` row first |

### `BL-28` single-hypothesis experiment menu

| Observed user friction              | Smallest reversible experiment                                                    | Proof to collect before shipping permanently                                              |
| ----------------------------------- | --------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| One state visible at a time on a phone | States stacked in one vertical scroll on portrait phones (filed as `BL-61`)     | Seven-day trial: every move made on the phone succeeds without opening the edit form.     |
| Too many tasks started concurrently | Advisory column WIP badge (`wipLimit?: number` on `WorkflowState`)                | Measure task cycle time and override frequency before considering hard WIP blocks.        |
| Frequent mouse reach to search bar  | `/` keyboard shortcut focusing search (ignored inside inputs/modals/active drags) | Verify zero key conflicts across `TaskForm`, `Managers`, and `@dnd-kit` `KeyboardSensor`. |
| Hard to group cross-column work     | Single lightweight tag/label filter (filed as `BL-71`)                            | Confirm combined URL filters still pause drag unambiguously (`AGENTS.md §4`).             |
| Repeated release/QA steps missed    | Flat boolean checklist inside task detail                                         | Verify archive/restore fidelity and card height stability before considering subtasks.    |
| Richer task context requested       | Sanitized plain-text formatting / strict Markdown preview                         | Red-team XSS + strict CSP (`script-src 'self'`) before persisting any markup.             |
| Auditability of who changed what    | Read-only task activity log powered by `BL-24` + `BL-27` `RequestPrincipal`       | Confirm retention bounds, redaction rules, and storage growth first.                      |
| Separate teams or projects needed   | Execute **`BL-44`** (multi-workspace RLS isolation) first                         | Zero cross-workspace read/write leaks proven in PostgreSQL RLS negative tests.            |

---

## Delivered

| ID    | Priority / size | Stream | After | Evidence       | Outcome                                                                                                                           |
| ----- | --------------- | ------ | ----- | -------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| BL-01 | DONE            | Core   | -     | AUD-01, AUD-20 | `4a642cb` removed four orphaned frontend modules and restored the production TypeScript/Vite build.                               |
| BL-02 | DONE            | Core   | -     | AUD-02         | `4a642cb` fixed backend ESLint flat config coverage across `src` and `test`.                                                      |
| BL-03 | DONE            | Core   | -     | AUD-03         | `4a642cb` cleared frontend `src` ESLint warnings (`e2e` and config coverage tracked in `BL-35`).                                  |
| BL-04 | DONE            | Core   | -     | AUD-16         | `4a642cb` aligned Flowboard package/image defaults and removed stray files (existing installation upgrades tracked in `BL-33`).   |
| BL-05 | DONE            | Core   | -     | AUD-04         | `4a642cb` added GitHub Actions CI checks on `main` pushes and PRs targeting `main` (real-stack Compose smoke tracked in `BL-38`). |
| BL-06 | DONE | Core | - | AUD-05, AUD-36 | `0e332ad` merged: nginx `location ^~ /api/` routes Swagger assets, drops duplicate security headers, and Express JSON limit 256kb matches Nginx. |
| BL-07 | DONE | Core | - | AUD-06, AUD-32, AUD-33 | `ab0faaa` merged: Stored `active_position`/`version` + `CHECK`/`DEFERRABLE` constraints, ascending-UUID `workflow_states` locking, bulk SQL renumbering, expanded `DatabaseExceptionFilter`. |
| BL-08 | DONE | Core | - | AUD-07 | `91d30e1` merged: `TaskForm` archive and delete actions route through one guarded wrapper that clears stale errors, surfaces a single inline `role="alert"` error, and emits zero unhandled promise rejections. |
| BL-09 | DONE | Core | - | AUD-08 | `ccaefd0` merged: PostgreSQL 19 Nest HTTP integration harness on disposable `flowboard_it_*` databases plus CI `backend-integration` job. |
| BL-10 | DONE | Core | - | AUD-09 | `b5240cc` merged: `isCompletionState` accepted on state create/update (defaults to `false`, preserved when omitted, `400` on non-boolean) and toggled per column in `StateManager` without breaking the seven-column row grid. |
| BL-11 | DONE | Core | - | AUD-10, AUD-19, AUD-35 | `10bcbe8` merged: literal `ILIKE` search with an explicit `ESCAPE`, strict `archived` `'true'`/`'false'` (`400` otherwise), `200` on archive/restore, and the OpenAPI `archived` enum default pinned by `openapi:check`. |
| BL-12 | DONE | Core | - | AUD-14 | `ae4effd` merged: `Task.priority` binds `enumName: 'task_priority_enum'` with an enum-specific schema-diff parity test, and `DB_SSL=true` verifies certificates by default (optional `DB_SSL_CA`, explicit `DB_SSL_REJECT_UNAUTHORIZED=false` opt-out); the residual schema diff was closed by `BL-47`. |
| BL-13 | DONE | Core | - | AUD-13 | `6e8ce22` merged: Sanitized `503` health/readiness responses and Swagger gated off in production unless `ENABLE_SWAGGER=true`. |
| BL-14 | DONE | Core | - | AUD-11 | `541782c` merged: Responsive filter bar with zero document-level horizontal overflow on phone, palmbook, tablet, and desktop viewports. |
| BL-15 | DONE | Core | - | AUD-12 | `c4cafec` merged: Overdue badges computed on viewer-local calendar dates via pure `isTaskOverdue`. |
| BL-16 | DONE | Core | - | AUD-15 | `d20611a` merged: Modal keyboard focus trap and restoration, palmbook-sized dialogs, and an accessible `ConfirmDialog` (`role="alertdialog"`) replacing every blocking `window.confirm` call. |
| BL-17 | DONE | Core | - | AUD-15, AUD-23 | `06ad88a` (branch `ws/bl17-lazy-load`): `App.tsx` enables `['tasks', false]` only on `/board` or while a manager modal is open and adds `['tasks', true]` for deletion counts; each deletion warning refreshes both lists, opens in a checking state that never treats stale, failed or offline-paused counts as zero, holds a confirm clicked mid-check, clears an unavailable destination instead of substituting one, and keeps focus on a viewport-visible destination dialog with row fallback; dirty row drafts survive refetches and trimmed names reconcile. |
| BL-18 | DONE | Core | - | AUD-20 | `d1887d8` merged: `Board.tsx` decomposed into `useBoardFilters`, `useTaskMutations`, `useBoardDrag`, and `FilterBar`. |
| BL-20 | DONE            | Core   | -     | AUD-21         | `4a642cb` added the root `Makefile` (`--env-file .env.example` decoupling tracked in `BL-35`).                                    |
| BL-22 | DONE | Core | - | AUD-17, AUD-37 | `5f58d2c` merged (branch `ws/bl22-cardinality-bounds`): `MAX_WORKFLOW_STATES` 50 and `MAX_ACTIVE_TASKS_PER_COLUMN` 1000 enforced with `409` on state creation, task creation, state change, move, restore and state-deletion migration, mirrored by `@ArrayMaxSize` `400` on reorder; the CI scale benchmark measures 1k/5k/10k boards. |
| BL-23 | DONE | Core | - | AUD-18 | `84c00dc` merged: `DELETE /api/states/:id` also accepts `moveTasksToStateId` as a query parameter for clients and proxies that strip `DELETE` bodies; conflicting query and body destinations or a malformed UUID return `400`.                |
| BL-24 | DONE | Core | - | AUD-18 | `aee54bb` merged request IDs and structured HTTP logs with sanitized error codes and no request bodies. |
| BL-25 | DONE | Core | - | AUD-18, AUD-28, AUD-38, AUD-39 | `271b296` merged: Least-privilege `flowboard_app` role, atomic backups, cluster backup CronJob, atomic restore script, and disposable disaster-recovery drill. |
| BL-26 | DONE | Core | - | AUD-30 | `bf48c37` merged (branch `ws/bl50-parallel-concurrency`): two-client measurement adopted drag/draft-paused adaptive polling as the convergence mechanism; the optional SSE invalidation child slice was retired unimplemented by maintainer decision (no streaming in `1.0.6`), closing this umbrella on branch `release/v1.0.6`. |
| BL-29 | DONE | Core | - | AUD-24, AUD-31 | `3749eeb` merged: Targeted column-only SQL `UPDATE`s replace `repository.save(loadedEntity)` across task, state, and assignee partial updates. |
| BL-30 | DONE | Core | - | AUD-25, AUD-35 | `8563506` merged: PATCH rejects explicit `null` on required columns (`title`, `description`, `priority`, `stateId`, `name`, `color`, `avatarColor`) with unchanged rows, validates strict calendar `dueDate` and numeric `targetIndex`, blocks archived-task `PATCH`, aligns UUID v1–v8 + nil/max + blank-filter rejection across DTOs/params/filters, and omits bodyless `Content-Type`/`{}` DELETE bodies in `api.ts`. |
| BL-31 | DONE | Core | - | AUD-26, AUD-40 | `d06ace8` merged: `BoardKeyboardSensor` registers readiness synchronously and preserves handle focus across cross-column `TaskCard` remounts. |
| BL-32 | DONE | Core | - | AUD-27 | `2397508` merged: Dependency refresh with scoped overrides; zero runtime advisories in both packages. |
| BL-33 | DONE | Core | - | AUD-28, AUD-38 | `7db1c66` merged: Fresh-install clean slate: one squashed baseline migration with ordering constraints inline; legacy upgrade path removed. |
| BL-35 | DONE | Core | - | AUD-16, AUD-21, AUD-29, AUD-45, AUD-46, AUD-47 | `f047d08` merged: Full-repo Prettier/ESLint coverage, `PLAYWRIGHT_PORT` isolation, sandbox-safe Compose validation, roadmap validator v2. |
| BL-36 | DONE | Core | - | AUD-30, AUD-31 | `e5bef65` merged: Dirty-field `TaskForm` patches with `expectedVersion` and non-destructive `409` conflict UX. |
| BL-37 | DONE | Core | - | AUD-08 | `e038202` merged: 20-route HTTP resource integration matrix against real PostgreSQL 19. |
| BL-38 | DONE | Core | - | AUD-39, AUD-44 | `b363b39` merged: CI least-privilege permissions, `compose-smoke` job on read-only capability-dropped containers, `smoke-test.sh`, in-flight `SIGTERM` drain proof. |
| BL-39 | DONE | Core | - | AUD-34 | `e10ff71` merged: OpenAPI 3.1 response DTOs plus `openapi:check` parity gate against `frontend/src/types.ts`. |
| BL-40 | DONE | Core | - | AUD-41, AUD-43, AUD-48 | `651f993` merged: Full-height drop lanes, accessible labels at all breakpoints, 24px targets, luminance-aware avatar contrast, `role="alert"` toasts, per-task pending locks. |
| BL-41 | DONE | Core | - | AUD-41 | `a4d30c3` (branch `ws/bl41-column-scroll`) adopted the `100dvh` viewport-locked column shell from 768px: sticky headers, per-column `.task-list` scrollbars, every palmbook drop lane inside the viewport, keyboard/touch/20-frame drag gates green; phones keep the BL-40 page-scroll posture. |
| BL-42 | DONE | Core | - | AUD-29, AUD-37, AUD-39 | `567037f` merged the staging ingress overlay, explicit proxy trust and per-IP read/write limits. **Public access remains blocked** pending [live staging evidence and human security approval](https://github.com/Digitanalogik/flowboard/issues/24), BL-27 and adversarial 401/403/429 verification. |
| BL-45 | DONE | Core | - | - | `21cc7f8` merged (branch `ws/document-distillation`): generated `docs/FACTS.md`, `scripts/check-doc-facts.mjs` and `make docs-check` wired into `make verify` and CI, present-tense living docs, and self-service `S`/`M` `Delivered` rollups. Follow-up `4fb8e70` (branch `ws/roadmap-sync-refinement`) split the `L` rows and made `make check-roadmap` fail on overlapping ready rows. |
| BL-46 | DONE | Core | - | - | `9d55581` merged: Backlog playbooks moved to `docs/backlog/<BL-id>.md` with validator-enforced write-path reservations and a hardened `check-roadmap`. Bookkeeping rollup branch: `ws/bookkeeping-rollup`. |
| BL-47 | DONE | Core | - | AUD-14 | `be7331b` merged: entity metadata matches the migrated schema and `1710000001000-ActivePositionMetadata` registers the `tasks.active_position` expression, so the integration suite requires an empty schema diff after migration and after a full revert and reapply. |
| BL-48 | DONE | Core | - | AUD-29 | `62452e4` merged (branch `ws/bl48-default-deny-guard`): default-deny `RequestPrincipal` `APP_GUARD` with `AUTH_MODE=disabled_trusted_lan` escape hatch, `@Public()` probes, and the Auth Architecture RFC (Parent BL-27). |
| BL-49 | DONE | Core | - | AUD-29 | `fcbc49f` (branch `ws/bl49-authentication-session`): OIDC Authorization Code + PKCE sessions with built-in JWKS/ID-token verification, `HttpOnly` Secure CSRF-bound cookies, `viewer`/`member`/`admin` RBAC that honours only `email_verified` addresses, a dedicated `/api/auth/*` rate-limit tier, logout revocation, and sign-in/sign-out UI that keeps trusted-LAN chrome unchanged (Parent BL-27). |
| BL-50 | DONE | Core | - | AUD-30 | `bf48c37` merged (branch `ws/bl50-parallel-concurrency`): two-client measurement adopted 10 s drag/draft-paused adaptive polling (mean 4.4 s idle, 12 ms on tab return, 18 GET/min, 0 GETs while dragging, drafting or hidden); the evidence is a no-go for SSE streaming. |
| BL-53 | DONE | Core | - | AUD-29 | `6878001` (branch `ws/bl53-kubernetes-oidc`): Kubernetes OIDC wiring — public-ingress-only `oidc-egress` component (`backend-to-oidc` TCP/443 to public addresses), optional external `flowboard-oidc` `OIDC_CLIENT_SECRET` `secretKeyRef`, public-ingress `AUTH_MODE=enforced`/`PUBLIC_INTERNET_MODE=true`/`AUTH_COOKIE_SECURE=true` posture, and `/api/docs*` gated behind the session inside the shared per-IP read budget (`401` anonymous, `429` when spent, health probes stay `200`); `BL-27` remains open pending live staging evidence and human security sign-off. |
| BL-54 | DONE | Core | - | - | `ee62b67` (branch `ws/bl54-board-readability`) aligns card and drag preview titles, puts priority on the right, enlarges board text and shares space across 285–400 px columns. |
