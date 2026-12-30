# Flowboard

Flowboard is a compact, production-shaped Kanban work-management application. It supports persistent drag-and-drop ordering, configurable workflow columns, assignees, combined filters, soft archiving, permanent deletion, and light/dark themes in a single shared workspace.

## Contributing in parallel

Read the [evidence register](docs/AUDIT_REPORT.md) and [prioritized roadmap](docs/ROADMAP_BACKLOG.md) before selecting work. The [worktree workflow](docs/WORKTREE_WORKFLOW.md) covers reservations, isolated runtimes and independent review. [AGENTS.md](AGENTS.md) lists the invariants.

**Known limitations at `4a642cb`.** Task edits can retain the old assignee or column despite a successful response. Concurrent creates can duplicate positions. Keyboard drag checks are intermittent. The product rules below describe intended behavior. See BL-29, BL-07 and BL-31 for acceptance tests.

## Quick start

Use Docker Engine with Compose v2 or newer. This workspace has no authentication. The default frontend port is published on all interfaces. Use only a trusted network and disposable data for evaluation.

**Existing installations** using the older `kanban-data` volume or database settings should stop before switching defaults. Preserve the old volume, credentials and verified backup. A new volume can appear to be an empty board. BL-33 tracks a rehearsed upgrade path.

For a fresh local evaluation, use a development image tag and bind the frontend to loopback. Keep the environment exports in the same shell for subsequent Compose commands.

```bash
test -e .env || install -m 600 .env.example .env
export IMAGE_TAG=dev-local FRONTEND_PORT=127.0.0.1:3000
docker compose up --build
```

Open <http://localhost:3000>. The REST API is available at <http://localhost:8080/api>, health at <http://localhost:8080/api/health>, and Swagger UI at <http://localhost:8080/api/docs>.

The backend waits for PostgreSQL health, runs committed TypeORM migrations, and only then starts serving requests. The initial migration idempotently creates the four required columns: `ToDo`, `In Progress`, `Testing`, and `Done`.

Stop the stack with `docker compose down`. The named `flowboard-data` volume preserves all records across ordinary restarts. Use `docker compose down -v` only when you intentionally want a fresh database.

## Kubernetes / local LAN

A security-hardened Kustomize deployment is included for the local kubeadm cluster. Its LAN overlay exposes only the frontend at `http://10.15.10.4:30080`; the API remains behind the same-origin Nginx proxy and PostgreSQL remains internal.

See [`KUBERNETES.md`](KUBERNETES.md) for image import, Secret creation, render/dry-run, deployment, firewall, smoke-test, backup, restore, update and rollback instructions.

## Architecture

```text
Browser :3000
  └─ Nginx (static React app + /api reverse proxy)
       └─ NestJS :8080
            └─ TypeORM migrations/repositories
                 └─ PostgreSQL :5432 (named volume)
```

- **Frontend:** React 19, TypeScript, Vite, TanStack Query, dnd-kit, React Router, and plain maintainable CSS. Server data is cached and invalidated centrally. Task moves are optimistic; failed requests restore the previous cache and show an error.
- **Backend:** NestJS REST API with DTO validation, Swagger/OpenAPI, Helmet, explicit CORS origins, and TypeORM.
- **Database:** PostgreSQL UUID entities and a committed migration. Ordering uses contiguous zero-based integer positions. Multi-row reorder, task move, state deletion/migration, archive/restore, and assignee deletion run in transactions.
- **Production UI:** a multi-stage frontend image produces static assets served by Nginx. Nginx supplies SPA fallback and proxies `/api` to the Compose service name `backend`, keeping browser traffic same-origin.

## Product behavior and rules

- A task belongs to one workflow state and at most one assignee. `Unassigned` is a real null relation, not a placeholder person.
- Card drag-and-drop moves between states and reorders within a state. A board-level `DragOverlay` follows the pointer, while the board renders one translucent placeholder at the prospective position. Release places the card immediately (`dropAnimation={null}`), and the final projection remains visible through query cancellation, saving and refetch. Failed saves restore the order and show an error. The displayed insertion index is the one sent to the backend.
- Drop targets must be inside a column. Releasing outside or pressing Escape cancels. Handles support mouse, touch and keyboard: Space/Enter picks up or drops, Up/Down reorders, and Left/Right enters the neighbouring column, including empty columns. Focus returns to the handle; reduced motion is respected.
- A drag uses a stable snapshot so background refreshes cannot remove its preview. If the canonical order changes before release, the move is canceled with an explanation. Moves are serialized through the complete save/refetch cycle. Dragging pauses while filters are active because a partial list cannot express an unambiguous full-list order. The backend recalculates authoritative positions.
- Board filters use AND semantics and are stored in URL query parameters. Text search covers title and description case-insensitively.
- `Done` is seeded with a persistent `isCompletionState` marker. Renaming it does not make completed tasks appear overdue.
- Deleting a state that has active tasks requires a destination. All tasks, including archived ones, move to that destination in the same transaction. If an empty state contains only archived tasks and no destination is supplied, they move deterministically to the first remaining state. This keeps every task's required foreign key valid and makes restore reliable.
- Deleting an assignee sets their tasks to unassigned; tasks are never deleted.
- Archive sets `archivedAt` and removes a task from the active board. Restore appends it to its valid column. Permanent delete uses HTTP 204 and is irreversible in normal application behavior.
- State names are unique case-insensitively and cannot be blank. The final state cannot be deleted.

## Repository layout

```text
.
├── compose.yaml
├── .env.example
├── KUBERNETES.md
├── kubernetes/
│   ├── base/              # workloads, Services, PVC, probes, policies
│   ├── overlays/lan-nodeport/
│   └── scripts/           # external smoke test and database backup
├── backend/
│   ├── src/database/       # entities, data source, migration
│   ├── src/tasks/          # task API and transactional service
│   ├── src/states/         # workflow API and migration rules
│   ├── src/assignees/      # people API and safe deletion
│   ├── test/               # service/validation tests
│   └── Dockerfile
└── frontend/
    ├── src/components/     # dialogs, cards, columns, managers
    ├── src/pages/          # board and archive
    ├── nginx.conf
    └── Dockerfile
```

## Configuration

Copy `.env.example` to `.env`. Compose recognizes:

| Variable | Default in Compose | Purpose |
| --- | --- | --- |
| `DB_NAME` | `flowboard` | PostgreSQL database |
| `DB_USER` | `flowboard` | PostgreSQL user |
| `DB_PASSWORD` | `flowboard_local_password` | PostgreSQL password; change it for non-throwaway use |
| `DB_EXPOSE_PORT` | `5432` | Host database port |
| `BACKEND_PORT` | `8080` | Host API port |
| `FRONTEND_PORT` | `3000` | Host web port |
| `CORS_ORIGINS` | `http://localhost:3000` | Comma-separated exact browser origins allowed by NestJS |
| `IMAGE_PREFIX` | `localhost/digitanalogik` | Application image registry/namespace prefix |
| `IMAGE_TAG` | `1.0.3` | Immutable application release tag |

Do not commit `.env`. Production browser requests use Nginx's same-origin proxy, so CORS mainly supports local frontend development.

Both listener and default host ports use frontend `3000` and backend `8080`. Nginx and the Vite development proxy forward `/api` to backend `8080`. Compose builds `localhost/digitanalogik/flowboard-frontend:1.0.3` and `localhost/digitanalogik/flowboard-backend:1.0.3`; PostgreSQL keeps its upstream image. Kubernetes uses the same application names, frontend Service/container port `3000`, and backend Service/container port `8080`. The LAN-facing NodePort stays `30080`.

## Local development

Use Node.js 24 and npm for parity with Docker and CI. Start only PostgreSQL first.

```bash
test -e .env || install -m 600 .env.example .env
docker compose up -d database
```

### Backend

The local defaults are database host `localhost`, port `5432`, user/password/database `flowboard`. When using the example password, export the corresponding values (or use your shell/environment manager):

```bash
cd backend
npm ci
DB_HOST=localhost DB_PORT=5432 DB_NAME=flowboard DB_USER=flowboard \
DB_PASSWORD=replace_with_a_local_password npm run migration:run
DB_HOST=localhost DB_PORT=5432 DB_NAME=flowboard DB_USER=flowboard \
DB_PASSWORD=replace_with_a_local_password npm run start:dev
```

The API listens at `http://localhost:8080/api`. `CORS_ORIGINS` defaults to `http://localhost:3000`, used by both local frontend modes. Never enable TypeORM synchronization; schema changes belong in migrations.

Migration commands:

```bash
cd backend
npm run migration:run
npm run migration:revert
```

### Frontend

With the backend on port 8080:

```bash
cd frontend
npm ci
npm run dev
```

Open <http://localhost:3000>. Vite proxies `/api` to `http://localhost:8080`, so application code uses the same relative URLs in development and production.

## Builds and tests

From the repository root run `make install` then `make verify` for roadmap consistency, package formatting, lint, builds, unit/component tests and Compose syntax. Run `make check-roadmap` alone for backlog IDs, dependencies, cycles and audit coverage. CI additionally runs Chromium and renders both Kustomize targets. These checks do not start a real database.

For individual builds and tests, use the package scripts.

```bash
cd backend
npm run build
npm test

cd ../frontend
npm run build
npm test
```

Backend tests exercise DTO validation and service behavior using repository doubles: creation, invalid relations, moving/reordering, archive/restore, and permanent deletion. They do not launch PostgreSQL. Frontend unit/component tests cover filter/index/projection rules, delayed query cancellation and saving, cancellation, rollback, and concurrent refresh. The component tests mock dnd-kit and therefore check state, not browser geometry.

For actual dnd-kit, CSS and input behavior in Chromium:

```bash
cd frontend # from the project root
npx playwright install chromium
CI=1 npm run test:e2e
```

The browser suite starts Vite on `127.0.0.1:3000` and stubs only HTTP. It checks pointer tracking across columns, 20 frames immediately after release with saving held pending, same-column ordering, outside/Escape cancellation, failed-save recovery, keyboard focus and empty columns, touch input, dark/reduced-motion rendering, and horizontal scrolling on a narrow board. Additional regressions cover keyboard targeting with sharply different card heights and delayed rollback focus without stealing a user's new focus choice. Reload verifies the test API's saved order; real database persistence still requires the infrastructure check below.

For an end-to-end infrastructure check:

```bash
export IMAGE_TAG=dev-local FRONTEND_PORT=127.0.0.1:3000
docker compose config --quiet
docker compose up --build -d --wait
docker compose ps
curl --fail http://localhost:8080/api/health
curl --fail http://localhost:3000/api/health
docker compose restart
curl --fail http://localhost:3000/api/health
```

Create a task through the UI before `docker compose restart` to confirm named-volume persistence visually.

## REST API summary

- `GET /api/health`
- `GET|POST /api/states`, `PATCH /api/states/reorder`, `PATCH|DELETE /api/states/:id`
- `GET|POST /api/assignees`, `PATCH|DELETE /api/assignees/:id`
- `GET|POST /api/tasks`, `GET|PATCH|DELETE /api/tasks/:id`
- `PATCH /api/tasks/:id/move`
- `POST /api/tasks/:id/archive`, `POST /api/tasks/:id/restore`

Use the direct backend URL for Swagger UI. Through Nginx the HTML loads but its assets currently return 404 (BL-06).

## Deliberate scope

Flowboard targets a single trusted workspace. Authentication, authorization, multiple boards, WebSockets, attachments, activity history, and WIP limits are intentionally outside scope. Archive data is returned as a single ordered list rather than server-paginated; pagination is the natural next step for very large archives.
