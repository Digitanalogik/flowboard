# AGENTS.md — AI Agent Instructions for Flowboard

This file is the primary operational guide for AI coding agents working in the **Flowboard** repository (`/home/tatu/Code/Kanban`). Read this before making changes.

For deeper context, see:

- **System & code map:** [`docs/KNOWLEDGE_MAP.md`](docs/KNOWLEDGE_MAP.md)
- **Current state & known issues:** [`docs/AUDIT_REPORT.md`](docs/AUDIT_REPORT.md)
- **Prioritized waves, tracks & backlog index:** [`docs/ROADMAP_BACKLOG.md`](docs/ROADMAP_BACKLOG.md) (open item specs in [`docs/backlog/`](docs/backlog/))
- **Parallel Git worktree & review workflow:** [`docs/WORKTREE_WORKFLOW.md`](docs/WORKTREE_WORKFLOW.md)
- **Product & local setup guide:** [`README.md`](README.md)
- **Kubernetes deployment guide:** [`KUBERNETES.md`](KUBERNETES.md)
- **Generated facts:** [`docs/FACTS.md`](docs/FACTS.md) (routes, runtime, release tags, and per-release source size and test counts)
- **Documentation model:** [`docs/DOC_DISTILLATION.md`](docs/DOC_DISTILLATION.md) (layers, facts checker, rollout)

**Read budget.** Start with this file and `docs/FACTS.md`. Open `docs/KNOWLEDGE_MAP.md` for the code you are about to touch, open `docs/backlog/<BL-id>.md` for the slice you are implementing, and open the registers (`docs/AUDIT_REPORT.md`, `docs/ROADMAP_BACKLOG.md`) for the IDs you are working on — they are historical evidence and plan records, not a description of `main`.

---

## 1. Project Snapshot

Flowboard is a compact, production-shaped Kanban web application (current size, test inventory, route count, and release tag: [`docs/FACTS.md`](docs/FACTS.md)):

- **Backend (`backend/`):** NestJS 12.8.0, TypeORM 1.1, PostgreSQL 19, `class-validator`, Swagger/OpenAPI (`/api/docs`), Helmet. Runs on port **8080**.
- **Frontend (`frontend/`):** React 19.3, TypeScript 7.1, Vite 8.4.6, TanStack Query 5, `@dnd-kit`, React Router 7, plain CSS (`src/styles.css`). Runs on port **3000** (Vite dev server & Nginx runtime, proxying `/api` to backend `8080`).
- **Infra (`compose.yaml`, `kubernetes/`):** Docker Compose for local development/evaluation; security-hardened Kustomize manifests (`kubernetes/base`, `kubernetes/overlays/lan-nodeport`) for a local kubeadm LAN cluster (`http://10.15.10.4:30080`).

### Release state & trust posture

Phase 0 housekeeping (`BL-01`–`BL-05`, `BL-20`) landed in `4a642cb`, followed by the architectural review and empirical verification register (`AUD-01`–`AUD-48`) in [`docs/AUDIT_REPORT.md`](docs/AUDIT_REPORT.md). Wave 0 (`BL-35`, `BL-38`, `BL-09`, `BL-39`) and Wave 1 (`BL-29`, `BL-07`, `BL-31`, `BL-32`, `BL-33`, `BL-06`, `BL-36`, `BL-40`) are recorded with merge SHAs in the `Delivered` table of [`docs/ROADMAP_BACKLOG.md`](docs/ROADMAP_BACKLOG.md); the open items live in that file's Wave 2–4 tables and its continuous-governance table, and `make check-roadmap` prints which of them are claimable, which `L` rows are umbrellas or still need a split, and which are blocked. A finding in the audit register counts as resolved when its owning `BL-*` row is `DONE`.

- **Trusted-LAN gate (`Wave 0`–`Wave 1`):** delivered. `make verify` does **not** include browser E2E, real container smoke, or the PostgreSQL 19 integration harness (`npm run test:integration`, CI job `backend-integration`) — run those explicitly for the surfaces you touch, and re-run full CI plus a clean Compose install on the candidate immutable tag before cutting a release.
- **Public-Internet & M2M launch gate (`Wave 4`):** the default `AUTH_MODE=disabled_trusted_lan` still serves the board to anyone who can reach it. OIDC session sign-in (`AUTH_MODE=enforced`, `BL-49`), the default-deny `RequestPrincipal` guard (`BL-48`), and the authenticated API-docs gate (`BL-53`) are delivered, but **`BL-27` is not closed** and is not a public-internet clearance. Never expose Flowboard beyond localhost or a firewalled trusted LAN until `BL-42` (TLS/Ingress, explicit `TRUST_PROXY`, rate limiting) and `BL-27` (remaining AuthN/AuthZ hardening — live staging evidence and human security sign-off on issue #24, plus negative-access verification of the deployed stack) pass, and until `BL-43` (scoped M2M API tokens) and `BL-44` (PostgreSQL RLS multi-workspace seam) close the remaining `AUD-29` gaps.

---

## 2. Repository Structure & Ownership

All implementation work is partitioned into **4 durable file-aligned tracks** (`WS-1` Backend domain/DB/auth, `WS-2` Verification/contracts/governance, `WS-3` Frontend UX/multi-device a11y/DnD, `WS-4` Infra/proxy/K8s/edge security):

```text
.
├── AGENTS.md                    # You are here
├── README.md                    # Quick start, product rules, API & scope overview
├── KUBERNETES.md                # K8s build, secret, deploy, atomic backup/restore runbook
├── CHANGELOG.md                 # Release history (currently 1.0.5 + [Unreleased])
├── .githooks/pre-push           # Blocks pushing a branch that conflicts with origin/main
├── .github/workflows/ci.yml     # CI pipeline (backend, frontend/Playwright, Compose/K8s)
├── .agents/skills/worktree-ops/ # Antigravity skill for worktree commands & sandbox handoffs
├── Makefile                     # Root convenience commands (make verify, check-roadmap, e2e)
├── scripts/check-roadmap.mjs    # Backlog, priority, cycle, audit & cross-doc validator
├── compose.yaml                 # Local stack: postgres:19-alpine + backend + frontend
├── .env.example                 # Template env vars (never commit .env)
├── docs/
│   ├── KNOWLEDGE_MAP.md         # Architecture, DB schema, API, DnD, infra & Wave 4 seams
│   ├── AUDIT_REPORT.md          # 48 findings (AUD-01..AUD-48) & empirical reproductions
│   ├── ROADMAP_BACKLOG.md       # Wave 0..4 index, 4 tracks (WS-1..WS-4) & Delivered archive
│   ├── backlog/                 # Per-item specs & write-path reservations for open BL-* IDs
│   └── WORKTREE_WORKFLOW.md     # Git worktree playbook, two-tier lifecycle & review rules
├── backend/                     # [WS-1: src/** | WS-2: test/** & contract checks]
│   ├── src/
│   │   ├── main.ts              # Bootstrap entry point
│   │   ├── configure-app.ts     # ValidationPipe, Helmet, CORS, Swagger wiring
│   │   ├── app.module.ts        # Root Nest module
│   │   ├── common.ts            # Database error translation
│   │   ├── common/              # Request IDs, structured logs, throttler guard
│   │   ├── responses.dto.ts     # OpenAPI response DTOs
│   │   ├── health/              # GET /api/health, /live, /ready
│   │   ├── database/            # TypeORM DataSource, entities, migrations/
│   │   ├── states/              # Workflow columns CRUD + reorder + safe delete
│   │   ├── assignees/           # Assignees CRUD + safe unassign-on-delete
│   │   └── tasks/               # Tasks CRUD, move, archive, restore
│   ├── test/                    # Jest unit tests + integration/ (BL-09 PG 19 harness)
│   └── Dockerfile               # [WS-4] Multi-stage Node 26 Alpine, non-root (1000:1000)
├── frontend/                    # [WS-3: src/**, e2e/** | WS-4: nginx.conf, Dockerfile]
│   ├── src/
│   │   ├── main.tsx             # React root + QueryClient + BrowserRouter
│   │   ├── App.tsx              # Shell, header, theme, ToastProvider, manager modals
│   │   ├── api.ts               # Fetch client under /api
│   │   ├── types.ts             # Shared TS interfaces (verified against OpenAPI in BL-39)
│   │   ├── filterTasks.ts       # Client-side AND filter logic
│   │   ├── isTaskOverdue.ts     # Viewer-local calendar-date overdue check
│   │   ├── dragAndDrop.ts       # Pure drop-target resolution, projection, rollback
│   │   ├── dragSensors.ts       # Custom dnd-kit collision detection & keyboard getter
│   │   ├── hooks/               # useBoardFilters, useBoardDrag, useTaskMutations
│   │   ├── styles.css           # Light/dark tokens & multi-device responsive styles
│   │   ├── pages/               # Board.tsx, Archive.tsx (+ specs)
│   │   └── components/          # FilterBar, KanbanColumn, TaskCard, TaskForm, Managers, Modal, ConfirmDialog, Toast
│   ├── e2e/board.spec.ts        # Playwright Chromium drag-and-drop suite (HTTP stubbed)
│   ├── e2e/modal-a11y.spec.ts   # Playwright Chromium dialog focus/confirm suite (HTTP stubbed)
│   ├── nginx.conf               # SPA fallback + /api proxy + security headers
│   └── Dockerfile               # Multi-stage Node 26 build -> nginx-unprivileged:1.29
└── kubernetes/                  # [WS-4]
    ├── base/                    # Restricted PSS namespace, Deployments, StatefulSet, NetworkPolicies
    ├── overlays/lan-nodeport/   # NodePort 30080 + LAN CORS origin + pinned image tags
    └── scripts/                 # smoke-test.sh, backup-database.sh
```

---

## 3. Standard Commands & Verification

Use the root `Makefile` (`make verify`, `make check-roadmap`, `make docs-check`, `make merge-check`, `make openapi-check`, `make test-worktree`, `make build`, `make test`, `make lint`, `make format-check`, `CI=1 make e2e`) or package commands inside `backend/` and `frontend/`. Use Node.js **26** for parity with Dockerfiles and CI.

### Backend (`cd backend`)

```bash
npm ci                       # Install exact lockfile deps (isolated per worktree)
npm run build                # Compile NestJS -> dist/
npm test                     # Jest unit tests (--runInBand, mocked repositories)
npm run test:integration     # Jest suite on a disposable PG 19 database (INTEGRATION_DB_* env; docs/KNOWLEDGE_MAP.md §6)
npm run lint                 # ESLint (src + test, --max-warnings 0)
npm run format:check         # Prettier check
npm run format               # Prettier write
npm run start:dev            # Watch mode on :8080 (requires Postgres running)
npm run migration:run        # Run TypeORM migrations (requires DB_* env vars)
npm run migration:revert     # Revert last migration
```

### Frontend (`cd frontend`)

```bash
npm ci                       # Install exact lockfile deps (isolated per worktree)
npm run build                # tsc (app + node) + vite build
npm test                     # Vitest unit/component tests
CI=1 PLAYWRIGHT_PORT=3100 npm run test:e2e # tsc (e2e) + Chromium (default port: 3000)
npm run lint                 # ESLint (--max-warnings 0)
npm run format:check         # Prettier check
npm run format               # Prettier write
npm run dev                  # Vite dev server on :3000 (strictPort, proxies /api -> :8080)
```

### Infrastructure

Reserve a host slot and export unique `COMPOSE_PROJECT_NAME`, development `IMAGE_TAG`, and slot ports per [runtime isolation](docs/WORKTREE_WORKFLOW.md#3-worktree-bootstrap--host-isolation). Use only disposable stacks for write probes.

```bash
docker compose --env-file .env.example config --quiet # Sandbox-safe validation (no .env read)
docker compose up -d database                         # Start Postgres only for local dev
docker compose up --build -d --wait                   # Full stack on reserved slot ports
kubectl kustomize kubernetes/overlays/lan-nodeport    # Render K8s manifests
./kubernetes/scripts/smoke-test.sh <base_url>         # Live external API/UI smoke test
```

### Minimum Verification Before Finishing a Task

- **All tasks:** Run `make check-roadmap` and `make verify`, commit, then run `make merge-check`.
- **Backend / DB / OpenAPI changes:** `cd backend && npm run format:check && npm run lint && npm run build && npm test` **plus** the `BL-09` integration harness on a disposable PostgreSQL 19 database (`npm run test:integration`, see `docs/KNOWLEDGE_MAP.md` §6) and OpenAPI ↔ `frontend/src/types.ts` contract verification (`BL-39`).
- **Frontend / UX / a11y changes:** `cd frontend && npm run format:check && npm run lint && npm run build && npm test`. For any drag-and-drop, responsive layout, modal, touch, or keyboard change, also run `CI=1 npm run test:e2e` across applicable viewports (`320×568` / `390×844` phone, `1024×600` palmbook, `768×1024` tablet, `1280×900`+ desktop).
- **Docker / K8s / Nginx changes:** Validate YAML/Nginx syntax, verify port alignment (`3000` frontend, `8080` backend, `5432` DB, `30080` LAN NodePort), verify `localhost/digitanalogik` image prefix and Compose ↔ K8s `Restricted` PSS parity (`BL-38`), render Kustomize targets, and run `smoke-test.sh`.

---

## 4. Non-Negotiable Invariants & Design Rules

Agents MUST preserve these invariants unless the user explicitly authorizes a product contract change:

### Database, Migrations & Write Semantics

1. **Never enable `synchronize: true`.** All schema changes must be committed TypeORM migrations registered in `backend/src/database/data-source.ts` and verified to remain backward-compatible with the prior release binary during rollouts/rollbacks (`BL-07`).
2. **Never call `repository.save(loadedEntity)` for partial updates (`PATCH`, `archive`, `restore`).**
   - `Task` has `eager: true` on `state` and `assignee`; saving scalar FK edits alongside loaded relation objects silently drops FK updates (`AUD-24`).
   - Worse, under PostgreSQL `READ COMMITTED`, TypeORM's internal diff `SELECT` inside `save()` compares stale in-memory fields against concurrent commits and **overwrites unrelated columns** (`AUD-31`).
   - Always execute **transactional, targeted column-only SQL `UPDATE` statements** containing strictly `dto`-provided fields + server-computed fields (`position`, `version`, `updated_at`), then return a fresh `findOne(id)` (`BL-29`).
3. **Database-enforced ordering & deterministic locking (`BL-07`):**
   - `workflow_states.position` and active `tasks.position` (where `archived_at IS NULL`) are contiguous `0`-based integers. Keep `tasks.position integer NOT NULL` intact for rollback compatibility; enforce non-negativity (`CHECK (position >= 0)`) and uniqueness at `COMMIT` via a stored generated `active_position` column + `DEFERRABLE INITIALLY DEFERRED` `UNIQUE` constraints.
   - Enforce gap-free `0..N-1` contiguity and prevent state-deletion TOCTOU races (`AUD-33`) by locking affected `workflow_states` rows in **ascending UUID order** (`FOR NO KEY UPDATE` for task writes; `FOR UPDATE` for state catalog mutations) before reading counts/positions, and renumber via parameterized bulk SQL that leaves neighbor `updated_at` and `version` untouched.
4. **Referential integrity & enum naming:**
   - Deleting the final workflow state is forbidden (`409 Conflict`). Deleting a state with active tasks requires `moveTasksToStateId` (`409` if missing, `400` if invalid/same) and migrates all active and archived tasks atomically.
   - Deleting an assignee sets `tasks.assignee_id = NULL` atomically; `Unassigned` is always SQL `NULL`.
   - The PostgreSQL enum is named `task_priority_enum` (explicitly bind `enumName: 'task_priority_enum'` in `BL-12`). Never introduce `pgcrypto` requirements on PostgreSQL 19 (`gen_random_uuid()` is native).

### Backend API, OpenAPI & Security Boundaries

1. **Strict DTO validation & symmetric bounds:** Global `ValidationPipe` enforces `whitelist: true, forbidNonWhitelisted: true, transform: true`. Never accept untyped payloads, and enforce any cardinality limit symmetrically on both creation and reorder (`BL-22`).
2. **Explicit OpenAPI 3.1 contract (`BL-39`):** All routes live under `/api` (health at `/api/health`, `/live`, `/ready`; Swagger at `/api/docs`, gated off in production by default in `BL-13`). Use explicit request/response DTOs so internal DB columns never leak to UI or M2M clients.
3. **Graceful shutdown & public-internet gate:** Drain connections cleanly via `app.enableShutdownHooks()` (`BL-38`). Never enable public internet routing without `BL-42` (TLS/HSTS, explicit `TRUST_PROXY`, rate limiting) and `BL-27` (remaining AuthN/AuthZ hardening and deployed-stack negative-access verification) — the delivered pieces are `BL-48`'s default-deny `RequestPrincipal` guard, `BL-49`'s OIDC sessions (`AUTH_MODE=enforced`, `AUTH_COOKIE_SECURE=true`), and `BL-53`'s authenticated `/api/docs*` gate; live staging evidence and human sign-off on issue #24 are still outstanding.

### Frontend, Multi-Device Accessibility & Drag-and-Drop Architecture

1. **Do NOT re-enable sortable CSS transforms on `TaskCard` or default sorting strategies on `KanbanColumn`.**
   - `KanbanColumn` uses `projectedOrderStrategy = () => null` and `TaskCard` omits `useSortable`'s `transform`/`transition` because `Board.tsx` renders projected order directly via `projectTasks` (`.drag-placeholder` + `DragOverlay` with `dropAnimation={null}`).
2. **Keep drop projection, keyboard focus & full-height drop lanes stable:**
   - `dragSnapshot` freezes board state during drags; `settlingDrop` + `moveLocked` hold the dropped slot across `cancelQueries`, optimistic cache update, HTTP `PATCH`, and refetch; `!sameTaskOrder` cancels stale drags with a toast.
   - Preserve keyboard focus on the active handle across cross-column `<TaskCard>` remounts (`BL-31`), and ensure columns stretch to full board height (`align-items: stretch`, `BL-40`) so short columns never create dead drop zones beside tall columns.
3. **Filters disable dragging & edits send dirty patches:** URL-persisted AND filters (`q`, `state`, `assignee`, `priority`) MUST disable dragging while active. Quick-assign sends `{ assigneeId }` only, and `TaskForm` edits MUST send dirty fields (`Partial<TaskInput>`) + optional `expectedVersion` (`BL-36`) rather than stale opening snapshots.
4. **Multi-device WCAG AA accessibility & same-origin API:** Every interactive control must retain an accessible name at all breakpoints (never hide button labels via `display: none` without `aria-label`, `AUD-48`), meet `>=24×24px` target minimums with touch press-delay (`BL-40`), trap and restore dialog focus (`Modal` + `ConfirmDialog`, `BL-16`) — Escape and Tab belong to the topmost dialog, destructive actions confirm through `ConfirmDialog` rather than a native confirm prompt — and work across smartphones, `1024×600` palmbooks, tablets, and desktops. `frontend/src/api.ts` always calls relative `/api/...` paths.

### Infrastructure, Backup/Restore & Container Security

1. **Port & immutable tag contract:** Frontend `3000`, Backend `8080`, PostgreSQL `5432`, LAN NodePort `30080`. Never mutate an existing release tag (`1.0.5`); bump tags atomically across packages, Compose, Kustomize, and `CHANGELOG.md`.
2. **Restricted PSS & Compose parity:** Keep all workloads compliant with `pod-security.kubernetes.io/enforce: restricted` (non-root, `allowPrivilegeEscalation: false`, `capabilities.drop: ["ALL"]`, `readOnlyRootFilesystem: true`, `RuntimeDefault` seccomp, `automountServiceAccountToken: false`) and mirror read-only/dropped-capability constraints in `compose.yaml` (`BL-38`).
3. **Single-replica migration rule & atomic restore:** Keep `flowboard-backend` at `replicas: 1` with `strategy: Recreate` while migrations run in its init container. Database restores MUST run with `pg_restore --single-transaction --exit-on-error` (`-1 -e`, `BL-25`). Never commit `.env`, `kubernetes/secret.yaml`, or `.dump` files.

---

## 5. Code Style & Working Conventions

- **Formatting:** Prettier (`singleQuote: true`, `semi: true`, `trailingComma: "es5"`, `printWidth: 80`, `arrowParens: "avoid"`, `endOfLine: "lf"`) across source, tests, E2E specs, configs, and scripts (`BL-35`).
- **TypeScript:** `strict: true` everywhere; Node 26 target. Avoid non-null assertions (`!`) and `any`.
- **UI styling & notifications:** Semantic CSS custom properties in `frontend/src/styles.css` (`:root` / `:root[data-theme='dark']`), respecting `@media (prefers-reduced-motion: reduce)`. Use `ToastProvider` (`role="alert"` on errors, `BL-40`) rather than layout-shifting banners above `.board`.
- **Language:** Keep all code, comments, UI strings, and technical docs in English; commit messages may be concise English or Finnish matching maintainer style.

---

## 6. Agent Workflow Guidelines

1. **Before coding:** Inspect [`docs/AUDIT_REPORT.md`](docs/AUDIT_REPORT.md), [`docs/ROADMAP_BACKLOG.md`](docs/ROADMAP_BACKLOG.md), `docs/backlog/<BL-id>.md`, and [`docs/WORKTREE_WORKFLOW.md`](docs/WORKTREE_WORKFLOW.md). Check open issues and PRs. Confirm the assigned track (`WS-1`–`WS-4`), owner, independent reviewer, base SHA, exact write set, lifecycle tier, and host port slot in the [workstream issue](.github/ISSUE_TEMPLATE/workstream.md).
2. **Use isolated Git worktrees & isolated `node_modules`:** Never develop concurrently in the primary `main` checkout. Create `../Kanban-worktrees/<slug>` on branch `ws/<slug>`, run `make install` (`npm ci`, never symlinking `node_modules` across worktrees) and `make verify`, and follow the **Two-Tier Lifecycle** (Fast-Track combined Stage 1–3 note for eligible single-track `S` fixes; Full 8-Stage Lifecycle for `M`/`L`, migrations, OpenAPI contracts, DnD, Auth, and K8s).
3. **Mandatory independent review on 100% of PRs:** Every slice—including trivial Fast-Track fixes—MUST be reviewed in a detached checkout by a human or fresh AI session other than the implementer. Attach the [PR review handoff](.github/pull_request_template.md) and renew review after any change or rebase.
4. **Status bookkeeping (updated 2026-12-31):** Stay strictly inside your reserved write paths (`## Write paths` in `docs/backlog/<BL-id>.md`); only one worktree may author a TypeORM migration at a time. Feature PRs update code, tests, and directly affected technical docs (`KNOWLEDGE_MAP.md`, `KUBERNETES.md`, `README.md`) in the **present tense**, without hand-typed counts (link [`docs/FACTS.md`](docs/FACTS.md) instead). A merging `S`/`M` slice moves **its own** row into the `Delivered` table of `docs/ROADMAP_BACKLOG.md` (in numeric `BL-*` ID order) with the merged branch head SHA (or the merge commit SHA) and a one-line outcome and **deletes its `docs/backlog/<BL-id>.md` spec file** — in the same PR, never in a follow-up, so no post-merge bookkeeping round is needed; `AUDIT_REPORT.md` and `CHANGELOG.md` stay batched for wave/release checkpoints, as do wave-level rollups and `L` items. Run `make docs-check` after any documentation edit.
5. **Test honestly:** Use `CI=1` plus the assigned `PLAYWRIGHT_PORT` (for example, `3100`) for Playwright, unique `COMPOSE_PROJECT_NAME` + `IMAGE_TAG` per worktree, and clearly distinguish mocked unit tests, stubbed-HTTP browser tests, real PostgreSQL 19 integration tests, and live container/K8s smoke checks.
6. **`GO!` shortcut (commit & push):** Whenever the user says `GO!`, verify affected technical documentation reflects the current branch state, run `make check-roadmap` (and `make verify` when dependencies are available), stage only intended tracked/new files (never secrets or `.dump`/`.env` files), commit with a concise message, pass `make merge-check` (guideline 8), and push the current branch to `origin`. `GO!` never authorizes merging to `main` without independent review.
7. **Antigravity (`agy`) terminal sandbox fallback:** Antigravity's OS sandbox blocks writes outside the active workspace plus `~/.ssh`, `.env`, external network (`git fetch`/`push`, `npm ci`), and `docker` sockets. Prefer running `agy` inside an already-bootstrapped worktree (`cd ../Kanban-worktrees/<slug> && agy`) or delegating via `Workspace: "share"` / `"branch"`. If **any** `git`, `worktree`, `.env`, `npm`, or `docker` command is blocked, **stop immediately** (never attempt workarounds), output the exact pre-filled host shell commands, and reference [`.agents/skills/worktree-ops/SKILL.md`](.agents/skills/worktree-ops/SKILL.md).
8. **Merge gate:** Before every push and before opening a PR, commit your work and run `make merge-check`. It fetches `origin/main`, trial-merges your branch without touching any files, and lists conflicts. Never open a PR while it fails.
   - **On conflict:** bring in `origin/main` (rebase if the branch has never been pushed, otherwise merge), resolve, and rerun `make verify` and `make merge-check`. For `docs/FACTS.md`, take `origin/main`'s version and run `node scripts/check-doc-facts.mjs --write`; never merge it by hand.
   - **After another PR merges:** open branches can start to conflict. `git fetch origin && make ws-list` shows the state of every worktree, uncommitted work included.
   - **Enforcement:** `make install` enables `.githooks/pre-push`, which runs the same check. Never bypass it with `git push --no-verify`. If the fetch is blocked or fails, stop and hand over to the user.
