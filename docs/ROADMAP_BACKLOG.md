# Flowboard Roadmap & Development Backlog

> Derived from the full repository audit at commit `77d9006` ([`docs/AUDIT_REPORT.md`](AUDIT_REPORT.md)) and system map ([`docs/KNOWLEDGE_MAP.md`](KNOWLEDGE_MAP.md)).
> Last updated: **2026-12-30**.

---

## Priority & Effort Legend

- **Priority:** `P0` (Blocker / Fix Immediately) · `P1` (High / Next Sprint) · `P2` (Medium / Quality & UX) · `P3` (Roadmap / Strategic)
- **Effort:** `XS` (< 1 hr) · `S` (1–4 hrs) · `M` (0.5–2 days) · `L` (2–5 days) · `XL` (1+ week)

---

## Phase 0 — Stabilize `main` & Establish Quality Gates (P0) — **COMPLETED**

Goal: Restore a 100% green build, lint, test, and Docker image pipeline on `main`, align branding (`Flowboard` / `localhost/digitanalogik`), and prevent regressions with CI before launching parallel workstreams.

| ID | Status | Title | Effort | Audit Ref | Resolution |
| --- | --- | --- | --- | --- | --- |
| **BL-01** | **DONE** | Resolve orphaned frontend files & fix `npm run build` | S | `AUD-01`, `AUD-20` | Removed orphaned broken files (`FilterBar.tsx`, `TaskEditor.tsx`, `useBoardFilters.ts`, `useTaskMutations.ts`); clean decomposition tracked in `BL-18`. |
| **BL-02** | **DONE** | Fix backend ESLint config & clean legacy ignore files | XS | `AUD-02`, `AUD-16` | Migrated to `backend/eslint.config.mjs` covering `src/**/*.ts` & `test/**/*.ts`, removed `--ext` and `.eslintignore` files, resolved all backend lint errors/warnings. |
| **BL-03** | **DONE** | Resolve frontend ESLint warnings | S | `AUD-03`, `AUD-16` | Removed all 13 non-null assertions and fixed `react-hooks/exhaustive-deps` in `Board.tsx`; removed `--ext` flag. |
| **BL-04** | **DONE** | Repo hygiene & coherent Flowboard / `digitanalogik` branding | XS | `AUD-16` | Removed `frontend/test-file.ts`, cleaned `.env.example`, tightened `.env` to `0600`, renamed `kanban-*` packages/DB/volume defaults to `flowboard*`, migrated image registry prefix to `localhost/digitanalogik`. |
| **BL-05** | **DONE** | Add GitHub Actions CI pipeline | S | `AUD-04` | Added `.github/workflows/ci.yml` (backend, frontend + Playwright E2E, Compose & Kustomize validation). |
| **BL-20** | **DONE** | Add root task runner (`Makefile`) | XS | `AUD-21` | Added root `Makefile` (`make verify`, `build`, `lint`, `test`, `format-check`, `e2e`, `validate-infra`). |

---

## Recommended Parallel Workstreams (Ready to Distribute)

With Phase 0 complete, remaining Phase 1 & Phase 2 work cleanly partitions into **4 low-conflict parallel workstreams**:

| Workstream | Owned Paths | Backlog Items |
| --- | --- | --- |
| **WS-1: Backend Correctness & DB Hardening** | `backend/src/**` | `BL-07`, `BL-10` (API), `BL-11`, `BL-12`, `BL-13`, `BL-22`, `BL-23` |
| **WS-2: Backend Integration Test Suite** | `backend/test/**`, `backend/jest*` | `BL-09` (runs against real PostgreSQL; coordinate schema/DTO contracts with WS-1) |
| **WS-3: Frontend UX, A11y & Modularization** | `frontend/src/**`, `frontend/e2e/**` | `BL-08`, `BL-10` (UI), `BL-14`, `BL-15`, `BL-16`, `BL-17`, `BL-18`, `BL-19` |
| **WS-4: Nginx, Docker & Kubernetes Ops** | `frontend/nginx.conf`, `compose.yaml`, `kubernetes/**` | `BL-06`, `BL-25` |

---

## Phase 1 — Backend Correctness, Proxy Fixes & Real Integration Tests (P1)

Goal: Eliminate data-integrity edge cases, reverse-proxy bugs, and silent UI error paths, backed by real PostgreSQL tests.

| ID | Title | Effort | Audit Ref | Scope & Acceptance Criteria |
| --- | --- | --- | --- | --- |
| **BL-06** | Fix Nginx `/api/` regex precedence & static security headers | XS | `AUD-05` | Change `location /api/` to `location ^~ /api/` in `frontend/nginx.conf` so `/api/docs/*` static assets proxy to NestJS instead of 404; preserve security headers on static asset responses. **Done when:** Swagger UI loads cleanly via `http://localhost:3000/api/docs` and static JS/CSS responses include `X-Frame-Options` & `CSP`. |
| **BL-07** | Add transactional row locking for concurrent position updates | M | `AUD-06` | Lock affected `workflow_states` rows (`FOR UPDATE`, ordered deterministically by ID) inside `TasksService` (`create`, `update`, `move`, `archive`, `restore`, `remove`) and wrap `StatesService.create` in a transaction. Verify under concurrent request test. |
| **BL-08** | Add error handling for task Archive & Delete mutations in `Board.tsx` | XS | `AUD-07` | Add `onError` toast handlers to `create`, `update`, `archive`, and `remove` mutations in `Board.tsx` and prevent unhandled rejections in `TaskForm.tsx`. Add unit test covering failed archive/delete. |
| **BL-09** | Add backend HTTP + PostgreSQL integration test suite | M | `AUD-08` | Add Supertest integration tests against a real PostgreSQL instance (local Docker / CI Postgres service) verifying migrations (`run` + `revert`), all REST endpoints, DTO validation (`400`), conflict rules (`409`), `TasksService.update` eager-relation behavior, and `findAll` filters. |
| **BL-10** | Support configuring `isCompletionState` in API and Workflow Manager | S | `AUD-09` | Add optional `isCompletionState?: boolean` to `CreateStateDto` & `UpdateStateDto`, update `api.ts`, and add a completion-state toggle/indicator in `StateManager`. |
| **BL-11** | Escape `ILIKE` wildcards & harden `TaskQueryDto.archived` parsing | XS | `AUD-10`, `AUD-19` | Escape `\`, `%`, `_` with `ESCAPE '\'` in `TasksService.findAll`; reject invalid `archived` query strings instead of coercing to `false`. Add integration tests. |
| **BL-12** | Fix `Task.priority` TypeORM `enumName` & `DB_SSL` config | XS | `AUD-14` | Add `enumName: 'task_priority_enum'` in `entities.ts` to match `InitialSchema`; make `DB_SSL` certificate verification configurable (`DB_SSL_REJECT_UNAUTHORIZED`, defaulting to `true` when SSL is enabled). |
| **BL-13** | Return HTTP `503` on failed health checks & gate Swagger in production | XS | `AUD-13` | Catch DB errors in `HealthController` `/ready` and `/` and throw `ServiceUnavailableException`; add `ENABLE_SWAGGER` env var (default `true` in dev, `false` in production). |

---

## Phase 2 — Frontend UX Polish, Accessibility & Maintainability (P2)

Goal: Fix responsive layout and timezone bugs, upgrade accessibility to WCAG AA modal standards, and simplify `Board.tsx`.

| ID | Title | Effort | Audit Ref | Scope & Acceptance Criteria |
| --- | --- | --- | --- | --- |
| **BL-14** | Fix responsive filter bar wrapping on narrow viewports | XS | `AUD-11` | Allow `.filter-bar` to wrap cleanly below `960px` while staying single-row on desktop; verify visually and in mobile viewport test (`390x844`). |
| **BL-15** | Fix local-timezone overdue due-date calculation | XS | `AUD-12` | Compare `task.dueDate` against local `YYYY-MM-DD` date instead of UTC `toISOString().slice(0, 10)`. Add unit tests covering timezone boundaries. |
| **BL-16** | Upgrade `Modal` accessibility & replace `window.confirm()` | M | `AUD-15` | Implement keyboard focus trap, focus restoration to opener, and `useId()` heading IDs in `Modal.tsx`. Build a reusable `ConfirmDialog` component to replace all `window.confirm()` calls (archive, permanent delete, assignee delete, empty state delete). |
| **BL-17** | Fix `Managers.tsx` UX edge cases | S | `AUD-15`, `AUD-23` | Include archived task count (or backend count) in assignee deletion warning; sync `AssigneeRow`/`StateRow` inputs if server values change; avoid fetching active tasks unnecessarily on `/archive`. |
| **BL-18** | Modularize `Board.tsx` cleanly (post-`BL-01`) | M | `AUD-20` | Extract `useBoardFilters`, `FilterBar`, `useTaskMutations`, and `useBoardDrag` cleanly with full TypeScript strictness and zero regression in Vitest or Playwright suites. |
| **BL-19** | Expand frontend test coverage beyond DnD | M | `AUD-08` | Add RTL tests for `TaskForm` validation, `ArchivePage` restore/delete/search, `StateManager` delete-migration flow, `AssigneeManager`, and `ToastProvider`. Add Playwright happy-path CRUD + Archive E2E tests. |

---

## Phase 3 — Operational Readiness & Scale (P2–P3)

Goal: Prepare Flowboard for larger datasets, safer upgrades, and easier production operations.

| ID | Title | Effort | Audit Ref | Scope & Acceptance Criteria |
| --- | --- | --- | --- | --- |
| **BL-21** | Archive pagination & server-side search | M | `AUD-17`, `AUD-23` | Add cursor or offset pagination (`limit`, `offset`/`cursor`, `total`) to `GET /api/tasks?archived=true` and update `ArchivePage` to query the API with debounced search and pagination controls. |
| **BL-22** | Optimize bulk position updates in `TasksService` & `StatesService` | S | `AUD-17` | Replace per-row `for`-loop `UPDATE` queries in `move()` / `renumber()` / `reorder()` with single-statement bulk `UPDATE ... FROM (VALUES ...)`. |
| **BL-23** | Support query-param fallback for `DELETE /api/states/:id` | XS | `AUD-18` | Accept `moveTasksToStateId` via query parameter (in addition to body) so strict HTTP proxies/clients cannot break state deletion migration. |
| **BL-24** | Structured logging, request IDs & observability | M | `AUD-18` | Add structured JSON logger (e.g. Pino), request correlation IDs, and optional Prometheus `/metrics` endpoint + rate limiting (`@nestjs/throttler`). |
| **BL-25** | Kubernetes operational hardening | M | `AUD-18` | Add automated PostgreSQL backup `CronJob` manifest, document/add an Ingress + TLS overlay template alongside `lan-nodeport`, add `PodDisruptionBudget`, and document migration-Job pattern for horizontal scaling. |

---

## Phase 4 — Strategic Product Roadmap (P3 / Future)

Items intentionally excluded from Flowboard v1.0.x ("Deliberate scope" in `README.md`) to evaluate for v2.0+:

| ID | Capability | Effort | Notes |
| --- | --- | --- | --- |
| **BL-26** | **Real-time multi-user sync** (SSE or WebSockets) | L | Eliminates stale-drag cancellations and manual reloads in the "Shared workspace" by broadcasting board mutations to connected clients. |
| **BL-27** | **Authentication & Access Control** | XL | Required before any internet-facing deployment. Options: reverse-proxy SSO/OIDC (Authelia/Keycloak/OAuth2 Proxy) for LAN, or native JWT/session auth + roles. |
| **BL-28** | **Rich Kanban features** | M–L each | WIP limits per column, task labels/tags, checklists/subtasks, Markdown rendering in descriptions, task activity history/audit trail, keyboard shortcuts (`n` to create, `/` to search), and multi-board/workspace support. |

---

## Open Decisions for the Maintainer

Before launching Phase 1–4 workstreams, confirm:
1. **Release versioning:** Should Phase 0 + Phase 1 fixes target a patch release (`1.0.4`) or minor release (`1.1.0`)?
2. **Auth strategy:** Is Flowboard staying a trusted-LAN / zero-auth workspace (with optional OIDC proxy in front), or is native user authentication planned on the roadmap?
3. **Target Kubernetes deployment:** Should future K8s work keep targeting the single-node `lan-nodeport` (`10.15.10.4:30080`), or also add a TLS Ingress overlay?
