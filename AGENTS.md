# AGENTS.md — AI Agent Instructions for Flowboard

This file is the primary operational guide for AI coding agents working in the **Flowboard** repository (`/home/tatu/Code/Kanban`). Read this before making changes.

For deeper context, see:
- **System & code map:** [`docs/KNOWLEDGE_MAP.md`](docs/KNOWLEDGE_MAP.md)
- **Current state & known issues:** [`docs/AUDIT_REPORT.md`](docs/AUDIT_REPORT.md)
- **Prioritized backlog & roadmap:** [`docs/ROADMAP_BACKLOG.md`](docs/ROADMAP_BACKLOG.md)
- **Product & local setup guide:** [`README.md`](README.md)
- **Kubernetes deployment guide:** [`KUBERNETES.md`](KUBERNETES.md)

---

## 1. Project Snapshot

Flowboard is a single-workspace Kanban web application:
- **Backend (`backend/`):** NestJS 11, TypeORM 0.3, PostgreSQL 17, `class-validator`, Swagger (`/api/docs`), Helmet. Runs on port **8080**.
- **Frontend (`frontend/`):** React 19, TypeScript 5.9, Vite 7, TanStack Query 5, `@dnd-kit`, React Router 7, plain CSS (`src/styles.css`). Runs on port **3000** (Vite dev server & Nginx runtime, proxying `/api` to backend `8080`).
- **Infra (`compose.yaml`, `kubernetes/`):** Docker Compose for local development/evaluation; security-hardened Kustomize manifests (`kubernetes/base`, `kubernetes/overlays/lan-nodeport`) for a local kubeadm LAN cluster (`http://10.15.10.4:30080`).

### Current Baseline Status

Phase 0 housekeeping is complete (`BL-01`–`BL-05`, `BL-20` done):
- **Branding & image prefix:** Coherently named **Flowboard** (`flowboard-backend`, `flowboard-frontend`, default DB `flowboard`, volume `flowboard-data`) under image prefix `localhost/digitanalogik`.
- **Green baseline:** Backend and frontend `build`, `test`, `lint` (`--max-warnings 0`), `format:check`, and `docker compose config` all pass.
- **CI:** [`.github/workflows/ci.yml`](.github/workflows/ci.yml) gates all pushes and PRs on `main`. Run `make verify` locally before opening or finishing any PR.

---

## 2. Repository Structure & Ownership

```text
.
├── AGENTS.md                    # You are here
├── README.md                    # Quick start, product rules, API overview
├── KUBERNETES.md                # K8s build, secret, deploy, backup/restore runbook
├── CHANGELOG.md                 # Release history (currently 1.0.3)
├── .github/workflows/ci.yml     # CI pipeline (backend, frontend, Playwright, Compose/K8s)
├── Makefile                     # Root convenience commands (make verify, build, lint, test)
├── compose.yaml                 # Local stack: postgres:17-alpine + backend + frontend
├── .env.example                 # Template env vars (never commit .env)
├── docs/
│   ├── KNOWLEDGE_MAP.md         # Architecture, DB schema, API, DnD, infra reference
│   ├── AUDIT_REPORT.md          # Full codebase audit (commit 77d9006)
│   └── ROADMAP_BACKLOG.md       # Prioritized backlog & phased roadmap
├── backend/
│   ├── src/
│   │   ├── main.ts              # Bootstrap, ValidationPipe, Helmet, CORS, Swagger
│   │   ├── app.module.ts        # Root Nest module
│   │   ├── common.ts            # Postgres 23505 -> ConflictException helper
│   │   ├── health/              # GET /api/health, /live, /ready
│   │   ├── database/            # TypeORM DataSource, entities, migrations/
│   │   ├── states/              # Workflow columns CRUD + reorder + safe delete
│   │   ├── assignees/           # Assignees CRUD + safe unassign-on-delete
│   │   └── tasks/               # Tasks CRUD, move, archive, restore
│   ├── test/                    # Jest unit tests (mocked repositories)
│   └── Dockerfile               # Multi-stage Node 24 Alpine, non-root (1000:1000)
├── frontend/
│   ├── src/
│   │   ├── main.tsx             # React root + QueryClient + BrowserRouter
│   │   ├── App.tsx              # Shell, header, theme, ToastProvider, manager modals
│   │   ├── api.ts               # Fetch client under /api
│   │   ├── types.ts             # Shared TS interfaces (Priority, Task, etc.)
│   │   ├── filterTasks.ts       # Client-side AND filter logic
│   │   ├── dragAndDrop.ts       # Pure drop-target resolution, projection, rollback
│   │   ├── dragSensors.ts       # Custom dnd-kit collision detection & keyboard getter
│   │   ├── styles.css           # All light/dark theme tokens & component styles
│   │   ├── pages/               # Board.tsx, Archive.tsx, Board.drag.spec.tsx
│   │   └── components/          # KanbanColumn, TaskCard, TaskForm, Managers, Modal, Toast
│   ├── e2e/board.spec.ts        # Playwright Chromium drag-and-drop suite (HTTP stubbed)
│   ├── nginx.conf               # SPA fallback + /api proxy + security headers
│   └── Dockerfile               # Multi-stage Node 24 build -> nginx-unprivileged:1.29
└── kubernetes/
    ├── base/                    # Restricted PSS namespace, Deployments, StatefulSet, NetworkPolicies
    ├── overlays/lan-nodeport/   # NodePort 30080 + LAN CORS origin + pinned image tags
    └── scripts/                 # smoke-test.sh, backup-database.sh
```

---

## 3. Standard Commands & Verification

There is a root `Makefile` for common checks (`make verify`, `make build`, `make test`, `make lint`, `make format-check`, `make e2e`), or run package commands inside `backend/` or `frontend/`.

### Backend (`cd backend`)
```bash
npm ci                       # Install exact lockfile deps
npm run build                # Compile NestJS -> dist/
npm test                     # Jest unit tests (--runInBand)
npm run lint                 # ESLint (src + test, --max-warnings 0)
npm run format:check         # Prettier check
npm run format               # Prettier write
npm run start:dev            # Watch mode on :8080 (requires Postgres running)
npm run migration:run        # Run TypeORM migrations (requires DB_* env vars)
npm run migration:revert     # Revert last migration
```

### Frontend (`cd frontend`)
```bash
npm ci                       # Install exact lockfile deps
npm run build                # tsc (app + node) + vite build
npm test                     # Vitest unit/component tests
npm run test:e2e             # tsc (e2e) + Playwright Chromium tests (starts Vite on :3000)
npm run lint                 # ESLint (src, --max-warnings 0)
npm run format:check         # Prettier check
npm run format               # Prettier write
npm run dev                  # Vite dev server on :3000 (strictPort, proxies /api -> :8080)
```

### Infrastructure
```bash
docker compose config                              # Validate Compose config
docker compose up -d database                      # Start Postgres only for local dev
docker compose up --build -d                       # Full stack on :3000 / :8080
kubectl kustomize kubernetes/overlays/lan-nodeport # Render K8s manifests (if kubectl available)
./kubernetes/scripts/smoke-test.sh <base_url>      # Live external API/UI smoke test
```

### Minimum Verification Before Finishing a Task
- **All tasks:** Run `make verify` (or package-specific checks below).
- **Backend changes:** `cd backend && npm run format:check && npm run lint && npm run build && npm test` (plus real PostgreSQL verification for any migration/query change).
- **Frontend changes:** `cd frontend && npm run format:check && npm run lint && npm run build && npm test`. For any drag-and-drop, layout, or keyboard interaction change, also run `npm run test:e2e`.
- **Docker / K8s / Nginx changes:** Validate YAML/config syntax, verify port alignment (`3000` frontend, `8080` backend, `5432` DB, `30080` LAN NodePort), verify `localhost/digitanalogik` image prefix, and check NetworkPolicies + Restricted Pod Security compliance.

---

## 4. Non-Negotiable Invariants & Design Rules

Agents MUST preserve these invariants unless the user explicitly asks to change the product contract:

### Database & Migrations
1. **Never enable `synchronize: true`.** All schema changes must be committed TypeORM migrations registered in `backend/src/database/data-source.ts`.
2. **Idempotent seed & safe ordering:** `workflow_states.position` and active `tasks.position` (where `archived_at IS NULL`) are contiguous 0-based integers.
3. **Referential integrity:**
   - Deleting a workflow state is forbidden if it is the last remaining state (`409 Conflict`).
   - Deleting a state with active tasks requires `moveTasksToStateId` (`409 Conflict` if missing, `400 Bad Request` if invalid/same). All active and archived tasks in the deleted state migrate atomically in one transaction.
   - Deleting an assignee sets `tasks.assignee_id = NULL` atomically; tasks are never deleted.
   - `Unassigned` is always SQL `NULL`, never a synthetic assignee row.
4. **Watch out for TypeORM gotchas:**
   - `Task` has `eager: true` on `state` and `assignee`. Always re-fetch via `findOne(id)` after mutating `stateId`/`assigneeId` + `save()`, otherwise the returned object holds stale relation objects.
   - The PostgreSQL enum in `InitialSchema` is named `task_priority_enum` (not TypeORM's default `tasks_priority_enum`). Be careful if using `migration:generate`.

### Backend API & Validation
1. **Strict DTO validation:** Global `ValidationPipe` has `whitelist: true, forbidNonWhitelisted: true, transform: true`. Never accept untyped request bodies.
2. **All routes live under `/api`.** Health endpoints are `/api/health`, `/api/health/live`, `/api/health/ready`. Swagger is at `/api/docs`.
3. **Multi-step writes must run inside `this.dataSource.transaction(...)`.**

### Frontend & Drag-and-Drop Architecture
1. **Do NOT re-enable sortable CSS transforms on `TaskCard` or default sorting strategies on `KanbanColumn`.**
   - `KanbanColumn` intentionally uses `projectedOrderStrategy = () => null` and `TaskCard` intentionally omits `useSortable`'s `transform`/`transition`.
   - Why: `Board.tsx` renders the projected order directly in React (`projectTasks`), showing one translucent `.drag-placeholder` in the list while `DragOverlay` (`dropAnimation={null}`) follows the pointer. Applying `useSortable` transforms would double-displace cards and cause post-drop flicker.
2. **Keep the drop projection stable across async handoff:**
   - `dragSnapshot` freezes the board during a drag so background refetches cannot yank the preview.
   - `settlingDrop` + `moveLocked` keep the dropped card visually in its target slot across `cancelQueries`, optimistic cache update, API save, and refetch, while serializing moves.
   - If canonical order changed during the drag (`!sameTaskOrder`), cancel the move and notify the user.
3. **Filters disable dragging:** Board filters use AND semantics persisted in URL params (`q`, `state`, `assignee`, `priority`). Dragging MUST stay disabled while any filter is active.
4. **Assignment updates must send `{ assigneeId }` only** (not full task payloads), to avoid clobbering concurrent edits.
5. **Same-origin API calls:** `frontend/src/api.ts` always calls relative `/api/...` paths. Never hardcode `localhost:8080` in browser code.

### Infrastructure & Security
1. **Port contract:** Frontend listens on `3000`, Backend listens on `8080`, PostgreSQL listens on `5432`, LAN NodePort is `30080`. Keep `compose.yaml`, `vite.config.ts`, `nginx.conf`, Dockerfiles, K8s Services/Deployments/NetworkPolicies, and docs in sync.
2. **Immutable image tags:** Never mutate an existing release tag (`1.0.3`); bump tags consistently across `package.json`, `compose.yaml`, `kubernetes/base/*`, `kubernetes/overlays/lan-nodeport/kustomization.yaml`, and `CHANGELOG.md`.
3. **Kubernetes security baseline:** All workloads must remain compliant with `pod-security.kubernetes.io/enforce: restricted` (non-root, `allowPrivilegeEscalation: false`, `capabilities.drop: ["ALL"]`, `readOnlyRootFilesystem: true`, `RuntimeDefault` seccomp, `automountServiceAccountToken: false`).
4. **Backend replica constraint:** Keep `flowboard-backend` at `replicas: 1` with `strategy: Recreate` while migrations run in its Pod init container. Never scale horizontally without moving migrations to a separate release Job.
5. **Never commit `.env`, `kubernetes/secret.yaml`, or `.dump` files.**

---

## 5. Code Style & Working Conventions

- **Formatting:** Prettier is enforced with `singleQuote: true`, `semi: true`, `trailingComma: "es5"`, `printWidth: 80`, `arrowParens: "avoid"`, `endOfLine: "lf"`.
- **TypeScript:** `strict: true` everywhere. Avoid non-null assertions (`!`) and `any`.
- **UI styling:** Plain semantic CSS in `frontend/src/styles.css` using CSS custom properties for light/dark themes (`:root` / `:root[data-theme='dark']`). Respect `@media (prefers-reduced-motion: reduce)`.
- **Notifications:** Use `ToastProvider` / `notify(message, isError)` rather than adding banner elements above the board (which shifts layout and breaks drag geometry tests).
- **Commits:** Existing commit messages in git history are short and descriptive (written in Finnish by the maintainer, with English in code, comments, UI, and docs). Keep code, comments, UI strings, and technical docs in English unless requested otherwise.

---

## 6. Agent Workflow Guidelines

1. **Before coding:** Check `docs/AUDIT_REPORT.md` and `docs/ROADMAP_BACKLOG.md` to see if related issues or planned refactors affect the area you are touching.
2. **Keep changes scoped:** Do not silently rewrite unrelated modules. If you notice a bug outside your task, report it or log it in `docs/ROADMAP_BACKLOG.md`.
3. **Keep docs synchronized:** Whenever you change API endpoints, DB migrations, ports, env vars, scripts, or fix an item in `docs/AUDIT_REPORT.md` / `docs/ROADMAP_BACKLOG.md`, update the corresponding doc in the same PR/commit.
4. **Test honestly:** Clearly distinguish between unit tests (mocked repos / mocked HTTP) and real PostgreSQL / Docker / Kubernetes integration verification when reporting results.
5. **`GO!` shortcut (commit & push):** Whenever the user says `GO!`, first verify that project documentation (`AGENTS.md`, `README.md`, `KUBERNETES.md`, `CHANGELOG.md`, and `docs/*`) accurately reflects the current state, then stage the recently changed files (never staging secrets or ignored files), commit with a brief and informative message, and push to remote `origin`.
