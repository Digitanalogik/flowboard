# Flowboard Full Audit Review

- **Audit Date:** 2026-12-30
- **Audited Revision:** `77d9006` (`main`, labeled `1.0.3`)
- **Post-Audit Status:** Phase 0 blockers (`AUD-01`, `AUD-02`, `AUD-03`, `AUD-04`, and hygiene parts of `AUD-16`/`AUD-21`) were resolved immediately after this audit during pre-workstream housekeeping (see [`docs/ROADMAP_BACKLOG.md`](ROADMAP_BACKLOG.md)). Remaining open findings (`AUD-05`–`AUD-15`, `AUD-17`–`AUD-23`) are tracked for parallel workstreams.
- **Scope:** Full static review of every source, test, config, Docker, and Kubernetes file + live execution of local build, unit test, lint, format, and Docker Compose validation commands.

---

## 1. Executive Summary & Health Scorecard

Flowboard has a **strong, thoughtfully engineered core**: the data model and transactional domain rules are clean, the drag-and-drop projection architecture and Playwright frame-stability tests are unusually rigorous, and the Kubernetes security hardening (Restricted Pod Security, default-deny NetworkPolicies, non-root read-only containers) is well designed.

However, **the repository's `main` branch is currently broken on production build and linting**, primarily due to:
1. Unfinished frontend refactoring left orphaned files that break `tsc` (and therefore Docker/K8s frontend builds).
2. Misconfigured ESLint flat configs introduced in commit `d65d7de` without CI enforcement.
3. Zero CI/CD automation to catch regressions before merge.

| Area | Status | Summary |
| --- | --- | --- |
| Backend Build & Unit Tests | **PASS** (with gaps) | Compiles cleanly; 10/10 mocked unit tests pass; no real DB/HTTP tests |
| Frontend Production Build | **FAIL (BLOCKER)** | Fails `tsc` with 6 errors in 3 orphaned files; breaks Docker/K8s frontend build |
| Frontend Unit/Component Tests | **PASS** | 17/17 Vitest tests pass (ignores orphaned broken files) |
| Backend Lint | **FAIL (BLOCKER)** | 18 parse errors — `eslint.config.js` glob never matches `.ts` files |
| Frontend Lint | **FAIL (BLOCKER)** | 14 warnings fail `--max-warnings 0` |
| Formatting (Prettier) | **PASS** | Both `backend` and `frontend` pass `format:check` |
| Docker Compose Config | **PASS** | `docker compose config` validates cleanly (runtime frontend build blocked by `AUD-01`) |
| Nginx & Reverse Proxy | **NEEDS FIX** | Regex static rule breaks `/api/docs` assets and drops security headers |
| Security & K8s Posture | **STRONG** (single-tenant) | Restricted PSS + NetworkPolicies are solid; deliberate no-auth boundary |
| CI/CD & Repo Hygiene | **FAIL** | No CI pipeline, orphaned files, stray `frontend/test-file.ts` |

---

## 2. Live Verification Results (2026-12-30)

Environment: Linux, Node `v26.13.1`, npm `12.2.3`. Dependencies installed cleanly via `npm ci`.

| Check | Command | Exit Code | Result |
| --- | --- | --- | --- |
| Compose validation | `docker compose config --quiet` | `0` | Pass |
| Backend build | `cd backend && npm run build` | `0` | Pass |
| Backend unit tests | `cd backend && npm test` | `0` | Pass (`2 suites, 10 tests`) |
| Backend lint | `cd backend && npm run lint` | `1` | **Fail** (`18 parse errors` + 2 deprecation/ESM warnings) |
| Backend format | `cd backend && npm run format:check` | `0` | Pass |
| Frontend `tsc` (app) | `cd frontend && npx tsc --noEmit -p tsconfig.app.json` | `2` | **Fail** (`6 errors in 3 orphaned files`) |
| Frontend `tsc` (node) | `cd frontend && npx tsc --noEmit -p tsconfig.node.json` | `0` | Pass |
| Frontend `tsc` (e2e) | `cd frontend && npx tsc --noEmit -p tsconfig.e2e.json` | `0` | Pass |
| Frontend build | `cd frontend && npm run build` | `2` | **Fail** (blocked by `tsc` app errors) |
| Frontend unit tests | `cd frontend && npm test` | `0` | Pass (`3 suites, 17 tests`) |
| Frontend lint | `cd frontend && npm run lint` | `1` | **Fail** (`14 warnings` vs `--max-warnings 0`) |
| Frontend format | `cd frontend && npm run format:check` | `0` | Pass |

*Note: Live PostgreSQL integration, Docker image runtime, Playwright browser execution, and live Kubernetes cluster apply were not executed during this static/local audit.*

---

## 3. Detailed Audit Findings

### Critical / Blockers

#### `AUD-01` — Frontend production build is broken by orphaned refactored files
- **Files:**
  - [`frontend/src/components/FilterBar.tsx`](../frontend/src/components/FilterBar.tsx#L2-L3)
  - [`frontend/src/hooks/useBoardFilters.ts`](../frontend/src/hooks/useBoardFilters.ts#L2)
  - [`frontend/src/components/TaskEditor.tsx`](../frontend/src/components/TaskEditor.tsx#L55-L56)
  - [`frontend/src/hooks/useTaskMutations.ts`](../frontend/src/hooks/useTaskMutations.ts#L59-L67)
- **Root cause:** Commits `416f171` and `c2fd092` extracted filter and editor modules from `Board.tsx`, but subsequent UX commits (`4ae5c2a`–`4cb0f0f`) replaced `Board.tsx`, `filterTasks.ts`, and `types.ts` with inline logic and removed `filtersActive` and `PRIORITIES`, leaving those 4 files unreferenced in `src/`.
- **Impact:** `npm run build` fails with 6 TypeScript errors (`TS2305`, `TS2724`, `TS7006`, `TS2322`). Because `frontend/Dockerfile` executes `npm run build`, **Docker and Kubernetes frontend image builds fail on `main`**. Additionally, `useTaskMutations.ts` still uses the pre-1.0.3 full-payload `inputFromTask` assignment patch instead of `{ assigneeId }`.
- **Recommendation:** Decide whether to (a) complete the extraction cleanly and wire `Board.tsx` to them (keeping assignment-only patches and async signatures), or (b) delete the 4 orphaned files immediately to restore green builds and re-extract deliberately later.

#### `AUD-02` — Backend ESLint configuration is broken (18 parse errors)
- **Files:** [`backend/eslint.config.js`](../backend/eslint.config.js#L6), [`backend/package.json`](../backend/package.json#L13-L14), [`backend/.eslintignore`](../backend/.eslintignore)
- **Root cause:**
  1. `files: ['src/**/*.{ts}']` uses single-item brace syntax `{ts}`, which does not expand as a glob pattern — the TypeScript parser block never matches `.ts` files, causing ESLint's default JS parser to crash on every NestJS decorator (`Unexpected character '@'`).
  2. `backend/eslint.config.js` uses ESM `import` while `backend/package.json` lacks `"type": "module"` (or `.mjs` extension), causing a Node reparse warning.
  3. `package.json` passes legacy `--ext .ts`, and `.eslintignore` files trigger ESLint deprecation warnings.
  4. `backend/test/` is not covered by ESLint.
- **Recommendation:** Rename to `eslint.config.mjs` (or use CommonJS), fix glob to `files: ['src/**/*.ts', 'test/**/*.ts']`, remove `--ext` flags and `.eslintignore` files, and verify `npm run lint` passes cleanly.

#### `AUD-03` — Frontend ESLint fails with 14 warnings against `--max-warnings 0`
- **Files:** [`frontend/src/dragAndDrop.ts`](../frontend/src/dragAndDrop.ts#L75-L76), [`frontend/src/dragSensors.ts`](../frontend/src/dragSensors.ts#L97-L108), [`frontend/src/main.tsx`](../frontend/src/main.tsx#L12), [`frontend/src/pages/Board.drag.spec.tsx`](../frontend/src/pages/Board.drag.spec.tsx#L191-L194), [`frontend/src/pages/Board.tsx`](../frontend/src/pages/Board.tsx#L93-L620), [`frontend/eslint.config.js`](../frontend/eslint.config.js)
- **Root cause:** 13 `@typescript-eslint/no-non-null-assertion` warnings plus 1 `react-hooks/exhaustive-deps` warning (`Board.tsx:93`, where `filters` object is recreated on each render). Also uses deprecated `.eslintignore` and legacy `--ext .ts,.tsx`, and omits `e2e/` from linting.
- **Recommendation:** Replace non-null assertions with proper narrowing/guards, memoize `filters` (or pass individual primitive fields cleanly), remove `.eslintignore` and `--ext`, and align ESLint/Prettier major versions with `backend/`.

#### `AUD-04` — No CI/CD pipeline exists
- **Location:** Missing `.github/workflows/`
- **Impact:** Broken builds (`AUD-01`), broken lints (`AUD-02`, `AUD-03`), and accidental scratch files (`frontend/test-file.ts`) merged directly onto `main` without automated checks.
- **Recommendation:** Add a GitHub Actions workflow running backend build/lint/format/test, frontend build/lint/format/test/Playwright E2E, and `docker compose config` + Kustomize validation on every push and PR.

---

### High Severity

#### `AUD-05` — Nginx regex static-asset rule hijacks `/api/docs/*` and strips security headers
- **File:** [`frontend/nginx.conf`](../frontend/nginx.conf#L16-L37)
- **Root cause:**
  1. In Nginx location matching, regex locations (`location ~* \.(?:js|css|...)$`) take precedence over standard prefix locations (`location /api/`). Requests to `/api/docs/swagger-ui-bundle.js` or `/api/docs/swagger-ui.css` match the static regex block instead of `proxy_pass` and return **404**.
  2. Nginx's `add_header` inheritance rule dictates that adding any `add_header` inside a `location` block (`Cache-Control`, `X-Content-Type-Options`) **suppresses all parent `server`-level `add_header` directives** (`X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`, `CSP`) for static asset responses.
- **Recommendation:** Change `location /api/` to `location ^~ /api/` so API paths never fall through to regex static rules, and include security headers consistently (or via shared snippet/include) in the static asset block.

#### `AUD-06` — Race conditions in position calculations (no row/advisory locking)
- **Files:** [`backend/src/tasks/tasks.service.ts`](../backend/src/tasks/tasks.service.ts#L85-L270), [`backend/src/states/states.service.ts`](../backend/src/states/states.service.ts#L31-L141)
- **Root cause:**
  1. `StatesService.create()` computes `position = await this.states.count()` outside any transaction.
  2. `TasksService.create/update/move/archive/restore/remove` and `StatesService.reorder/remove` run under PostgreSQL's default `READ COMMITTED` isolation without `SELECT ... FOR UPDATE`, advisory locks, or a unique partial index on `(state_id, position) WHERE archived_at IS NULL`.
- **Impact:** Because Flowboard is marketed as a "Shared workspace", two users moving or creating tasks in the same column simultaneously can produce duplicate `position` values or inconsistent ordering.
- **Recommendation:** Lock the affected `workflow_states` row(s) with `FOR UPDATE` (in deterministic ID order to avoid deadlocks) inside every position-mutating transaction, wrap `StatesService.create` in a transaction, and consider a deferrable unique index or deterministic tie-breaking.

#### `AUD-07` — Unhandled promise rejections & silent failures on Archive / Delete in `Board.tsx`
- **Files:** [`frontend/src/pages/Board.tsx`](../frontend/src/pages/Board.tsx#L198-L234), [`frontend/src/components/TaskForm.tsx`](../frontend/src/components/TaskForm.tsx#L142-L155)
- **Root cause:** In `Board.tsx`, the `archive` and `remove` mutations define `onSuccess` but **no `onError`**. In `TaskForm.tsx`, the Archive and Delete buttons call `onArchive?.()` and `onDelete?.()` directly inside `onClick` without `try/catch`.
- **Impact:** If archiving or permanently deleting a task fails (network drop, 500, concurrent delete `404`), the user sees no toast and no inline error, and the browser logs an unhandled Promise rejection.
- **Recommendation:** Add `onError` toast handlers to `create`, `update`, `archive`, and `remove` (or handle caught errors in `TaskForm` inline alert + toast).

#### `AUD-08` — Zero real database or HTTP integration tests
- **Files:** [`backend/test/tasks.service.spec.ts`](../backend/test/tasks.service.spec.ts), [`backend/test/management.service.spec.ts`](../backend/test/management.service.spec.ts), [`frontend/e2e/board.spec.ts`](../frontend/e2e/board.spec.ts)
- **Root cause:** All 10 backend tests use in-memory `MemoryRepository` / `jest.fn()` doubles; Playwright E2E stubs all `/api/**` routes. There are no tests covering TypeORM SQL queries (`TasksService.findAll` QueryBuilder, migrations up/down, PostgreSQL `23505` unique index conflicts, FK cascades), NestJS `ValidationPipe`/`ParseUUIDPipe`/HTTP status codes, or `TasksService.update`.
- **Recommendation:** Add a NestJS + Supertest + real PostgreSQL integration test suite (using Docker/Testcontainers or CI Postgres service) that runs migrations, exercises all REST endpoints, and verifies DB constraints.

#### `AUD-09` — `isCompletionState` cannot be configured after initial seed
- **Files:** [`backend/src/states/states.dto.ts`](../backend/src/states/states.dto.ts), [`backend/src/states/states.service.ts`](../backend/src/states/states.service.ts#L31-L56), [`frontend/src/components/Managers.tsx`](../frontend/src/components/Managers.tsx#L163-L340)
- **Root cause:** Only the initial migration sets `is_completion_state = true` on `Done`. `CreateStateDto` and `UpdateStateDto` do not expose `isCompletionState`, and `StateManager` provides no toggle.
- **Impact:** If a user deletes `Done` (which the app permits) or adds a second terminal column (e.g., `Released` / `Cancelled`), there is no way to mark any column as a completion state; tasks in terminal columns will permanently show as overdue.
- **Recommendation:** Expose optional `isCompletionState?: boolean` in `CreateStateDto` and `UpdateStateDto` and add a clean toggle/badge in `StateManager`.

---

### Medium Severity

#### `AUD-10` — Unescaped SQL `ILIKE` wildcards in task search
- **File:** [`backend/src/tasks/tasks.service.ts`](../backend/src/tasks/tasks.service.ts#L60-L68)
- **Detail:** `query.search` is interpolated as `` `%${query.search.trim()}%` `` without escaping `%`, `_`, or `\`. Searching for `%` or `_` matches arbitrary records instead of literal characters.
- **Recommendation:** Escape `\`, `%`, and `_` and specify `ESCAPE '\'` in the `ILIKE` clause.

#### `AUD-11` — Filter bar overflows horizontally on narrow/mobile viewports
- **File:** [`frontend/src/styles.css`](../frontend/src/styles.css#L212-L219) and [`frontend/src/styles.css`](../frontend/src/styles.css#L868-L878)
- **Detail:** Commit `77d9006` changed `.filter-bar` to `flex-wrap: nowrap`, while the `@media (max-width: 820px)` block still sets `.search-field { flex: 1 1 100%; }`. On viewports narrower than ~950px, the filter bar cannot wrap and overflows horizontally.
- **Recommendation:** Keep single-row `nowrap` only on wide viewports (e.g., `min-width: 960px` or allow `flex-wrap: wrap` under `@media (max-width: 960px)`).

#### `AUD-12` — Timezone bug in overdue due-date calculation
- **File:** [`frontend/src/components/TaskCard.tsx`](../frontend/src/components/TaskCard.tsx#L36-L40) and [`L115`](../frontend/src/components/TaskCard.tsx#L115)
- **Detail:** Overdue compares `task.dueDate` (`YYYY-MM-DD`) against UTC `new Date().toISOString().slice(0, 10)`, whereas display formats `new Date(`${task.dueDate}T00:00:00`).toLocaleDateString()` in the user's local timezone. Users in non-UTC timezones see wrong overdue badges near midnight.
- **Recommendation:** Compute today's local `YYYY-MM-DD` string using `getFullYear()`, `getMonth() + 1`, `getDate()`.

#### `AUD-13` — Health endpoints return `500` instead of `503`, and Swagger is exposed in production
- **Files:** [`backend/src/health/health.controller.ts`](../backend/src/health/health.controller.ts#L13-L27), [`backend/src/main.ts`](../backend/src/main.ts#L31-L39)
- **Detail:**
  1. When PostgreSQL is unreachable, `this.dataSource.query('SELECT 1')` throws an unhandled DB error returning HTTP `500` instead of a structured `503 Service Unavailable`.
  2. Swagger UI is mounted unconditionally at `/api/docs` even when `NODE_ENV=production` (and Helmet's default CSP `upgrade-insecure-requests` / `script-src` can break Swagger UI over plain HTTP LAN).
- **Recommendation:** Catch DB errors in `/health` and `/health/ready` and throw `ServiceUnavailableException`; gate Swagger behind an env flag (e.g. `ENABLE_SWAGGER=true` in dev, `false` by default in production).

#### `AUD-14` — TypeORM enum name drift & insecure `DB_SSL` default
- **Files:** [`backend/src/database/entities.ts`](../backend/src/database/entities.ts#L76-L77), [`backend/src/database/data-source.ts`](../backend/src/database/data-source.ts#L6-L7)
- **Detail:**
  1. `entities.ts` declares `@Column({ type: 'enum', enum: TaskPriority })` without `enumName: 'task_priority_enum'`. The migration created `"task_priority_enum"`, so any future `typeorm migration:generate` will detect schema drift and try to drop/recreate the enum.
  2. `DB_SSL === 'true'` sets `{ rejectUnauthorized: false }`, disabling TLS certificate verification.
- **Recommendation:** Add `enumName: 'task_priority_enum'` to `Task.priority` and support `DB_SSL_REJECT_UNAUTHORIZED` / CA cert configuration when TLS is enabled.

#### `AUD-15` — Accessibility & UX polish gaps
- **Files:** [`frontend/src/components/Modal.tsx`](../frontend/src/components/Modal.tsx), [`frontend/src/components/Managers.tsx`](../frontend/src/components/Managers.tsx), [`frontend/src/pages/Archive.tsx`](../frontend/src/pages/Archive.tsx), [`frontend/src/components/TaskForm.tsx`](../frontend/src/components/TaskForm.tsx)
- **Detail:**
  1. `Modal.tsx` does not trap Tab focus inside the dialog, does not restore focus to the triggering element on close, and hardcodes `id="modal-title"`.
  2. Destructive confirmations use native `window.confirm()`, which ignores dark mode styling and blocks the JS thread.
  3. `AssigneeManager` delete confirmation counts only active tasks (`tasks.filter(...)`), omitting archived tasks that will also be unassigned.
  4. `AssigneeRow` and `StateRow` initialize `useState` from props without syncing if server data updates externally.

#### `AUD-16` — Repo hygiene, stray files & tooling drift
- **Files:** `frontend/test-file.ts`, `.eslintignore`, `backend/.eslintignore`, `frontend/.eslintignore`, `backend/package.json`, `frontend/package.json`, `.env.example`, local `.env`
- **Detail:**
  1. `frontend/test-file.ts` (`const test = 1;`) is tracked in git.
  2. Three `.eslintignore` files exist despite ESLint v9/v10 flat config ignoring them.
  3. Dependency drift: `backend` uses `eslint ^10.11.0` & `prettier ^3.9.9` while `frontend` uses `eslint ^9.19.0` & `prettier ^3.4.2`.
  4. `.env.example` still includes `http://localhost:5173` in `CORS_ORIGINS` even though Vite was moved to port `3000`.
  5. Local `.env` has `0755` executable mode bits (`-rwxr-xr-x`); should be `0600`.

#### `AUD-17` — Scalability: unpaginated task lists & N+1 update loops
- **Files:** [`backend/src/tasks/tasks.service.ts`](../backend/src/tasks/tasks.service.ts#L168-L176), [`backend/src/tasks/tasks.service.ts`](../backend/src/tasks/tasks.service.ts#L254-L268), [`frontend/src/pages/Archive.tsx`](../frontend/src/pages/Archive.tsx)
- **Detail:**
  1. `GET /api/tasks` (both active and archived) returns the full dataset with no pagination/cursor. As archive grows over months, payload size and client-side filtering degrade.
  2. `move()` and `renumber()` execute one `UPDATE` statement per task inside a `for` loop instead of a single bulk SQL `UPDATE ... FROM (VALUES ...)`.

#### `AUD-18` — Operational & Kubernetes maturity gaps
- **Files:** [`kubernetes/base/*`](../kubernetes/base), [`kubernetes/overlays/lan-nodeport/*`](../kubernetes/overlays/lan-nodeport), [`backend/src/states/states.controller.ts`](../backend/src/states/states.controller.ts#L38-L47)
- **Detail:**
  1. No automated PostgreSQL backup `CronJob` (only manual `backup-database.sh`).
  2. No structured JSON logging, request correlation IDs, or Prometheus `/metrics` endpoint.
  3. LAN overlay hardcodes IP `10.15.10.4` and serves plain HTTP (no TLS/Ingress overlay example).
  4. `DELETE /api/states/:id` accepts `moveTasksToStateId` in the HTTP request body; some HTTP proxies/clients strip bodies on `DELETE` (supporting query parameter fallback or dedicated `POST /api/states/:id/delete` / query param is safer).

---

### Low Severity

#### `AUD-19` — Loose boolean parsing in `TaskQueryDto.archived`
- **File:** [`backend/src/tasks/tasks.dto.ts`](../backend/src/tasks/tasks.dto.ts#L67-L70)
- **Detail:** `@Transform(({ value }) => value === true || value === 'true')` silently coerces `?archived=banana` to `false` instead of rejecting invalid query input with `400`.

#### `AUD-20` — `Board.tsx` is a 629-line monolith
- **File:** [`frontend/src/pages/Board.tsx`](../frontend/src/pages/Board.tsx)
- **Detail:** Combines URL filter state, filter bar markup, DnD state machine, all 6 task mutations, keyboard rollback focus restoration, and modal/form wiring. Completing a clean decomposition (after resolving `AUD-01`) will improve readability and testability.

#### `AUD-21` — Minor documentation drift & missing root convenience scripts
- **Files:** [`README.md`](../README.md), [`CHANGELOG.md`](../CHANGELOG.md), `backend/Dockerfile`, `frontend/Dockerfile`
- **Detail:**
  1. `README.md` specifies Node 22+, while Dockerfiles build on `node:24-alpine` (fine, worth noting explicitly).
  2. `CHANGELOG.md` 1.0.3 verification notes predate commits `d65d7de` and `77d9006` that introduced the lint/build regressions.
  3. No root `Makefile` or workspace `package.json` for one-command `lint`/`test`/`build` across both packages.

#### `AUD-22` — Duplicate assignee names are allowed silently
- **File:** [`backend/src/assignees/assignees.service.ts`](../backend/src/assignees/assignees.service.ts)
- **Detail:** Unlike `workflow_states` (case-insensitive unique name), `assignees` permits identical names. May be intentional for real people sharing a name, or worth adding an optional email/handle or warning.

#### `AUD-23` — Global active-task fetch on Archive route
- **File:** [`frontend/src/App.tsx`](../frontend/src/App.tsx#L39-L42)
- **Detail:** `AppContent` unconditionally queries `['tasks', false]` so manager modals have task counts, even when the user only visits `/archive` and never opens a modal. Enabling the query lazily (or fetching counts from the backend) avoids unnecessary traffic.

---

## 4. Strengths to Preserve

- **Drag-and-drop UX engineering:** Single projected placeholder, zero double-displacement, `dropAnimation={null}`, snapshot isolation during drag, serialized moves, stale-order cancellation, and 20-frame Chromium verification (`frontend/e2e/board.spec.ts`).
- **Domain data safety:** Transactional state deletion with mandatory task migration, safe assignee deletion without cascading task loss, and persistent `isCompletionState` semantics.
- **Kubernetes security baseline:** Restricted Pod Security namespace, default-deny NetworkPolicies with explicit egress/ingress rules, read-only root filesystems, non-root UIDs, dropped Linux capabilities, and hashed ConfigMaps.
- **Clean, dependency-light UI:** Plain CSS variables with full light/dark theme support and `prefers-reduced-motion` compliance.
