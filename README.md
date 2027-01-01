# Flowboard

Flowboard is a compact, production-shaped Kanban work-management application. It supports persistent drag-and-drop ordering, configurable workflow columns, assignees, combined URL filters, soft archiving, permanent deletion, and light/dark themes across desktop, tablet, palmbook, and mobile screens.

## Contributing in parallel

Read the [evidence register](docs/AUDIT_REPORT.md) and [wave delivery plan](docs/ROADMAP_BACKLOG.md) before selecting work. The [worktree workflow](docs/WORKTREE_WORKFLOW.md) defines the 4 concurrent tracks (`WS-1`–`WS-4`), two-tier review lifecycle, isolated runtime slots, and mandatory independent review. [AGENTS.md](AGENTS.md) lists non-negotiable architectural invariants.

**State of this snapshot.** Waves 0–1 are delivered — see the `Delivered` table in [`docs/ROADMAP_BACKLOG.md`](docs/ROADMAP_BACKLOG.md) — so partial `PATCH` edits, ordering and locking, keyboard drag, drop-lane geometry, and mobile control labels now behave as the product rules below describe. What is still open sits in that file's Wave 2–4 tables and includes: no server-side archive pagination, no live multi-client sync, and no scoped M2M API tokens or multi-workspace isolation — human OIDC session sign-in (`BL-49`, `AUD-29`) is delivered but opt-in through `AUTH_MODE=enforced`. Current size, test and release facts are generated in [`docs/FACTS.md`](docs/FACTS.md).

## Quick start

Use Docker Engine with Compose v2 or newer. Sign-in is opt-in: the default `AUTH_MODE=disabled_trusted_lan` serves the board to anyone who can reach the port, and the default frontend port is published on all interfaces unless bound to loopback. Use only localhost or a firewalled trusted LAN unless `AUTH_MODE=enforced` is configured against an OIDC provider **and** Wave 4's **Public-Internet Launch Gate** (`BL-42` + `BL-27`) is completed — the delivered sign-in slices (`BL-48`, `BL-49`) are not the whole gate. The `1.0.6` release images carry the auth code, so the pinned tags honour `AUTH_MODE=enforced`.

**Fresh installs only (`BL-33`):** no legacy `kanban`-era installation is supported — there are no `kanban-data` volumes, `kanban` / `kanban_app` databases, or PostgreSQL 17 data directories to upgrade. Wipe disposable state (`docker compose down -v`, or delete the StatefulSet PVCs) and let the committed migrations build a clean schema (`AUD-28`, `AUD-38`).

For a fresh local evaluation, use a throwaway development image tag and bind the frontend to loopback:

```bash
test -e .env || install -m 600 .env.example .env
export IMAGE_TAG=dev-local FRONTEND_PORT=127.0.0.1:3000
docker compose up --build
```

Open <http://localhost:3000>. Direct backend endpoints run on <http://localhost:8080/api>, with health at <http://localhost:8080/api/health>. The Compose stack runs the backend in production mode, so the OpenAPI 3.1 document (<http://localhost:8080/api/docs-json>) and Swagger UI (<http://localhost:3000/api/docs>, including its `/api/docs/*.{js,css}` assets) return `404` by default (`BL-13`); export `ENABLE_SWAGGER=true` before `docker compose up --build` to serve both through the same-origin Nginx proxy (`BL-06`), and the backend URL also works directly. When `AUTH_MODE=enforced`, those documentation routes require a signed-in session and answer `401` to anonymous clients (`BL-53`).

The backend waits for PostgreSQL readiness, runs committed TypeORM migrations, and starts listening on `:8080`. The initial migration seeds the four starter columns: `ToDo`, `In Progress`, `Testing`, and `Done`.

Stop the stack with `docker compose down`. The named `flowboard-data` volume preserves data across restarts; pass `docker compose down -v` only when intentionally wiping disposable local data.

## Kubernetes / local LAN

A security-hardened Kustomize deployment (`pod-security.kubernetes.io/enforce: restricted` + default-deny `NetworkPolicies`) is provided for the local kubeadm cluster. Its LAN overlay exposes only the Nginx frontend at `http://10.15.10.4:30080`, keeping NestJS and PostgreSQL internal. Base and LAN overlays keep `AUTH_MODE=disabled_trusted_lan` with DNS and database egress only. The public-ingress overlay enforces OIDC sessions with `AUTH_MODE=enforced`, `PUBLIC_INTERNET_MODE=true` and `AUTH_COOKIE_SECURE=true`, reads `OIDC_CLIENT_SECRET` from the optional external `flowboard-oidc` Secret, and includes the `oidc-egress` component that allows backend TCP/443 to public addresses (any public address, with private and cluster ranges excluded; DNS stays in the shared DNS policy) (`BL-53`). The pinned `1.0.6` images carry the auth code, but public exposure stays gated on the `BL-42`/`BL-27` live evidence and human sign-off.

See [`KUBERNETES.md`](KUBERNETES.md) for image building/import, Secret creation, dry-run validation, firewall rules, external smoke testing, and atomic backup/restore instructions.

## Architecture

```text
Browser :3000 (or K8s LAN NodePort :30080)
  └─ Nginx (static React 19 SPA + /api reverse proxy)
       └─ NestJS 12.8.0 :8080
            └─ TypeORM 1.1 migrations & transactional services
                 └─ PostgreSQL 19 :5432 (named volume / 10Gi RWO PVC)
```

- **Frontend:** React 19.3, TypeScript 7.1, Vite 8.4.6, TanStack Query 5, `@dnd-kit`, React Router 7, and plain semantic CSS. Server state is cached centrally; drag moves project optimistically without double-displacement and roll back cleanly on failure.
- **Backend:** NestJS REST API with strict `ValidationPipe` DTO whitelisting, OpenAPI/Swagger, Helmet, explicit `CORS_ORIGINS`, correlated `X-Request-Id` single-line JSON request logs (`BL-24`), and transactional TypeORM persistence.
- **Database:** PostgreSQL 19 UUID entities managed exclusively via committed migrations (`synchronize: false`). Active task and workflow column ordering uses contiguous `0`-based integers.
- **Production UI:** Multi-stage Node 26 build into `nginx-unprivileged:1.29-alpine`, serving static SPA routes and proxying `/api/*` same-origin to `backend:8080`.

## Product behavior and rules

- A task belongs to one workflow state and at most one assignee (`Unassigned` is SQL `NULL`).
- Card drag-and-drop reorders within a column and moves across columns. A board-level `DragOverlay` tracks the pointer while one translucent `.drag-placeholder` renders at the projected destination (`dropAnimation={null}`). The exact displayed slot persists across query cancellation, HTTP save, and refetch; failed saves roll back order and notify via toast.
- Releases outside columns or pressing `Escape` cancel without saving. Drag handles support mouse, touch, and keyboard (`Space`/`Enter` to pick up or drop, `ArrowUp`/`ArrowDown` within a column, `ArrowLeft`/`ArrowRight` across columns including empty columns), respecting `prefers-reduced-motion`.
- `dragSnapshot` freezes board layout mid-drag; if canonical task order changed concurrently, the drop cancels safely. Active URL filters (`q`, `state`, `assignee`, `priority`, combined with AND semantics) pause dragging so partial-list drops never corrupt full-column ordering.
- `Done` is seeded with `isCompletionState: true` so completed work does not show overdue badges; overdue checks use viewer-local calendar dates (`isTaskOverdue`). Marking other columns as completion columns is still open (`BL-10`).
- Deleting a state with active tasks requires `moveTasksToStateId` (`409` if omitted) and atomically migrates active and archived tasks. Empty states with archived tasks migrate archived rows deterministically to the first remaining state. The final remaining state cannot be deleted (`409`).
- Deleting an assignee sets `tasks.assignee_id = NULL` without deleting tasks.
- Archiving sets `archivedAt` and removes the card from the active board; restoring appends it to its column (or the first available column). Permanent delete returns `204 No Content`.

## Configuration

Copy `.env.example` to `.env` (never commit `.env`). Compose recognizes:

| Variable           | Default in Compose             | Purpose                                                                 |
| ------------------ | ------------------------------ | ----------------------------------------------------------------------- |
| `DB_ADMIN_USER`    | `flowboard_admin`              | PostgreSQL bootstrap superuser (init/backup/restore only; `BL-25`)      |
| `DB_ADMIN_PASSWORD` | `flowboard_admin_local_password` | Bootstrap admin password (change outside throwaway local dev)          |
| `DB_NAME`          | `flowboard`                    | PostgreSQL database                                                     |
| `DB_USER`          | `flowboard_app`                | Least-privilege application role (backend + migrations)                 |
| `DB_PASSWORD`      | `flowboard_local_password`     | Application role password (change outside throwaway local dev)          |
| `DB_EXPOSE_PORT`   | `5432`                         | Host PostgreSQL port                                                    |
| `BACKEND_PORT`     | `8080`                         | Host backend port                                                       |
| `FRONTEND_PORT`    | `3000`                         | Host frontend port (use `127.0.0.1:3000` or slot ports locally)         |
| `CORS_ORIGINS`     | `http://localhost:3000`        | Comma-separated exact allowed browser origins                           |
| `IMAGE_PREFIX`     | `localhost/digitanalogik`      | Application container image prefix                                      |
| `IMAGE_TAG`        | `1.0.6`                        | Immutable release tag (override with `dev-*` for local builds)          |

On a fresh `flowboard-data` volume, Compose runs `kubernetes/base/scripts/init-database-roles.sh` once to create `DB_USER` (`flowboard_app`) with `NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS` and grant it only `CONNECT` plus `USAGE, CREATE` on schema `public`. Existing volumes keep their current role and password (`DB_USER`/`DB_PASSWORD` remain compatible); see the credential transition and rollback procedure in [`KUBERNETES.md`](KUBERNETES.md#credential-transition-for-existing-installations).

### Database TLS

[`backend/src/database/data-source.ts`](backend/src/database/data-source.ts) derives one TLS posture for every process that opens a database connection — the NestJS runtime, `npm run migration:run`, and the TypeORM CLI:

| Variable                     | Default | Effect                                                                                                                        |
| ---------------------------- | ------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `DB_SSL`                     | unset   | Only the literal `true` enables TLS; unset or any other value keeps the plain-socket connection                                |
| `DB_SSL_CA`                  | unset   | Path to a PEM trust anchor, read once at startup; a missing file aborts startup with an `ENOENT` error naming the path        |
| `DB_SSL_REJECT_UNAUTHORIZED` | `true`  | Only the literal `false` disables certificate verification. It is a local self-signed testing opt-out and is ignored unless `DB_SSL=true` |

| Environment                                            | Resolved TLS options                                |
| ------------------------------------------------------ | --------------------------------------------------- |
| `DB_SSL` unset or `false`                              | `false` — plain socket (unchanged default)          |
| `DB_SSL=true`                                          | `{ rejectUnauthorized: true }` — untrusted servers fail |
| `DB_SSL=true` + `DB_SSL_CA=<path>`                     | `{ ca, rejectUnauthorized: true }`                  |
| `DB_SSL=true` + `DB_SSL_REJECT_UNAUTHORIZED=false`     | `{ rejectUnauthorized: false }` — local testing only |

Compose leaves `DB_SSL` unset and the Kubernetes ConfigMap sets `DB_SSL=false`, so both keep plain sockets inside their loopback or NetworkPolicy boundary; see [`KUBERNETES.md`](KUBERNETES.md#database-tls-posture) before enabling TLS on a shared deployment.

## Local development

Use Node.js **26** and npm for parity with Dockerfiles and CI. Both packages pin ESLint 10.17.0 and Prettier 3.10.3. TypeScript 7.1.2 provides `tsc`; the `typescript` npm alias provides TypeScript 6.0.3 as `tsc6` and its JavaScript API for tooling that still requires it. Start PostgreSQL first:

```bash
test -e .env || install -m 600 .env.example .env
docker compose up -d database
```

### Backend

```bash
cd backend
npm ci
DB_HOST=localhost DB_PORT=5432 DB_NAME=flowboard DB_USER=flowboard_app \
DB_PASSWORD=replace_with_a_local_password npm run migration:run
DB_HOST=localhost DB_PORT=5432 DB_NAME=flowboard DB_USER=flowboard_app \
DB_PASSWORD=replace_with_a_local_password npm run start:dev
```

### Frontend

```bash
cd frontend
npm ci
npm run dev
```

Open <http://localhost:3000> (Vite proxies `/api` to `http://localhost:8080`).

## Builds and verification

From the repository root, run `make install` and `make verify` (`make check-roadmap` for register integrity, `make docs-check` for generated facts and documentation drift, `make test-worktree`, Prettier checks, ESLint, the OpenAPI contract check, backend/frontend builds, mocked Jest + Vitest unit/component tests, and sandbox-safe Compose syntax validation). Prettier and ESLint cover source, tests, E2E specs, HTML, configs, and root scripts. CI additionally runs Playwright Chromium E2E tests, Kustomize manifest validation with `kubernetes/scripts/validate-manifests.sh` (Restricted PSS, NetworkPolicies, backup CronJob/PVC, separated roles and digest pins) and `kubernetes/scripts/test-backup-scripts.sh`, real PostgreSQL 19 integration tests against a disposable database (`BL-09`), and a real-stack Compose job (`BL-38`) that builds both images, boots the read-only hardened stack with ephemeral credentials, asserts least-privilege database roles, runs `smoke-test.sh`, and verifies that `SIGTERM` drains an in-flight database write.

Run `make openapi-check` or `cd backend && npm run openapi:check` for the same contract check used by `make verify` and backend CI. This builds the backend, fetches `/api/docs-json` from Nest on an ephemeral loopback port, and checks all 20 operations. It compares request and response schemas with the compiled DTOs and [frontend types](frontend/src/types.ts), including optional fields, nullable values, nested objects, and priority literals. Only backend dependencies are required. The check leaves TypeORM disconnected.

For Chromium drag-and-drop and layout verification (HTTP stubbed), use the default port only when it is reserved, or pass the assigned worktree slot:

```bash
cd frontend
npx playwright install chromium
CI=1 npm run test:e2e                         # default port 3000
CI=1 PLAYWRIGHT_PORT=3100 npm run test:e2e   # isolated port 3100
```

`PLAYWRIGHT_PORT` must be a decimal integer from 1 to 65535. Playwright derives its base URL and starts Vite with strict port checking; an explicitly supplied custom port never reuses another server.

For a full containerized stack check on isolated dev tags. The stack runs
read-only with every capability dropped, mirroring the Kubernetes `Restricted`
profile, so `CORS_ORIGINS` must match the URL passed to the smoke test (the
preflight check asserts the exact `Access-Control-Allow-Origin`):

```bash
# Substitute the suffix and ports with your reserved worktree slot (see
# docs/WORKTREE_WORKFLOW.md). Angle-bracket placeholders in that document are
# templates: pasting them into Bash turns them into redirection operators, so
# an assignment can fail while later commands keep running against whatever
# project name happens to be set. The subshell below makes that safe: set -e
# aborts on any failed assignment before the teardown, and the unique suffix
# guarantees this run never names another project.
(
  set -euo pipefail
  SUFFIX="$(date +%Y%m%d%H%M%S)-$$"
  export COMPOSE_PROJECT_NAME="flowboard-bl38-${SUFFIX}"
  export IMAGE_TAG="dev-bl38-${SUFFIX}"
  export FRONTEND_PORT=127.0.0.1:3100 BACKEND_PORT=8180 DB_EXPOSE_PORT=5532
  export CORS_ORIGINS=http://localhost:3100
  export DB_PASSWORD=local_disposable_only
  export DB_ADMIN_PASSWORD=local_disposable_admin_only
  docker compose --env-file .env.example config --quiet
  # Cold starts run TypeORM migrations, so allow well beyond the 30s default.
  docker compose up --build -d --wait --wait-timeout 240
  ./kubernetes/scripts/smoke-test.sh http://localhost:3100
  # Only reachable after every command above succeeded.
  docker compose down --volumes
)
```

Back up and restore with the verified atomic scripts (see [`KUBERNETES.md`](KUBERNETES.md) for the full disaster-recovery runbook, role transition and off-node retention policy):

```bash
./kubernetes/scripts/backup-database.sh ./flowboard-backup.dump
# Stop writers first, then restore atomically as the application role:
./kubernetes/scripts/restore-database.sh ./flowboard-backup.dump --confirm
```

## REST API summary

- `GET /api/health`, `GET /api/health/live`, `GET /api/health/ready`
- `GET|POST /api/states`, `PATCH /api/states/reorder`, `PATCH|DELETE /api/states/:id`
- `GET|POST /api/assignees`, `PATCH|DELETE /api/assignees/:id`
- `GET|POST /api/tasks`, `GET|PATCH|DELETE /api/tasks/:id`
- `PATCH /api/tasks/:id/move`
- `POST /api/tasks/:id/archive`, `POST /api/tasks/:id/restore`

Every response carries an `X-Request-Id` (an inbound value is reused when valid, otherwise a UUID is generated). Server logs emit one single-line JSON `http_request` record per request with `method`, query-free `path`, `status`, `durationMs`, `requestId`, a sanitized `errorCode`, and a reserved `actorId`; request bodies, query strings, and `Authorization`/cookie/secret headers are never logged (`BL-24`).

## Current scope & strategic roadmap

Today (`1.0.6`), Flowboard operates as a **single trusted-LAN workspace** by default — OIDC session sign-in is opt-in via `AUTH_MODE=enforced` — without server-paginated archives or live multi-client push. Current size, test and release facts are generated in [`docs/FACTS.md`](docs/FACTS.md); the [delivery roadmap](docs/ROADMAP_BACKLOG.md) stages what is left:

1. **Waves 0–1 (delivered):** verification harnesses (`BL-35`, `BL-38`, `BL-09`, `BL-39`), PostgreSQL partial-`PATCH` and ordering integrity (`BL-29`, `BL-07`), keyboard/drop-lane stability (`BL-31`, `BL-40`), and the fresh-install clean slate (`BL-33`).
2. **Waves 2–3 (delivered except the coverage tail):** modal focus trapping and confirm dialogs (`BL-16`), configurable completion columns (`BL-10`), scale benchmarks and cardinality limits (`BL-22`), viewport-locked columns (`BL-41`), and the lazy manager query and deletion-impact counts (`BL-17`) are delivered; what remains is the manager RTL/E2E coverage expansion (`BL-19`) and paginated archives plus 500+ task DOM optimization (`BL-21`, still waiting on a split).
3. **Wave 4 (Public-Internet, M2M & Platform Horizon):** live ingress evidence for the delivered staging overlay (`BL-42`), OIDC/session AuthN + default-deny RBAC (`BL-27`, delivered as child slices `BL-48` and `BL-49`), scoped server-to-server M2M API tokens over OpenAPI 3.1 (`BL-43`), and a PostgreSQL Row-Level Security multi-workspace seam (`BL-44`) enabling future multi-project task management. Multi-client convergence shipped as measured adaptive polling (`BL-26` via `BL-50`); the optional SSE streaming child was retired by maintainer decision.
