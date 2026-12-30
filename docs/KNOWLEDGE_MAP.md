# Flowboard Knowledge Map

> Living technical reference for the Flowboard Kanban codebase.
> Last mapped: **2026-12-30** at commit `4a642cb` (packages at `1.0.3`). See [observed failures](AUDIT_REPORT.md) for exceptions to the intended API behavior.

---

## 1. System Topology & Runtime Contract

Flowboard is a three-tier, single-workspace Kanban application with no authentication layer (designed for local use or trusted LAN deployment).

```text
Browser
  │  HTTP :3000 (local/Compose) or :30080 (K8s LAN NodePort)
  ▼
Frontend (Nginx unprivileged :3000 in prod | Vite dev server :3000 in dev)
  ├── Static SPA assets (React 19 + React Router)
  └── Reverse proxy: /api/* ──► Backend (NestJS :8080)
                                    │  TypeORM (pg driver)
                                    ▼
                                PostgreSQL 19 (:5432)
                                (named volume / 10Gi RWO PVC)
```

### Port & Origin Matrix

| Environment | Browser URL | Frontend Port | Backend Port | DB Port | CORS Origin(s) |
| --- | --- | --- | --- | --- | --- |
| Local dev (Vite + Nest) | `http://localhost:3000` | `3000` (Vite) | `8080` (Nest) | `5432` | `http://localhost:3000` |
| Docker Compose | `http://localhost:3000` | `3000:3000` | `127.0.0.1:8080:8080` | `127.0.0.1:5432:5432` | `http://localhost:3000` |
| K8s Base | `http://flowboard.invalid` | `3000` (ClusterIP) | `8080` (ClusterIP) | `5432` (ClusterIP) | `http://flowboard.invalid` |
| K8s LAN Overlay | `http://10.15.10.4:30080` | `30080 -> 3000` (NodePort) | `8080` (ClusterIP) | `5432` (ClusterIP) | `http://10.15.10.4:30080` |

### Environment Variables

| Variable | Consumer | Default | Purpose |
| --- | --- | --- | --- |
| `NODE_ENV` | Backend | — (`production` in containers) | Runtime mode |
| `PORT` | Backend | `8080` | NestJS listen port (`0.0.0.0`) |
| `DB_HOST` | Backend | `localhost` (`database` in Compose/K8s) | PostgreSQL host |
| `DB_PORT` | Backend | `5432` | PostgreSQL port |
| `DB_NAME` | Backend / Postgres | `flowboard` | Database name |
| `DB_USER` | Backend / Postgres | `flowboard` (`flowboard_app` in K8s) | Database user |
| `DB_PASSWORD` | Backend / Postgres | `flowboard` (code) / `flowboard_local_password` (Compose) / K8s Secret | Database password |
| `DB_SSL` | Backend | `false` | When `'true'`, enables SSL with `rejectUnauthorized: false` |
| `DB_LOGGING` | Backend | `false` | When `'true'`, enables TypeORM SQL query logging |
| `CORS_ORIGINS` | Backend | `http://localhost:3000` | Comma-separated exact allowed browser origins |
| `IMAGE_PREFIX` | Compose | `localhost/digitanalogik` | Container image prefix |
| `IMAGE_TAG` | Compose | `1.0.3` | Container image tag |
| `DB_EXPOSE_PORT` / `BACKEND_PORT` / `FRONTEND_PORT` | Compose | `5432` / `8080` / `3000` | Host port mappings |

---

## 2. Database Schema & Persistence Map

Schema is managed exclusively via committed TypeORM migrations (`synchronize: false`, `migrationsRun: false`).

- **Data source:** [`backend/src/database/data-source.ts`](../backend/src/database/data-source.ts)
- **Entities:** [`backend/src/database/entities.ts`](../backend/src/database/entities.ts)
- **Migrations:** [`backend/src/database/migrations/1710000000000-InitialSchema.ts`](../backend/src/database/migrations/1710000000000-InitialSchema.ts)

### Entity-Relationship Overview

```text
workflow_states (1) ◄── [RESTRICT] ── (N) tasks (N) ── [SET NULL] ──► (0..1) assignees
```

### Tables, Columns & Indexes

1. **`workflow_states`**
   - `id`: `uuid` PK (`gen_random_uuid()`, requires `pgcrypto` extension)
   - `name`: `varchar(100) NOT NULL` — unique case-insensitively via `uq_workflow_states_lower_name` on `lower("name")`
   - `color`: `varchar(20) NOT NULL DEFAULT '#64748b'`
   - `position`: `integer NOT NULL` — indexed (`idx_workflow_states_position`), 0-based contiguous
   - `is_completion_state`: `boolean NOT NULL DEFAULT false` — controls overdue indicator suppression
   - `created_at`, `updated_at`: `timestamptz NOT NULL DEFAULT now()`
   - **Seeded rows (idempotent `ON CONFLICT DO NOTHING`):**
     - `ToDo` (`#64748b`, pos `0`, completion `false`)
     - `In Progress` (`#3b82f6`, pos `1`, completion `false`)
     - `Testing` (`#a855f7`, pos `2`, completion `false`)
     - `Done` (`#22c55e`, pos `3`, completion `true`)

2. **`assignees`**
   - `id`: `uuid` PK (`gen_random_uuid()`)
   - `name`: `varchar(120) NOT NULL` (no uniqueness constraint)
   - `avatar_color`: `varchar(20) NOT NULL DEFAULT '#6366f1'`
   - `created_at`, `updated_at`: `timestamptz NOT NULL DEFAULT now()`

3. **`tasks`**
   - `id`: `uuid` PK (`gen_random_uuid()`)
   - `title`: `varchar(200) NOT NULL`
   - `description`: `text NOT NULL DEFAULT ''`
   - `state_id`: `uuid NOT NULL` FK → `workflow_states(id) ON DELETE RESTRICT` (`eager: true` in TypeORM)
   - `assignee_id`: `uuid NULL` FK → `assignees(id) ON DELETE SET NULL` (`eager: true` in TypeORM)
   - `priority`: `task_priority_enum NOT NULL DEFAULT 'MEDIUM'` (`LOW | MEDIUM | HIGH | CRITICAL`)
   - `due_date`: `date NULL` (ISO `YYYY-MM-DD` string)
   - `position`: `integer NOT NULL` (0-based contiguous among active tasks per `state_id`)
   - `archived_at`: `timestamptz NULL` (`NULL` = active board task; non-null = archived)
   - `created_at`, `updated_at`: `timestamptz NOT NULL DEFAULT now()`
   - **Indexes:** `idx_tasks_state (state_id)`, `idx_tasks_assignee (assignee_id)`, `idx_tasks_archived (archived_at)`, `idx_tasks_state_archive_position (state_id, archived_at, position)`

### Migration Execution Paths
- **Local dev:** `cd backend && npm run migration:run` (uses `typeorm-ts-node-commonjs` against `src/database/data-source.ts`).
- **Docker Compose:** `backend/Dockerfile` `CMD` runs `node node_modules/typeorm/cli.js migration:run -d dist/database/data-source.js && node dist/main.js`.
- **Kubernetes:** `flowboard-backend` init container `database-migration` waits up to 120s for Postgres TCP connectivity, runs `migration:run`, and then the main container starts `node dist/main.js` directly.

---

## 3. Backend Architecture & REST API Map

- **Entrypoint:** [`backend/src/main.ts`](../backend/src/main.ts)
  - `trust proxy = 1`
  - Global route prefix: `api`
  - Security: `helmet()` (default configuration)
  - Validation: global `ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true })`
  - CORS: `origin: allowedOrigins`, `methods: ['GET', 'POST', 'PATCH', 'DELETE']`, `credentials: false`
  - OpenAPI / Swagger UI: `/api/docs` (always mounted)

### Module & File Map

| Module | Files | Responsibility |
| --- | --- | --- |
| Root | `app.module.ts`, `main.ts`, `common.ts` | Wiring, bootstrap, PG `23505` unique conflict translation |
| Database | `database/database.module.ts`, `data-source.ts`, `entities.ts`, `migrations/` | TypeORM root connection & schema |
| Health | `health/health.controller.ts` | Liveness, readiness, and general health checks |
| States | `states/states.{module,controller,service,dto}.ts` | Workflow columns CRUD, reorder, transactional delete + task migration |
| Assignees | `assignees/assignees.{module,controller,service,dto}.ts` | People CRUD, transactional delete + task unassignment |
| Tasks | `tasks/tasks.{module,controller,service,dto}.ts` | Task CRUD, query filters, transactional move/renumber, archive/restore |

### REST API Contract

| Method & Path | Input / Query | Response | Business Rules & Errors |
| --- | --- | --- | --- |
| `GET /api/health` | — | `200 { status, database, timestamp }` | Executes `SELECT 1` |
| `GET /api/health/live` | — | `200 { status, uptimeSeconds }` | Process liveness (no DB call) |
| `GET /api/health/ready` | — | `200 { status, database }` | Executes `SELECT 1` (K8s readiness probe) |
| `GET /api/states` | — | `200 WorkflowState[]` | Ordered by `position ASC` |
| `POST /api/states` | `{ name (1..100, trimmed), color (hex) }` | `201 WorkflowState` | Appends at `count()`, `isCompletionState: false`; `409` on duplicate name (case-insensitive) |
| `PATCH /api/states/reorder` | `{ stateIds: uuid[] }` | `200 WorkflowState[]` | Transactional; must contain every existing state ID exactly once (`400` otherwise) |
| `PATCH /api/states/:id` | `{ name?, color? }` | `200 WorkflowState` | `404` missing, `409` duplicate name. Note: `isCompletionState` is not editable |
| `DELETE /api/states/:id` | Body: `{ moveTasksToStateId?: uuid }` | `204 No Content` | Transactional; `404` missing, `409` if last state or has active tasks without destination, `400` if destination invalid/same. Migrates active & archived tasks; renumbers remaining states |
| `GET /api/assignees` | — | `200 Assignee[]` | Ordered by `name ASC` |
| `POST /api/assignees` | `{ name (1..120, trimmed), avatarColor? (hex) }` | `201 Assignee` | Default avatar color `#6366f1` |
| `PATCH /api/assignees/:id` | `{ name?, avatarColor? }` | `200 Assignee` | `404` missing |
| `DELETE /api/assignees/:id` | — | `204 No Content` | Transactional; `404` missing; sets `tasks.assignee_id = NULL` before deleting |
| `GET /api/tasks` | Query: `stateId?`, `assigneeId?` (UUID or `'unassigned'`), `priority?`, `search?` (max 200), `archived?` (`true`/`false`) | `200 Task[]` | Active sorted by `state.position ASC, task.position ASC, created_at ASC`. Archived sorted by `archived_at DESC, task.position ASC, created_at ASC`. No pagination |
| `GET /api/tasks/:id` | UUID param | `200 Task` | `404` missing |
| `POST /api/tasks` | `{ title (1..200), description? (<=20000), stateId, assigneeId?, priority, dueDate? }` | `201 Task` | Transactional; validates state & assignee (`400`); appends to end of column |
| `PATCH /api/tasks/:id` | Partial `CreateTaskDto` | `200 Task` | Intended to append on state change and renumber source. Eager relations can prevent FK changes persisting (AUD-24) |
| `PATCH /api/tasks/:id/move` | `{ stateId: uuid, targetIndex: int >= 0 }` | `200 Task` | Transactional; rejects archived tasks (`400`), unknown state (`400`), out-of-bounds `targetIndex` (`400`); renumbers destination & source |
| `POST /api/tasks/:id/archive` | UUID param | `201 Task` | Transactional; idempotent if already archived; sets `archivedAt = now()` and renumbers source column |
| `POST /api/tasks/:id/restore` | UUID param | `201 Task` | Transactional; idempotent if active; appends to task's `stateId` (or first state fallback) and clears `archivedAt` |
| `DELETE /api/tasks/:id` | UUID param | `204 No Content` | Transactional permanent delete; renumbers column if task was active |

---

## 4. Frontend Architecture Map

### Runtime Providers & Routing
- [`frontend/src/main.tsx`](../frontend/src/main.tsx): Mounts `StrictMode` → `QueryClientProvider` (`staleTime: 15_000`, `retry: 1`) → `BrowserRouter` → `App`.
- [`frontend/src/App.tsx`](../frontend/src/App.tsx):
  - Wraps shell in `ToastProvider` (stack of up to 5 toasts; auto-dismiss 4s success/info, 8s error).
  - Manages `theme` (`light` / `dark`) persisted in `localStorage['flowboard-theme']` and applied via `document.documentElement.dataset.theme`.
  - Routes: `/board` → `Board`, `/archive` → `ArchivePage`, `*` → redirect `/board`.
  - Header opens `AssigneeManager` or `StateManager` inside `Modal`, passing `activeTasks` fetched via `['tasks', false]`.

### TanStack Query Cache Map

| Query Key | Fetcher | Consumers | Invalidated By |
| --- | --- | --- | --- |
| `['states']` | `api.states` | `Board`, `StateManager` | State create/update/reorder/delete |
| `['assignees']` | `api.assignees` | `Board`, `AssigneeManager` | Assignee create/update/delete |
| `['tasks', false]` | `({ signal }) => api.tasks(false, signal)` | `App`, `Board` | Task create/update/move/archive/restore/delete; state/assignee mutations (`['tasks']`) |
| `['tasks', true]` | `() => api.tasks(true)` | `ArchivePage` | Task restore/delete/archive; state/assignee mutations (`['tasks']`) |

### Frontend Source Layout

| Layer | Files | Responsibility |
| --- | --- | --- |
| Entry & shell | `main.tsx`, `App.tsx`, `styles.css` | Providers, routing (`/board`, `/archive`), theme toggle, toast stack, manager modals |
| Data & utilities | `api.ts`, `types.ts`, `filterTasks.ts`, `dragAndDrop.ts`, `dragSensors.ts` | REST client, TS types, AND filters, pure DnD projection/rollback, custom sensors |
| Pages | `pages/Board.tsx`, `pages/Archive.tsx` | Main board view and archive management |
| Components | `components/{KanbanColumn,TaskCard,TaskForm,Managers,Modal,Toast}.tsx` | Columns, cards/overlay preview, task editor form, state/assignee managers, dialogs, toasts |

### Drag-and-Drop State Machine (`Board.tsx`, `dragAndDrop.ts`, `dragSensors.ts`)

This is the most intricate subsystem in the repository and has strong test coverage.

1. **Sensors:** `PointerSensor` (activation `distance: 6`) + `KeyboardSensor` with custom `boardKeyboardCoordinates` (`ArrowUp`/`ArrowDown` step within column; `ArrowLeft`/`ArrowRight` enter adjacent column at first card or empty column).
2. **Collision Detection (`boardCollisionDetection`):**
   - Pointer/keyboard point MUST be inside a column (`pointerWithin` against `type === 'column'`); outside returns `[]` (cancels drop).
   - Within the hit column, checks `pointerWithin` on cards first; if between cards, picks nearest card midpoint vertically (including the placeholder to prevent oscillation).
3. **Live Projection (`projectTasks`):**
   - On `dragStart`, `dragSnapshot` captures the canonical task list so background refetches do not alter the drag layout.
   - `boardTasks` is derived via `projectTasks(dragSnapshot ?? settlingDrop?.tasks ?? visibleTasks, projectionTaskId, projectionTarget, destinationState)`.
   - `KanbanColumn` uses `projectedOrderStrategy = () => null` and `TaskCard` applies no `useSortable` transform — React renders the moved card directly in its projected slot with `.drag-placeholder` styling, while `DragOverlay` (`dropAnimation={null}`) renders `TaskCardPreview` under the pointer.
4. **Drop Handoff & Serialization (`settlingDrop` + `moveLocked`):**
   - `dragEnd` persists `targetRef.current` (the exact displayed slot) rather than recalculating geometry on release.
   - Rejects stale drops if `!sameTaskOrder(currentSession.tasks, tasks)` (e.g., server state changed mid-drag).
   - Sets `moveLocked.current = true` and `settlingDrop = { id, target, tasks }` immediately before `clearDrag()` and `move.mutate(...)`, holding the visual destination across `cancelQueries` → optimistic cache update → HTTP PATCH → invalidation refetch.
   - On failure: `rollbackTaskOrder` restores source/target column positions while preserving concurrent metadata edits/deletions, clears `settlingDrop`, notifies via toast, and restores keyboard focus to the source drag handle unless the user moved focus elsewhere (`focusAfterRollback`).

---

## 5. Infrastructure & Deployment Map

### Docker (`compose.yaml`, `backend/Dockerfile`, `frontend/Dockerfile`, `frontend/nginx.conf`)
- **Database:** `docker.io/library/postgres:19-alpine`, persistent named volume `flowboard-data`, `pg_isready` healthcheck, bound to `127.0.0.1:5432`.
- **Backend image (`localhost/digitanalogik/flowboard-backend:1.0.3`):** Multi-stage `node:24-alpine` build; runtime runs `npm ci --omit=dev`, user `1000:1000`, exposes `8080`, runs migrations then `node dist/main.js`.
- **Frontend image (`localhost/digitanalogik/flowboard-frontend:1.0.3`):** Multi-stage `node:24-alpine` build → `docker.io/nginxinc/nginx-unprivileged:1.29-alpine`, user `101:101`, exposes `3000`, `wget` healthcheck.
- **Nginx (`frontend/nginx.conf`):** Security headers (`nosniff`, `DENY`, `Referrer-Policy`, `Permissions-Policy`, `CSP`), `/api/` proxy to `http://backend:8080/api/`, SPA fallback `try_files $uri $uri/ /index.html`, 7-day immutable caching for static extensions (note: contains regex precedence bug documented in `docs/AUDIT_REPORT.md` `AUD-05`).

### Kubernetes (`kubernetes/`)
- **Namespace:** `flowboard` with Pod Security Admission (`enforce`/`audit`/`warn`: `restricted`).
- **Config & Secrets:** Kustomize hashed ConfigMap `flowboard-backend-config`; external Secret `flowboard-database` (`DB_PASSWORD`, never committed).
- **Workloads:**
  - `StatefulSet/flowboard-database`: 1 replica, `postgres:19-alpine`, UID/GID `999`, `readOnlyRootFilesystem: true`, `10Gi` `ReadWriteOnce` PVC (`Retain` on delete/scale), `emptyDir` for `/var/run/postgresql` and `/tmp`.
  - `Deployment/flowboard-backend`: 1 replica, `strategy: Recreate`, init container `database-migration`, UID/GID `1000`, `readOnlyRootFilesystem: true`, startup/readiness/liveness probes on `/api/health/{live,ready}`.
  - `Deployment/flowboard-frontend`: 1 replica, UID/GID `101`, `readOnlyRootFilesystem: true`, `emptyDir` for `/var/cache/nginx` and `/tmp`, probes on `/`.
- **NetworkPolicies (`network-policies.yaml`):** Default-deny all Ingress/Egress + explicit allow for `kube-dns` (UDP/TCP 53), frontend ingress `:3000`, frontend→backend `:8080`, backend→database `:5432`.
- **LAN Overlay (`overlays/lan-nodeport/`):** Patches `flowboard-frontend` Service to `NodePort` `30080`, merges `CORS_ORIGINS=http://10.15.10.4:30080`, pins image tags `1.0.3`.
- **Scripts:**
  - [`kubernetes/scripts/smoke-test.sh`](../kubernetes/scripts/smoke-test.sh): 6-step live check (`/` route, `/api/health/ready`, CORS `OPTIONS`, `GET /api/states`, `POST/GET` assignee+task, `DELETE` cleanup).
  - [`kubernetes/scripts/backup-database.sh`](../kubernetes/scripts/backup-database.sh): `pg_dump --format=custom` with `umask 077` into `flowboard-backup-<timestamp>.dump`.

---

## 6. Testing & Quality Map

`make verify` includes `make check-roadmap` (a dependency-free Node script checking backlog references and audit coverage), package formatting, lint, builds, unit/component tests and Compose config. CI adds Playwright and Kustomize rendering. The [audit](AUDIT_REPORT.md) separates local results, one-off PostgreSQL and Compose probes from committed tests. The counts below describe coverage, not passing results.

| Layer | Runner & Location | Count | What It Verifies | Gaps |
| --- | --- | --- | --- | --- |
| Backend unit | Jest (`backend/test/*.spec.ts`) | 2 suites, 10 tests | `TasksService` (create, blank title DTO, bad state, move, archive/restore, delete); `StatesService` & `AssigneesService` deletion rules | Uses in-memory repository mocks; no `TasksService.update`, `findAll` filtering, `StatesService.create/update/reorder`, controller HTTP/pipes, or real Postgres tests |
| Frontend unit | Vitest (`frontend/src/{filterTasks,dragAndDrop}.spec.ts`) | 2 suites, 11 tests | `filterTasks` AND semantics; `resolveDropTarget`, `projectTasks`, `sameTaskOrder`, `rollbackTaskOrder` | No tests for `api.ts`, `TaskForm`, `Managers`, `ArchivePage`, `Toast`, `Modal` |
| Frontend component | Vitest + RTL (`frontend/src/pages/Board.drag.spec.tsx`) | 1 suite, 6 tests | `Board` drag lifecycle with mocked dnd-kit: delayed query cancellation, displayed-slot persistence, outside/Escape cancel, rollback + lock release, stale snapshot rejection | Only covers drag feedback; does not test CRUD forms, filters, quick-assign, or error states |
| Browser E2E | Playwright (`frontend/e2e/board.spec.ts`) | 10 scenarios | Real Chromium dnd-kit/CSS/layout: 20-frame post-release stability, outside/Escape cancel, keyboard & empty columns, rollback, same-column reorder, touch + dark + reduced motion, narrow horizontal scroll, unequal card heights, delayed keyboard focus restore | Stubs all `/api/**` HTTP routes; does not test real backend/Postgres, Archive page, or Managers |
| Live smoke | Bash (`kubernetes/scripts/smoke-test.sh`) | 6 checks | Live frontend, readiness, CORS preflight, CRUD persistence | Manual execution only; not integrated into CI |
