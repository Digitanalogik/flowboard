# Flowboard Knowledge Map

> Living technical and architectural reference for the Flowboard Kanban repository. Generated size, test, route, and release-tag facts live in [`FACTS.md`](FACTS.md).
> Last mapped: **2026-12-31** for release `v1.0.5` (packages `1.0.5`). This file describes `main`; the [evidence register](AUDIT_REPORT.md) and [delivery plan](ROADMAP_BACKLOG.md) are historical registers, not a description of the current tree.

---

## 1. System Topology, Trust Posture & Strategic Evolution

Flowboard currently runs as a three-tier, single-workspace Kanban web application with **no authentication layer** (`AUD-29`), restricted strictly to localhost or a firewalled trusted LAN until Wave 4's **Public-Internet Launch Gate** (`BL-42` + `BL-27`) lands.

```text
Browser (Desktop / Ultrabook / Tablet / 1024x600 Palmbook / Smartphone)
  │  HTTP :3000 (local/Compose) or :30080 (K8s LAN NodePort)
  │  [Wave 4 Target: HTTPS :443 Ingress + TLS 1.3 + Rate Limits + OIDC / M2M Bearer]
  ▼
Frontend (Nginx unprivileged :3000 in prod | Vite dev server :3000 in dev)
  ├── Static SPA assets (React 19 + React Router 7 + TanStack Query 5 + @dnd-kit)
  └── Reverse proxy: /api/* ──► Backend (NestJS 12.8.0 :8080)
                                    │  TypeORM 1.1 (pg driver)
                                    ▼
                                PostgreSQL 19 (:5432)
                                (named volume / 10Gi RWO PVC)
```

### Port & Origin Matrix

| Environment             | Browser URL                | Frontend Port              | Backend Port          | DB Port               | CORS Origin(s)             |
| ----------------------- | -------------------------- | -------------------------- | --------------------- | --------------------- | -------------------------- |
| Local dev (Vite + Nest) | `http://localhost:3000`    | `3000` (Vite)              | `8080` (Nest)         | `5432`                | `http://localhost:3000`    |
| Docker Compose          | `http://localhost:3000`    | `3000:3000`                | `127.0.0.1:8080:8080` | `127.0.0.1:5432:5432` | `http://localhost:3000`    |
| K8s Base                | `http://flowboard.invalid` | `3000` (ClusterIP)         | `8080` (ClusterIP)    | `5432` (ClusterIP)    | `http://flowboard.invalid` |
| K8s LAN Overlay         | `http://10.15.10.4:30080`  | `30080 -> 3000` (NodePort) | `8080` (ClusterIP)    | `5432` (ClusterIP)    | `http://10.15.10.4:30080`  |

### Environment Variables

| Variable                                            | Consumer           | Current Default                          | Purpose & Known Caveats                                                                                                                                  |
| --------------------------------------------------- | ------------------ | ---------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `NODE_ENV`                                          | Backend            | — (`production` in containers)           | Runtime mode; `production` disables `/api/docs` + `/api/docs-json` unless `ENABLE_SWAGGER=true` (`BL-13`)                                                |
| `ENABLE_SWAGGER`                                    | Backend            | unset                                    | `true` explicitly enables Swagger UI + OpenAPI document in production (`BL-13`); documentation is always enabled when `NODE_ENV` is not `production`    |
| `PORT`                                              | Backend            | `8080`                                   | NestJS listen port (`0.0.0.0`)                                                                                                                           |
| `DB_HOST` / `DB_PORT`                               | Backend            | `localhost` / `5432`                     | PostgreSQL host (`database` in Compose/K8s) and port                                                                                                     |
| `DB_NAME`                                           | Backend / Postgres | `flowboard`                              | Database name (fresh installs only; see `AUD-28`, `BL-33`)                                                                                               |
| `DB_ADMIN_USER`                                     | Postgres / K8s     | `flowboard_admin` (Compose/K8s ConfigMap) | `BL-25` bootstrap superuser used only for database init, backup and restore; password comes from the separate `flowboard-database-admin` Secret (`ADMIN_PASSWORD`). |
| `DB_ADMIN_PASSWORD`                                 | Compose / K8s      | `.env` / `flowboard-database-admin`      | Bootstrap admin password (never commit `.env` or `kubernetes/secret.yaml`). |
| `DB_USER`                                           | Backend / Postgres | `flowboard_app`                          | Least-privilege application role (`NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS`) created on fresh `PGDATA` by `kubernetes/base/scripts/init-database-roles.sh`; backend and migrations connect only as this role (`BL-25`). |
| `DB_PASSWORD`                                       | Backend / Postgres | `flowboard` (code) / `.env` / K8s Secret | Application role password from the `flowboard-database` Secret (`DB_PASSWORD`) (never commit `.env` or `kubernetes/secret.yaml`). |
| `DB_SSL`                                            | Backend            | `false`                                  | Only the literal `true` enables TLS, with `rejectUnauthorized: true` by default (`BL-12`; `buildSslConfig` in `data-source.ts` resolves the posture for the runtime, `migration:run` and the TypeORM CLI) |
| `DB_SSL_CA`                                         | Backend            | unset                                    | Optional PEM trust-anchor path read once at startup; a missing file aborts startup with an `ENOENT` error naming the path (`BL-12`)                       |
| `DB_SSL_REJECT_UNAUTHORIZED`                        | Backend            | `true`                                   | Only the literal `false` disables certificate verification — a local self-signed testing opt-out that is ignored unless `DB_SSL=true` (`BL-12`)           |
| `DB_LOGGING`                                        | Backend            | `false`                                  | When `'true'`, enables TypeORM SQL query logging                                                                                                         |
| `CORS_ORIGINS`                                      | Backend            | `http://localhost:3000`                  | Comma-separated exact allowed browser origins                                                                                                            |
| `IMAGE_PREFIX` / `IMAGE_TAG`                        | Compose            | `localhost/digitanalogik` / `1.0.5`      | Container image prefix and immutable release tag (override `IMAGE_TAG=dev-*` locally)                                                                    |
| `DB_EXPOSE_PORT` / `BACKEND_PORT` / `FRONTEND_PORT` | Compose            | `5432` / `8080` / `3000`                 | Host port mappings (bind `FRONTEND_PORT=127.0.0.1:3<N>00` per worktree slot)                                                                             |

---

## 2. Database Schema, Persistence & Concurrency Map

Schema is managed strictly via committed TypeORM migrations (`synchronize: false`, `migrationsRun: false`).

- **Data source:** [`backend/src/database/data-source.ts`](../backend/src/database/data-source.ts)
- **Entities:** [`backend/src/database/entities.ts`](../backend/src/database/entities.ts)
- **Migrations:**
  - [`backend/src/database/migrations/1710000000000-InitialSchema.ts`](../backend/src/database/migrations/1710000000000-InitialSchema.ts) defines the fresh baseline, including the ordering constraints and seed states (`BL-33`).
  - [`1710000001000-ActivePositionMetadata.ts`](../backend/src/database/migrations/1710000001000-ActivePositionMetadata.ts) ensures `typeorm_metadata` exists and records the original expression for `tasks.active_position` under the current database and schema. Its rollback removes the entry and drops the table if empty. Neither direction changes application tables or indexes.
- **Database error translation & locking helpers:** [`backend/src/common.ts`](../backend/src/common.ts) (`DatabaseExceptionFilter` registered globally via `APP_FILTER` in [`backend/src/app.module.ts`](../backend/src/app.module.ts), `sortUniqueIds`, `lockWorkflowStates`, `lockAllWorkflowStates`)

### Entity-Relationship Overview

```text
workflow_states (1) ◄── [RESTRICT] ── (N) tasks (N) ── [SET NULL] ──► (0..1) assignees
```

### Current Tables & Concurrency Controls (`BL-07`)

1. **`workflow_states`**
   - `id`: `uuid` PK (`DEFAULT gen_random_uuid()` — native in PostgreSQL 13+; `InitialSchema` no longer loads the redundant `pgcrypto` extension, `AUD-38`)
   - `name`: `varchar(100) NOT NULL` — unique case-insensitively via `uq_workflow_states_lower_name` on `lower("name")`
   - `color`: `varchar(20) NOT NULL DEFAULT '#64748b'`
   - `position`: `integer NOT NULL` — indexed via `idx_workflow_states_position` and constrained by `chk_workflow_states_position_non_negative` (`CHECK ("position" >= 0)`) and `uq_workflow_states_position` (`UNIQUE ("position") DEFERRABLE INITIALLY DEFERRED`)
   - `is_completion_state`: `boolean NOT NULL DEFAULT false` — suppresses overdue indicator (`BL-10` exposes in DTOs and `StateManager`)
   - `created_at`, `updated_at`: `timestamptz NOT NULL DEFAULT now()`
   - **Seeded rows (`ON CONFLICT DO NOTHING`):** `ToDo` (`0`, `false`), `In Progress` (`1`, `false`), `Testing` (`2`, `false`), `Done` (`3`, `true`).

2. **`assignees`**
   - `id`: `uuid` PK (`DEFAULT gen_random_uuid()`)
   - `name`: `varchar(120) NOT NULL` (duplicates permitted; `BL-34` evaluates handle/email disambiguation)
   - `avatar_color`: `varchar(20) NOT NULL DEFAULT '#6366f1'`
   - `created_at`, `updated_at`: `timestamptz NOT NULL DEFAULT now()`

3. **`tasks`**
   - `id`: `uuid` PK (`DEFAULT gen_random_uuid()`)
   - `title`: `varchar(200) NOT NULL`
   - `description`: `text NOT NULL DEFAULT ''`
   - `state_id`: `uuid NOT NULL` FK → `workflow_states(id) ON DELETE RESTRICT` (`eager: true` in TypeORM)
   - `assignee_id`: `uuid NULL` FK → `assignees(id) ON DELETE SET NULL` (`eager: true` in TypeORM)
   - `priority`: `task_priority_enum NOT NULL DEFAULT 'MEDIUM'` (`LOW | MEDIUM | HIGH | CRITICAL`; the entity binds that PostgreSQL type name explicitly through `enumName: 'task_priority_enum'`, so the schema diff requests no enum DDL — `BL-12`)
   - `due_date`: `date NULL` (ISO `YYYY-MM-DD`)
   - `position`: `integer NOT NULL` (0-based contiguous among active tasks per `state_id`; constrained by `chk_tasks_position_non_negative` `CHECK ("position" >= 0)` and retained as `NOT NULL` on archived rows for `1.0.3`/`1.0.4` binary rollback compatibility)
   - `active_position`: `integer GENERATED ALWAYS AS (CASE WHEN "archived_at" IS NULL THEN "position" END) STORED` + `uq_tasks_state_active_position` (`UNIQUE ("state_id", "active_position") DEFERRABLE INITIALLY DEFERRED`) — PostgreSQL computes the key and enforces uniqueness at `COMMIT`. `Task.activePosition` maps the stored expression with `select`, `insert` and `update` disabled. Response DTOs omit it.
   - `version`: `integer NOT NULL DEFAULT 1` with `chk_tasks_version_positive` (`CHECK ("version" >= 1)`) — exposed on `Task` API responses and incremented **only** when a content, relation (including `AssigneesService.remove` unassignment and `StatesService.remove` migration), archive/restore, or cross-column move mutation actually changes persisted state (`IS DISTINCT FROM` guarded on `PATCH`, never bumped on unchanged patches, same-column reorders, or neighbor position shifts, preventing false `BL-36` edit conflicts)
   - `archived_at`: `timestamptz NULL` (`NULL` = active board task; non-null = archived)
   - `created_at`, `updated_at`: `timestamptz NOT NULL DEFAULT now()`
   - **Indexes:** `idx_tasks_state`, `idx_tasks_assignee`, `idx_tasks_archived`, `idx_tasks_state_archive_position (state_id, archived_at, position)`

### Locking Hierarchy, Bulk Renumbering & Error Translation

- **Deterministic lock order (`BL-07`, `BL-29`):** Acyclic lock order `pg_advisory_xact_lock` → `workflow_states` (ascending UUID) → `assignees` → `tasks`. State catalog mutations (`StatesService.create`, `reorder`, `remove`) acquire the transaction-scoped advisory lock followed by `SELECT ... FROM "workflow_states" ORDER BY "id" ASC FOR UPDATE`; single-row updates (`StatesService.update`, `AssigneesService.update`) lock only their target row `FOR UPDATE`, emit targeted column-only SQL `UPDATE`s (`IS DISTINCT FROM` guarded), and read the fresh entity via `manager.findOneBy` inside the transaction before releasing the lock (preventing post-commit `404` races with concurrent `DELETE`). Task mutations (`TasksService.create`, `update`, `move`, `archive`, `restore`, `remove`) canonicalize UUIDs, lock affected `workflow_states` rows in ascending UUID order (`FOR NO KEY UPDATE`), lock any referenced `assignees` row (`FOR KEY SHARE`), and lock the target `tasks` row (`FOR UPDATE`, with a `SAVEPOINT` re-verify loop if a concurrent state move or deletion changed `task.state_id`); `update`/`archive`/`restore` likewise return `manager.findOne` inside the locked transaction. `AssigneesService.remove` locks the `assignees` row `FOR UPDATE` before atomically nulling `tasks.assignee_id` and incrementing `tasks.version` across active and archived tasks.
- **Parameterized bulk SQL renumbering:** `TasksService.move`/`renumber` and `StatesService.reorder`/`remove` shift positions with single parameterized bulk `UPDATE` statements (`unnest` / `ROW_NUMBER()` CTE) that leave shifted neighbors' `updated_at` and `version` untouched.
- **Global `DatabaseExceptionFilter` (`backend/src/common.ts`):** Translates PostgreSQL `QueryFailedError` SQLSTATEs `23505` (constraint-aware `409 Conflict`), `23503` (`409 Conflict` when still referenced, `400 Bad Request` when parent missing), `23514` (`400 Bad Request`), and `40001`/`40P01` (`409 Conflict`), while sanitizing unexpected DB errors to `500 Internal Server Error` without leaking SQL.

### Critical TypeORM & PostgreSQL Pitfalls

- **Never call `repository.save(loadedEntity)` for partial updates (`AUD-24`, `AUD-31`):** First, eager `task.state` and `task.assignee` objects on a loaded `Task` overwrite changed scalar `stateId`/`assigneeId` fields during `save()`. Second, under PostgreSQL `READ COMMITTED`, TypeORM's internal diff `SELECT` inside `save()` compares stale in-memory fields against concurrent commits and overwrites unrelated columns! Always execute **targeted column-only SQL `UPDATE` statements** (`BL-29`).
- **Migration execution paths:** Local dev runs `npm run migration:run`; Docker Compose runs `node node_modules/typeorm/cli.js migration:run -d dist/database/data-source.js && node dist/main.js`; Kubernetes runs `migration:run` inside `flowboard-backend`'s `database-migration` init container (`replicas: 1`, `strategy: Recreate`).
- **Schema parity (`BL-12`, `BL-47`).** The entities use the baseline names for indexes, foreign keys, checks and deferred unique constraints. The `lower(name)` expression index stays under migration control. TypeORM reads the generated expression from `typeorm_metadata` and compares its text with `asExpression`. Keep both in sync when changing the expression.
- **Restoring under a different database name.** TypeORM looks up the generated expression by database name. Update the `database` field of the restored `tasks.active_position` metadata row to match the destination before checking parity. Otherwise the diff proposes dropping and recreating the column. Never apply that DDL.
- [Schema integration tests](../backend/test/integration/schema.spec.ts) require `createSchemaBuilder().log()` to return an empty `upQueries` array after migration and after a full revert and reapply. PostgreSQL catalog assertions independently verify constraint definitions, deferral flags, the stored expression and index definitions because the diff can match constraints by name alone. See [`FACTS.md`](FACTS.md) for the test inventory.

---

## 3. Backend Architecture & REST API Contract

- **Entrypoint:** [`backend/src/main.ts`](../backend/src/main.ts)
  - [Shared HTTP configuration](../backend/src/configure-app.ts) validates `TRUST_PROXY` (socket peer by default, exact hop count or IP/CIDR list) and sets up the BL-24 request-ID middleware and error-code interceptor, global prefix `api`, `helmet()`, a `256kb` JSON body limit mirroring Nginx's `client_max_body_size 256k` (`BL-06`), global `ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true })`, and `CORS_ORIGINS` (exposing `X-Request-Id`).
  - **Request correlation & structured logging (`BL-24`, `AUD-18`):** [`request-id.middleware.ts`](../backend/src/common/request-id.middleware.ts) validates an inbound `X-Request-Id` (`[A-Za-z0-9._:-]{1,128}`) or generates a UUID, echoes it on every response, and emits exactly one single-line JSON `http_request` access log on response `finish`/`close` (aborted connections log `499` `CLIENT_CLOSED_REQUEST`). Records carry `method`, query-free `originalUrl` `path`, `status`, monotonic `durationMs`, `requestId`, a sanitized `errorCode` (HTTP status name or `DB_<sqlstate>`; never driver messages), and a reserved `actorId` populated from `AsyncLocalStorage` via `setRequestActorId` (ready for `BL-27`). [`structured-logger.ts`](../backend/src/common/structured-logger.ts) never reads headers, query strings, or request bodies into the record and exposes `redactHeaders()` for `Authorization`/`Cookie`/secret headers. [`request-error-code.interceptor.ts`](../backend/src/common/request-error-code.interceptor.ts) annotates thrown `HttpException`/driver errors; the middleware falls back to status-derived codes for unmatched routes. The `DatabaseExceptionFilter` and `HealthController` diagnostic error logs also append the active `requestId` from the request context. A Prometheus `/metrics` endpoint is intentionally not exposed and must be evaluated separately behind internal or authenticated access.
  - The [entrypoint](../backend/src/main.ts) registers `app.enableShutdownHooks()` (`BL-38` / `AUD-39`): `SIGTERM`/`SIGINT` now drain in-flight HTTP requests and destroy the TypeORM pool instead of killing the process mid-query.
  - Mounts Swagger UI at `/api/docs` and OpenAPI 3.1 at `/api/docs-json` only when `NODE_ENV` is not `production` or `ENABLE_SWAGGER=true` (`BL-13` / `AUD-13`; both routes return `404` otherwise). The [Nest CLI Swagger plugin](../backend/nest-cli.json) adds validation metadata. Controllers map public fields into explicit response DTOs, including nested workflow states and assignees. Tasks expose read-only `version` and exclude generated `active_position`.
  - [Contract tests](../scripts/check-openapi.test.mjs) fetch the compiled application's HTTP document with the database connection factory disabled. When changing a route, update the operation table and the [frontend API types](../frontend/src/types.ts) together. TypeScript checks exact schema parity, including optional PATCH properties and explicit `null` for clearing `assigneeId` and `dueDate`. The UI-only `Filters` state is separate from task query parameters.

### REST Endpoints (Current Behavior & Tracked Fixes)

| Method & Path                 | Input / Query                                                                                     | Current Status & Response             | Business Rules & Tracked Deviations                                                                                                                                                                                                                                  |
| ----------------------------- | ------------------------------------------------------------------------------------------------- | ------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/health`             | —                                                                                                 | `200 { status, database, timestamp }` | Runs `SELECT 1`; sanitized `503 { status: 'unavailable', database: 'disconnected' }` on DB failure (`BL-13` / `AUD-13`)                                                                                                                                                                                  |
| `GET /api/health/live`        | —                                                                                                 | `200 { status, uptimeSeconds }`       | Process liveness (no DB query; stays `200` through DB outages)                                                                                                                                                                                                                                       |
| `GET /api/health/ready`       | —                                                                                                 | `200 { status, database }`            | K8s readiness probe (`SELECT 1`; sanitized `503` while the database is unavailable, automatic `200` after recovery — `BL-13`)                                                                                                                                                                          |
| `GET /api/states`             | —                                                                                                 | `200 WorkflowState[]`                 | Ordered by `position ASC`                                                                                                                                                                                                                                            |
| `POST /api/states`            | `{ name (1..100, trimmed), color (hex) }`                                                         | `201 WorkflowState`                   | Transactional; takes the state-catalog advisory lock and row locks before appending at the end of `workflow_states`; forces `isCompletionState: false` (configurable completion columns remain open in `BL-10`); `409` on duplicate `lower(name)`                                                                                                                      |
| `PATCH /api/states/reorder`   | `{ stateIds: uuid[] }`                                                                            | `200 WorkflowState[]`                 | Transactional; requires every state ID exactly once (`400`)                                                                                                                                                                                                          |
| `PATCH /api/states/:id`       | `{ name?, color? }`                                                                               | `200 WorkflowState`                   | Transactional `FOR UPDATE` targeted column-only SQL `UPDATE` (`IS DISTINCT FROM` guarded, fresh `findOneBy`, `BL-29`); `404` missing, `409` duplicate name; `BL-10` adds `isCompletionState?`                                                                          |
| `DELETE /api/states/:id`      | Body: `{ moveTasksToStateId?: uuid }` or `?moveTasksToStateId=<uuid>` (`BL-23`)                   | `204 No Content`                      | Transactional; `404` missing, `409` if last state or active tasks lack destination, `400` invalid/same destination or conflicting query and body. Migrates active & archived tasks (`AUD-33`/`BL-07` fixes unlocked TOCTOU race)                                                                   |
| `GET /api/assignees`          | —                                                                                                 | `200 Assignee[]`                      | Ordered by `name ASC`                                                                                                                                                                                                                                                |
| `POST /api/assignees`         | `{ name (1..120, trimmed), avatarColor? }`                                                        | `201 Assignee`                        | Default `avatarColor: '#6366f1'`                                                                                                                                                                                                                                     |
| `PATCH /api/assignees/:id`    | `{ name?, avatarColor? }`                                                                         | `200 Assignee`                        | Transactional `FOR UPDATE` targeted column-only SQL `UPDATE` (`IS DISTINCT FROM` guarded, in-transaction `manager.findOneBy`, `BL-29`); `404` missing                                                                                                                 |
| `DELETE /api/assignees/:id`   | —                                                                                                 | `204 No Content`                      | Transactional; `404` missing; nulls `tasks.assignee_id` before delete                                                                                                                                                                                                |
| `GET /api/tasks`              | `stateId?`, `assigneeId?` (UUID or `'unassigned'`), `priority?`, `search?` (`<=200`), `archived?` | `200 Task[]`                          | Active ordered `state.position ASC, task.position ASC, created_at ASC`; archived ordered `archived_at DESC, task.position ASC, created_at ASC`. `search` is a literal case-insensitive match (`\`, `%`, `_` escaped with an explicit `ESCAPE '\'` on both `ILIKE` clauses, `AUD-10` / `BL-11`); `archived` accepts only `'true'` or `'false'` (empty, repeated, or other values are `400`, `AUD-19` / `BL-11`); unpaginated (`AUD-17` / `BL-21`) |
| `GET /api/tasks/:id`          | UUID param                                                                                        | `200 Task`                            | `404` missing                                                                                                                                                                                                                                                        |
| `POST /api/tasks`             | `{ title (1..200), description? (<=20000), stateId, assigneeId?, priority, dueDate? }`            | `201 Task`                            | Transactional; validates relations (`400`); appends at the locked column end                                                                                                                                                                               |
| `PATCH /api/tasks/:id`        | Partial `CreateTaskDto` + optional `expectedVersion` (`>= 1`, `BL-36`)                            | `200 Task` (`409` with `currentTask`) | Transactional targeted column-only SQL `UPDATE` (`IS DISTINCT FROM` guarded, fresh `findOne`, `BL-29`), persisting `assigneeId`/`stateId` changes, appending on column change & renumbering source, preserving overlapping disjoint edits, and returning `409 Conflict` with the latest `currentTask` on `expectedVersion` mismatch (`BL-36`); `BL-30` adds non-null DTO guards (`AUD-25`) |
| `PATCH /api/tasks/:id/move`   | `{ stateId: uuid, targetIndex: int >= 0 }`                                                        | `200 Task`                            | Transactional; rejects archived tasks (`400`), bad state (`400`), out-of-bounds index (`400`); renumbers destination and source with locked bulk SQL                                                                                                  |
| `POST /api/tasks/:id/archive` | UUID param                                                                                        | `200 Task`                            | Transactional, idempotent; sets `archivedAt = now()` and renumbers column                                                                                                                                                                                            |
| `POST /api/tasks/:id/restore` | UUID param                                                                                        | `200 Task`                            | Transactional, idempotent; appends to `stateId` (or first state fallback) and clears `archivedAt`                                                                                                                                                                    |
| `DELETE /api/tasks/:id`       | UUID param                                                                                        | `204 No Content`                      | Transactional permanent delete; renumbers column if task was active                                                                                                                                                                                                  |

---

## 4. Frontend, Multi-Device UX & Drag-and-Drop Architecture

### Providers, Shell & TanStack Query Cache

- [`frontend/src/main.tsx`](../frontend/src/main.tsx): `StrictMode` → `QueryClientProvider` (`staleTime: 15_000`, `retry: 1`) → `BrowserRouter` → `App`.
- [`frontend/src/App.tsx`](../frontend/src/App.tsx): `ToastProvider` (up to 5 toasts, 4s info/success with `role="status"`, 8s error with `role="alert"`, hover/focus timer pause, and evicted timer cleanup), `light`/`dark` theme in `localStorage['flowboard-theme']`, routes `/board` and `/archive`, header modals for `AssigneeManager` and `StateManager` with explicit `aria-label` names at all breakpoints (`BL-40`, `AUD-48`; note `AUD-23` / `BL-17`: `['tasks', false]` loads eagerly on `/archive`).
- **Cache keys:** `['states']`, `['assignees']`, `['tasks', false]` (active board), `['tasks', true]` (archive).

### Board Page Decomposition (`pages/Board.tsx`, `components/FilterBar.tsx`, `hooks/`)

`Board.tsx` is a composition shell: it owns the three server-state queries, editor identity, and the page loading/error branches, then delegates filtering, mutations, and drag orchestration to focused hooks. Hooks never import `Board.tsx` and share no mutable module state.

| File | Responsibility |
| --- | --- |
| [`frontend/src/pages/Board.tsx`](../frontend/src/pages/Board.tsx) | Page composition: `['states']`, `['assignees']`, and `['tasks', false]` queries; editor/modal identity; loading and initial/background error branches; renders `FilterBar`, `DndContext`, `KanbanColumn`s, `DragOverlay`, and `TaskForm`. |
| [`frontend/src/components/FilterBar.tsx`](../frontend/src/components/FilterBar.tsx) | Controlled filter fieldset (search, state, assignee/Unassigned, priority, Clear filters, shown count) with the existing accessible labels and layout; no routing, query, or task-filtering logic. |
| [`frontend/src/hooks/useBoardFilters.ts`](../frontend/src/hooks/useBoardFilters.ts) | Makes React Router search params the filter source of truth, maps `q`/`state`/`assignee`/`priority` to `Filters`, derives `filtered`, `visibleTasks` (complete active `tasks` through AND `filterTasks`), and `shownStates`; individual updates preserve unrelated params with `replace: true`, while clearing resets to `{}` (dropping unrelated params, matching prior behavior). |
| [`frontend/src/hooks/useTaskMutations.ts`](../frontend/src/hooks/useTaskMutations.ts) | Five non-move mutations (`createTask`, `updateTask`, `archiveTask`, `deleteTask`, quick `assignTask`), per-task `pendingAssignIds`, `editorBusy`, `['tasks']` prefix invalidation, and BL-36 conflict cache reconciliation (state/assignee catalog merge + active-task cache update/removal). |
| [`frontend/src/hooks/useBoardDrag.ts`](../frontend/src/hooks/useBoardDrag.ts) | Drag state machine: sensors/collision config, frozen `dragSnapshot`, projected `boardTasks`, displayed-slot persistence, move mutation with optimistic cache and rollback, `settlingDrop` + synchronous `moveLocked`, keyboard focus management, and screen-reader announcements. |
| [`frontend/src/dragAndDrop.ts`](../frontend/src/dragAndDrop.ts) | Pure `resolveDropTarget`, `projectTasks`, `sameTaskOrder`, `rollbackTaskOrder`, and `taskIndex` helpers. |
| [`frontend/src/dragSensors.ts`](../frontend/src/dragSensors.ts) | `BoardKeyboardSensor`, `boardCollisionDetection`, and `boardKeyboardCoordinates`. |
| [`frontend/src/components/TaskForm.tsx`](../frontend/src/components/TaskForm.tsx) | Form draft state, dirty-field `Partial<TaskInput>` + `expectedVersion` submissions, and non-destructive 409 conflict recovery. |

**State ownership & contract boundaries:**

- **URL state:** React Router search params remain authoritative for filters; `useBoardFilters` derives data without duplicating filter state in `useState` or syncing via effects.
- **Complete tasks vs. filtered presentation:** `Board.tsx` passes the complete active `tasks` to `useBoardDrag` and `useBoardFilters`; `visibleTasks` is only the presentation fallback when no drag snapshot/settling drop is active, and `filtered` disables drag activation and edit controls.
- **Query cache:** cache keys remain `['states']`, `['assignees']`, `['tasks', false]`, and `['tasks', true]`; ordinary task refresh invalidates the `['tasks']` prefix.
- **Move ownership:** the move mutation stays inside `useBoardDrag` because it shares settlement lifetime, synchronous `moveLocked`, source-state rollback, and keyboard rollback focus with the drag state machine. The remaining five mutations live in `useTaskMutations` and never depend on drag internals.
- **Conflict reconciliation:** `handleConflictDetected` updates cached catalogs and active tasks without remounting `TaskForm`, so the user's draft and conflict banner survive.

### Drag-and-Drop Projection State Machine (`useBoardDrag.ts`, `dragAndDrop.ts`, `dragSensors.ts`)

1. **Sensors:** `MouseSensor({ distance: 6 })` + `TouchSensor({ delay: 180, tolerance: 6 })` with `>=24×24px` `touch-action: manipulation` handles (`BL-40`, `AUD-43`) + `BoardKeyboardSensor` (`BL-31`, `AUD-26`, `AUD-40`), which reuses `@dnd-kit/core`'s `KeyboardSensor.activators` (including `Space`/`Enter`/`Tab` completion and `Escape` cancel), attaches its `document` `keydown` listener synchronously while ignoring only the activating event, and resolves logical column/index transitions directly (`ArrowUp`/`ArrowDown` within column; `ArrowLeft`/`ArrowRight` into adjacent column's first card or empty column) with synchronous `scrollIntoView` + `useLayoutEffect` handle focus preservation across cross-column `<TaskCard>` remounts.
2. **Collision Detection (`boardCollisionDetection`):** Requires pointer/keyboard coordinates inside a `type === 'column'` droppable (`pointerWithin`), returning `[]` outside columns to cancel drops. `.board { align-items: stretch }` (`BL-40`, `AUD-41`) stretches short and empty columns to full board height so horizontal drops from lower cards in tall columns remain valid drop targets (`BL-41` evaluates optional viewport-locked column scroll).
3. **Zero-Double-Displacement Projection (`projectTasks`):** `useBoardDrag` freezes the complete board state in `dragSnapshot` at `dragStart`. `KanbanColumn` uses `projectedOrderStrategy = () => null` and `TaskCard` omits `useSortable` CSS transforms—React renders one `.drag-placeholder` directly in the projected slot while `DragOverlay` (`dropAnimation={null}`) tracks the pointer.
4. **Drop Handoff (`settlingDrop` + `moveLocked`):** `dragEnd` persists `targetRef.current` (the exact displayed slot), cancels stale moves if `!sameTaskOrder(currentSession.tasks, tasks)`, holds `settlingDrop` across `cancelQueries` → optimistic cache write → HTTP `PATCH` → refetch, and on error runs `rollbackTaskOrder` (preserving concurrent metadata edits and removals) + `focusAfterRollback`.

---

## 5. Infrastructure, Security & Wave 4 Target Seams

- **Docker Compose & Nginx (`compose.yaml`, `*/Dockerfile`, `frontend/nginx.conf`):** `postgres:19-alpine` (PG 18+ major-version cluster dir `/var/lib/postgresql/19/docker`, mounted at `flowboard-data:/var/lib/postgresql`) + Node 26 multi-stage `flowboard-backend` (`UID 1000`) + `nginx-unprivileged:1.29-alpine` `flowboard-frontend` (`UID 101`). Compose mirrors the Kubernetes `Restricted` profile (`BL-38`): `read_only: true`, `cap_drop: [ALL]`, `no-new-privileges:true`, and `tmpfs` scratch mounts (`/tmp` everywhere, plus `/var/run/postgresql` and `/var/cache/nginx`). Because `cap_drop: [ALL]` removes the `CAP_SETUID`/`CAP_CHOWN` that the `postgres:19-alpine` root entrypoint needs for `gosu`, the database service starts directly as the image's non-root `postgres` user (uid 70) — verified empirically: the root path fails with `chown: /var/lib/postgresql/19/docker: Operation not permitted`. The backend also sets `stop_grace_period: 30s`, mirroring `kubernetes/base/backend-deployment.yaml`'s `terminationGracePeriodSeconds: 30`: Docker's 10s default is shorter than an ordinary in-flight write, so with the default the shutdown hooks alone still end in `SIGKILL` (verified: exit 137 and the blocked row rolled back, versus exit 0 with the row persisted at 30s). CI's `compose-smoke` job (`BL-38`, `AUD-44`) builds both Dockerfiles, boots the hardened stack under an ephemeral project name/tag/synthetic password, runs `smoke-test.sh`, asserts the runtime hardening from `docker inspect`, and verifies that `SIGTERM` drains an in-flight database write (a task `INSERT` blocked on an `ACCESS EXCLUSIVE` lock must still return `201` and persist) using the configured grace period rather than a `-t` override. Note the port-variable shapes differ: `compose.yaml` already prefixes `127.0.0.1` for `BACKEND_PORT` and `DB_EXPOSE_PORT`, so only `FRONTEND_PORT` takes a full `host:port` mapping — supplying `127.0.0.1:8080` for the backend yields `invalid IP address`. Nginx uses `location ^~ /api/` so `/api/docs/*.{js,css}` proxy to NestJS, and keeps the SPA security headers on `/` and cached static assets only, leaving `/api/*` to Helmet alone (`BL-06`).
- **Kubernetes (`kubernetes/base`, `overlays/lan-nodeport`):** Namespace `flowboard` enforcing `pod-security.kubernetes.io/enforce: restricted`, hashed ConfigMaps (backend config, role-init script, cluster backup script), separate external Secrets `flowboard-database-admin` (`ADMIN_PASSWORD`) and `flowboard-database` (`DB_PASSWORD`), 10Gi RWO digest-pinned `postgres:19-alpine` `StatefulSet` (`Retain`) whose fresh-install `10-flowboard-app-role.sh` init script creates the least-privilege `flowboard_app` role, 1-replica `Recreate` backend `Deployment` with `database-migration` init container running as that app role, 1-replica frontend `Deployment` (`NodePort 30080` in `lan-nodeport`), default-deny `NetworkPolicies` including minimal backup-to-database TCP/5432 flows, and the optional daily `flowboard-backup` `CronJob` writing verified dumps to the 5Gi `flowboard-backups` PVC (`BL-25`). Base images in Dockerfiles, Compose, K8s and CI are pinned by `@sha256` digest. Host backups use `kubernetes/scripts/backup-database.sh` (private `mktemp`, in-pod `pg_restore --list`, atomic `mv`; failures/interrupts leave no partial archive and preserve existing targets); the in-cluster CronJob uses `kubernetes/base/scripts/backup-database-cluster.sh` with 14-day post-publication retention. Restores MUST run atomically with `pg_restore --single-transaction --exit-on-error --clean --if-exists --no-owner --no-privileges --role=flowboard_app` via `kubernetes/scripts/restore-database.sh` (refuses while backend replicas/pods run, verifies the archive, writes a safety backup, and checks app-role access) (`BL-25`, `BL-33`). Legacy single-role credential transition and rollback are documented in `KUBERNETES.md`.
- **Wave 4 Internet, M2M & Multi-Tenant Architecture Seams (`BL-42`, `BL-27`, `BL-43`, `BL-44`):**
  1. **Edge (`BL-42`):** The [public ingress overlay](../KUBERNETES.md#public-ingress-overlay) restricts frontend TCP/3000 to the controller namespace. It requires controller-enforced TLS 1.3, HSTS, redirects and edge 429s. Compose trusts one Nginx hop and staging trusts two fixed hops. The [global guard](../backend/src/common/throttler.guard.ts) shares in-memory read and write budgets per Express client IP across handlers, exempting only live and ready probes. Guard rejections precede interceptors, so BL-24 middleware correlates 429s and derives the sanitized error code from status. Staging verification and BL-27 remain launch gates.
  2. **AuthN/AuthZ (`BL-27`):** Global default-deny NestJS `APP_GUARD` injecting `RequestPrincipal` (`actorId`, `actorType: 'human' | 'service'`, `roles`, `scopes`, `workspaceId`), OIDC PKCE human sessions (`HttpOnly; Secure; SameSite=Lax` + CSRF), and `@Public()` limited strictly to health/auth handshakes.
  3. **Server-to-Server M2M (`BL-43`):** Hashed scoped `fb_live_...` service tokens (`Authorization: Bearer`) + OpenAPI 3.1 `securitySchemes` + `expectedVersion` / `If-Match` concurrency contracts.
  4. **Multi-Workspace / ERP Isolation (`BL-44`):** `tenants` → `workspaces` (`projects`), composite `(workspace_id, id)` foreign keys across states/assignees/tasks, and PostgreSQL `FORCE ROW LEVEL SECURITY` bound to `SET LOCAL app.workspace_id` under a non-superuser DB role (`BL-25`).

---

## 6. Verification & Testing Pyramid

| Layer                            | Runner & Location                                       | Current Baseline                                                                          | Remaining expansion                                                                                                                                       |
| -------------------------------- | ------------------------------------------------------- | ----------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Roadmap & contract governance    | `node scripts/check-roadmap.mjs` (`make check-roadmap`) | ID/table/DAG/priority integrity, 100% audit coverage, cross-document references, and `DONE` merge SHAs (`make check-roadmap`); facts, link, and release-tag drift (`make docs-check`)              | Full-repo lint and format gates                                                                                                                            |
| OpenAPI 3.1 contract             | `make openapi-check`                                    | 20 operations, schema and frontend parity, nested response projection                     | Keep route coverage in sync as the API grows                                                                                                               |
| Backend unit                     | Jest (`backend/test/*.spec.ts`)                         | current inventory in [`FACTS.md`](FACTS.md): mocked-repository `TasksService`, `StatesService`, `AssigneesService`, `DatabaseExceptionFilter`, health, app configuration, fresh-baseline DDL | Kept fast for pure validation/domain unit logic                                                                                                               |
| Backend HTTP + PG 19 integration | Jest (`backend/test/integration/*.spec.ts`)             | current inventory in [`FACTS.md`](FACTS.md), on a disposable `flowboard_it_*` PG 19 database (`BL-09` harness; `BL-29` relation persistence, overlapping `READ COMMITTED` partial `PATCH`/archive/restore, and concurrent `PATCH`/`DELETE` proofs; `BL-37` 20-route resource matrix across health ×3, states ×5, tasks ×8, assignees ×4; `BL-11` literal `%`/`_`/`\` search, strict `archived` query `400`s, and `200` archive/restore; `BL-30` malformed/null-payload `400` + unchanged-row matrix across tasks, states, and assignees, covering blank filters, strict calendar `dueDate`, blank/non-integer `targetIndex`, archived-task `PATCH`, and UUID v1–v8 plus nil/max parity) (`BL-09`, `BL-29`, `BL-30`, `BL-37`, `AUD-08`, `AUD-25`, `AUD-35`) | Keep route coverage in sync as the API grows                                                                                                |
| Frontend unit & component        | Vitest + RTL (`frontend/src/**/*.spec.{ts,tsx}`)        | current inventory in [`FACTS.md`](FACTS.md) (filters, DnD, hooks, `TaskForm`, `Toast`, `TaskCard`, archive, overdue, sensors)                                | **`BL-16`**, **`BL-19`** add modal focus-trap and manager specs                                                            |
| Browser E2E                      | Playwright Chromium (`frontend/e2e/*.spec.ts`)          | current inventory in [`FACTS.md`](FACTS.md) (stubbed HTTP; `PLAYWRIGHT_PORT` isolation) | **`BL-19`** adds task CRUD, archive, and manager flows |
| Full-stack container smoke       | `kubernetes/scripts/smoke-test.sh`                      | `BL-38` CI `compose-smoke` job: the same 6 live checks against read-only, capability-dropped Compose containers on every PR, plus runtime-hardening, least-privilege role assertions and in-flight `SIGTERM`-drain assertions (`AUD-44`) | Live-cluster restore drills run separately per `KUBERNETES.md`. |
| Manifest & disaster-recovery tooling | `kubernetes/scripts/validate-manifests.sh`, `kubernetes/scripts/test-backup-scripts.sh`, `kubernetes/scripts/verify-disaster-recovery.sh` | `BL-25` static validation of rendered Kustomize manifests (Restricted PSS, NetworkPolicies, backup CronJob/PVC, separated roles, digest pins), atomic backup failure/interruption/truncation/existing-target/retention tests, and a disposable Docker/PostgreSQL 19 role + backup + restore + rollback drill (also run in CI) | Live-cluster restore drills and off-node export rehearsals per `KUBERNETES.md` |

### Running the PostgreSQL 19 integration harness (`BL-09`)

The suite never touches a named database: `backend/test/integration/support/` creates a unique `flowboard_it_<timestamp>_<pid>_<random>` database on a disposable server, migrates/reverts it, boots `AppModule` (`/api` prefix + production `ValidationPipe`) against it, and drops it in `afterAll` — only when this suite created it. `assertDisposableDatabaseName()` refuses every other name, and the default `npm test` excludes `test/integration/` entirely.

```bash
# Disposable PostgreSQL 19 on the worktree's reserved slot (port = 5432 + 100×slot; slot 1–4 → 5532–5832)
COMPOSE_PROJECT_NAME=flowboard-<slug>-slot<N> DB_EXPOSE_PORT=<port> \
  DB_PASSWORD=<disposable-app-password> \
  DB_ADMIN_PASSWORD=<disposable-admin-password> \
  docker compose --env-file .env.example up -d database
# The harness needs a CREATEDB/superuser admin connection only to CREATE/DROP its
# disposable flowboard_it_* database. The BL-25 application role is intentionally
# NOSUPERUSER NOCREATEDB, so use the bootstrap admin role here (and the same
# passwords exported above when starting the database).
cd backend && INTEGRATION_DB_HOST=127.0.0.1 INTEGRATION_DB_PORT=<port> \
  INTEGRATION_DB_USER=flowboard_admin \
  INTEGRATION_DB_PASSWORD=<disposable-admin-password> \
  INTEGRATION_DB_ADMIN_DB=flowboard npm run test:integration
# Teardown: re-export the same COMPOSE_PROJECT_NAME/DB_EXPOSE_PORT and credentials, then
# docker compose --env-file .env.example down -v
```

Env contract: `INTEGRATION_DB_HOST/USER/PASSWORD` are required (the suite fails fast otherwise), `INTEGRATION_DB_PORT` defaults to `5432`, `INTEGRATION_DB_ADMIN_DB` (the admin connection used only to create/drop) defaults to `postgres`. `setup-env.ts` forces `DB_SSL=false` and points every `DB_*` variable at the disposable database, so no host environment can leak in. The harness reuses the production entity/migration registries **by reference**, so every migration future slices register (`BL-07`+) is exercised automatically; CI runs the suite in the dedicated `backend-integration` job against a `postgres:19-alpine` service.
