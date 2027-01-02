# Knowledge map

How Flowboard works on `main`, by area. Open the section for the code you are about to change. The rules that must not break are in [AGENTS.md](../AGENTS.md), and versions and counts are in [FACTS.md](FACTS.md).

- [System](#system)
- [Where things are](#where-things-are)
- [Configuration](#configuration)
- [Database](#database)
- [API](#api)
- [Sign-in and roles](#sign-in-and-roles)
- [Frontend](#frontend)
- [Drag and drop](#drag-and-drop)
- [Infrastructure](#infrastructure)
- [Tests](#tests)
- [Prepared but not built](#prepared-but-not-built)

## System

```text
Browser
  │ http :3000 (Vite or Compose), :30080 (Kubernetes LAN)
  ▼
Frontend: Nginx, or Vite in development
  ├─ static React app
  └─ /api/* ─► Backend: NestJS :8080 ─► PostgreSQL 19 :5432
```

The browser only talks to the frontend origin.

Flowboard intentionally targets three deployment modes: a standalone static HTML browser edition backed by `localStorage`, Docker Compose for local and cloud use, and organization-intranet Kubernetes (`kubernetes/base/` with the `lan-nodeport` overlay). All three are first-class; none is a prototype to retire.

| Environment | Browser URL | Backend and database |
| --- | --- | --- |
| Local development | `http://localhost:3000` (Vite) | `localhost:8080` and `localhost:5432` |
| Compose | `http://localhost:3000` | Published on `127.0.0.1` only |
| Kubernetes LAN overlay | `http://10.15.10.4:30080` | Reachable inside the cluster only |

Compose publishes the frontend on every interface unless `FRONTEND_PORT` includes an address, such as `127.0.0.1:3000`.

## Where things are

| Area | Start here |
| --- | --- |
| HTTP setup, validation, API docs | `backend/src/configure-app.ts`, `backend/src/app.module.ts` |
| Tasks, columns, assignees | `backend/src/tasks/`, `backend/src/states/`, `backend/src/assignees/` |
| Row locks and database errors | `backend/src/common.ts` |
| Request IDs, logs, rate limits | `backend/src/common/` |
| Export and import of the whole board | `backend/src/board/`, `frontend/src/boardFile.ts`, `frontend/src/components/ManageBoard.tsx` |
| Texts in Finnish and English | `frontend/src/i18n/` |
| Sign-in and the auth guard | `backend/src/auth/` |
| Entities, data source, migrations | `backend/src/database/` |
| Response shapes | `backend/src/responses.dto.ts`, `frontend/src/types.ts` |
| App shell, session, theme | `frontend/src/App.tsx` |
| Board and archive pages | `frontend/src/pages/` |
| Filters, mutations, dragging | `frontend/src/hooks/`, `frontend/src/dragAndDrop.ts`, `frontend/src/dragSensors.ts` |
| Dialogs, forms, managers, toasts | `frontend/src/components/` |
| Styles and colour tokens | `frontend/src/styles.css` |
| Icons and manifest | `frontend/public/`, `frontend/index.html` |
| Static demo | `frontend/src/demo/` |
| Deployment | `compose.yaml`, `frontend/nginx.conf`, `kubernetes/`, `aws/` |

## Configuration

`compose.yaml` shows the settings with their defaults and `.env.example` explains them. These do more than their name says:

| Variable | Behaviour |
| --- | --- |
| `AUTH_MODE` | `disabled_trusted_lan`, the default, gives every caller full access. `enforced` requires a session. Changing it takes only a restart |
| `PUBLIC_INTERNET_MODE` | `true` refuses to start unless sign-in is enforced and `AUTH_COOKIE_SECURE=true` |
| `CORS_ORIGINS` | Where people open the board, comma-separated. A host name works only if listed. `localhost` and IP addresses need no entry |
| `TRUST_PROXY` | Number of proxy hops, or a list of proxy addresses. A wrong value lets clients fake their IP and dodge the rate limits. See [proxy trust](../KUBERNETES.md#proxy-trust-and-application-limits) |
| `ENABLE_SWAGGER` | In production the API docs answer `404` unless this is `true` |
| `DB_ADMIN_USER` | Superuser for database setup, backup and restore only. The backend and its migrations connect as `DB_USER`, which has no admin rights |
| `DB_SSL` | Only the literal `true` turns TLS on, and certificates are then verified. See [database TLS](../KUBERNETES.md#database-tls-posture) |
| `DB_LOGGING` | `true` logs every SQL statement, for local debugging |
| `OIDC_UNMAPPED_ACCESS` | `deny`, the default, refuses accounts that match no role and no email list. `viewer` lets them read the whole board |
| `OIDC_POST_LOGOUT_REDIRECT_URI` | Checked at startup but not used. Sign-out is local |

## Database

A single squashed baseline migration creates the schema, including `board_backups`. It runs in the backend container's start command, in the Kubernetes init container, or with `npm run migration:run`, and seeds `ToDo`, `In Progress`, `Testing` and `Done`.

| Table | What the columns do not tell you |
| --- | --- |
| `workflow_states` | Names are unique ignoring case. `is_completion_state` hides the overdue badge for tasks in that column |
| `assignees` | Two people may share a name (`BL-34`) |
| `tasks` | `position` orders the active cards in a column. `active_position` is generated from it and is `NULL` on archived rows, so uniqueness covers active cards only. `version` drives edit conflicts |

**Ordering.** The database refuses negative and duplicate positions. Uniqueness is checked at commit, so one bulk `UPDATE` can renumber a whole column. Keeping the numbers free of gaps is the code's job.

**Versions.** `version` rises when a task's content, assignee, column or archive state really changes. Reordering inside a column, shifting neighbours and edits that change nothing leave it alone.

**Lock order.** Always take locks in this order: the advisory lock for column changes, `workflow_states` by ascending UUID, `assignees`, then `tasks`. A task write locks its column first, then the task, and then checks that the task has not moved meanwhile. If it has, it rolls back to a savepoint and tries again. Edits, archiving and restoring read their result inside the transaction, so a concurrent delete cannot turn a saved change into a `404`.

**Errors.** `DatabaseExceptionFilter` in `common.ts` turns constraint violations, deadlocks and serialization failures into `409` or `400`, a wait limit into `503` with `Retry-After`, a lost connection into `503` asking for a reload, and a NUL character into `400`. Anything else is a `500` without SQL.

**The generated column.** TypeORM compares the `active_position` expression as text with a row in `typeorm_metadata`. Change both together. If you restore a database under another name, update the `database` field of that row, or the schema diff will propose dropping the column. Never apply that diff. Restore backups into a clean database. `schema.spec.ts` requires an empty diff after migrating, and again after reverting and migrating.

## API

The controllers and the OpenAPI document at `/api/docs-json` list the routes. `make openapi-check` compares that document with `frontend/src/types.ts`, so change both together.

**Other websites** can make a visitor's browser send requests. `request-origin.ts` refuses them, with sign-in on or off: `421` for an unknown host name, `403` for a write from another origin, and `415` for a body that is not JSON. Every proxy must pass `Host` on, as `nginx.conf` and `vite.config.ts` do.

**Input**

- Unknown fields are rejected. `null` clears `assigneeId` and `dueDate`, and is refused for required columns.
- Bodies over 256 kB are refused by both Nginx and NestJS. Only the board import takes 10 MB, with sign-in on only from an admin session, because the body is read before the guards run. Keep the limits equal. The `public-ingress` overlay stops everything at 256 kB.
- A workspace holds at most 50 columns and 1,000 active tasks per column. Going over gives `409`.

**Tasks**

- `GET /api/tasks` returns active tasks in board order, or archived ones newest first with `archived=true`. It has no paging yet (`BL-21`). `search` matches literally, so `%` and `_` are ordinary characters.
- `PATCH /api/tasks/:id` with a new `stateId` appends the card to that column. With `expectedVersion`, a stale edit gets `409` and the latest version in `currentTask`.
- Archived tasks cannot be edited or moved (`400`).
- Archive and restore can be repeated safely. Restore appends the card to the end of its column.

**Columns**

- `DELETE /api/states/:id` takes `moveTasksToStateId` in the body or the query, because some proxies drop `DELETE` bodies. Active tasks without a destination give `409`. An invalid destination, or two that disagree, gives `400`.
- If only archived tasks remain and no destination is given, they move to the first remaining column.

**The whole board.** `GET /api/board/export` reads everything, also the archive, from one moment. `POST /api/board/import` replaces everything in one transaction, for an `admin` only. It needs the `X-Board-Revision` of the export it replaces, and answers `412` if anything has changed since. Every row gets a new id, so a page that was open before cannot change the new board. The replaced board stays in `board_backups`, which keeps the ten latest by `number`, not by the clock, with no time limit, and `POST /api/board/backups/:id/restore` brings one back without a size limit.

**Limits, health and logs**

- Rate limits count per client IP: 300 reads, 120 writes and 30 sign-ins a minute. Only live and ready are exempt.
- `/api/health/live` never touches the database. `/api/health/ready` and `/api/health` probe on their own connection and answer a plain `503` when it is down. The serving pool limits each statement — 2 s connect, 25 s lock, 27 s statement, 27.5 s client, 10 s idle in a transaction; a client timeout drops that connection; migrations keep none. Nginx cuts a request at 30 s.
- Every response carries `X-Request-Id`. Each request logs one JSON line: method, path, status, duration, actor. Bodies, query strings, cookies and tokens are never logged.
- On `SIGTERM` the server finishes open requests and closes both database pools.

## Sign-in and roles

**Modes.** Without `AUTH_MODE=enforced`, every request runs as the trusted-LAN principal. With it, every route needs a session except the live and ready probes and `/api/auth/login`, `/api/auth/callback` and `/api/auth/session`. Bad configuration stops the server at startup. Settings that may lock everyone out only log `auth.config_warning`.

**Guard order.** The rate limiter runs before the auth guard, so a flood of anonymous requests still uses up its budget.

**Signing in** uses OIDC Authorization Code with PKCE, without an OIDC library:

- `oidc-client.ts` fetches the provider's metadata and keys, and `jwt.ts` verifies the ID token. `none` and `HS*` signatures are refused.
- The server keeps the state, nonce and PKCE verifier, and a short-lived cookie ties them to the browser that started.
- `return-to.ts` accepts only paths on the same origin.
- A failed check gives `401`, and an unreachable provider gives `503`. If the user cancels, the provider reports an error, or the account has no access, the app opens with `signin=cancelled`, `failed` or `denied` and explains it once.
- After a refusal, the next attempt makes the provider ask for an account. Google would otherwise reuse the same one. `accountChooserPrompt` picks a `prompt` the provider supports.

**Sessions** live in the backend's memory and expire eight hours after sign-in, so a restart signs everyone out. The `fb_session` cookie is `HttpOnly`. The readable `fb_csrf` cookie must come back as `X-CSRF-Token` on every write, or the request gets `403`.

**Roles** come from `OIDC_ROLE_CLAIM`, or from the email lists when the token says `email_verified: true`. A `viewer` reads, and a `member` or `admin` also writes. **An account that matches nothing is refused**, and any sessions it still had end. The log gives a reason after `auth.login_denied`, but not the account. No setting makes one named person a viewer. The board does not yet hide the write controls from a viewer, so the server's `403` is the only stop; `BL-91` plans a read-only viewer interface.

**Losing access.** A session keeps the roles it started with. A role changed at the provider counts from each browser's next sign-in, and a changed list from the next restart, which signs everyone out.

**API docs.** Swagger registers its routes outside Nest's guards. `configure-app.ts` therefore applies the read budget and the session check to `/api/docs*` itself.

**In the browser,** a `401` from any call switches the app to the sign-in screen and clears cached data. The name and Sign out button appear only when sign-in is enforced.

## Frontend

**Server state** lives in TanStack Query under `['states']`, `['assignees']`, `['tasks', false]` for the board and `['tasks', true]` for the archive. Invalidating `['tasks']` refreshes both lists.

**Keeping up with others.** The board polls every 10 seconds while its tab is visible. It pauses during a drag, a drop being saved, or an open task form. `Board.tsx` records the measurements and when streaming would pay off.

**Board page.** `Board.tsx` only puts the parts together:

| Part | Owns |
| --- | --- |
| `useBoardFilters` | Filters in the URL (`q`, `state`, `assignee`, `priority`), combined with AND |
| `useTaskMutations` | Create, edit, move by menu, archive, delete, quick assign, and merging after a conflict |
| `useBoardDrag` | The whole drag, including saving the move |
| `FilterBar` | The filter controls; below 1,100 px wide one button opens the rest |

**Task form.** It sends only the fields the user changed; after a `409` the draft stays and the user picks their version or the latest. Fields are 16 px up to 640 px wide and 14 px above; a task opened on a coarse pointer leaves the title unfocused.

**Managers.** A deletion warning first refreshes both task lists. Until they arrive it says it is checking, and a failed load is never shown as zero tasks. An edited row keeps its draft while polling updates the other rows.

**Languages.** Every text goes through `t`, and the build stops at one that `fi.ts` lacks. `tServer` translates the backend's English answers, except field errors. Column names are shared data and stay as they are.

**Manage board.** If the board changed after the question, the app asks again. `boardFile.ts` and `board.dto.ts` accept the same files: change them together. Without an answer from the server it asks the person to check the board, because the import may be saved.

**Dialogs.** `Modal` and `ConfirmDialog` share one stack, and only the topmost reacts to Escape and Tab. Closing returns focus to the trigger, or to a fallback region if the trigger is gone.

**Layout.** From 768 px wide and 480 px tall, the board fills the window and each column scrolls on its own. Below that the page scrolls. Columns are 250 to 400 px wide, or at least 285 px below 768 px, and then the board scrolls sideways. **A phone held upright** (`usePhoneLayout`) shows one column at a time: `useStateTabs` follows the sideways scroll, and `MoveMenu` replaces dragging.

**Card dates.** A due date shows the day and short month in the viewer's locale, with the year only when it differs from the current year. The full date stays in the accessible text.

**Toasts.** At most five at a time. Errors stay for 8 seconds and are announced immediately. Others stay for 4.

**App identity.** `index.html` links the icon and manifest from `frontend/public/`, which Vite and the Dockerfile both copy, so dev and the image serve the same files. The manifest is named `.json` because Nginx has no `webmanifest` MIME type. `index.html` sets `theme-color` per scheme for the first paint and `App.tsx` keeps it on the theme in use; it titles each page and carries `robots: noindex, nofollow`, so a preview never carries board data. Chromium installs the app only over HTTPS or on localhost. Render the PNGs with Inkscape 1.4: `icon.svg` the 192 and 512 px icons, `icon-maskable.svg` the 512 px maskable and the 180 px Apple icon.

## Drag and drop

The logic is in `useBoardDrag.ts`, with pure helpers in `dragAndDrop.ts` and input handling in `dragSensors.ts`.

1. **Pick up.** A mouse drag starts after 6 px and a touch drag after holding for 180 ms, so a swipe still scrolls. `BoardKeyboardSensor` replaces the library's keyboard sensor, which attached its listener too late and lost the first arrow key.
2. **Aim.** The pointer must be inside a column. Outside every column there is no target, and releasing cancels. Columns stretch to full height so short ones still accept a card.
3. **Show.** `dragSnapshot` freezes the board at pick-up. `projectTasks` computes the order with the card in its new place, and React renders that order with one placeholder. `DragOverlay` follows the pointer. The library's own movement is switched off, because cards would otherwise shift twice.
4. **Drop.** The slot on screen is the slot that is saved. If the board changed during the drag, the drop is cancelled with a toast.
5. **Save.** `settlingDrop` and `moveLocked` keep the card in place and block new drags through the optimistic update, the `PATCH` and the refetch. If saving fails, `rollbackTaskOrder` restores the order but keeps other people's edits.
6. **Focus.** Moving to another column remounts the card. A layout effect puts focus back on its handle.

## Infrastructure

**Compose** runs every service read-only, without capabilities and as a non-root user, like the cluster does. Because of that, the database container starts directly as `postgres`. The backend gets 30 seconds to stop. Docker's default of 10 would kill a write in progress.

**Ports in Compose.** `BACKEND_PORT` and `DB_EXPOSE_PORT` are plain numbers, since `compose.yaml` adds `127.0.0.1`.

**Nginx** sends `/api/` to the backend through `location ^~`, so the asset rule cannot catch the API docs' scripts. The app's security headers are set per location. API responses carry only the backend's own headers.

**Kubernetes** has a base and two overlays. `lan-nodeport` exposes the frontend on the LAN. `public-ingress` is for firewalled staging, enforces sign-in and adds outbound HTTPS for the provider. Network policies deny everything else. [KUBERNETES.md](../KUBERNETES.md) is the runbook. Kubernetes is one of the three intended targets, alongside the browser edition and Compose.

**Images** are pinned: base images by digest, and application images by a release tag that never changes.

## Tests

| Layer | Runs | What it proves |
| --- | --- | --- |
| Backend unit | `make verify` | Logic against mocked repositories |
| Frontend unit | `make verify` | Components and hooks in a simulated browser |
| API contract | `make verify` | The real OpenAPI document matches the frontend types |
| Backend integration | `npm run test:integration` | HTTP against a real PostgreSQL 19, including races and migrations |
| Browser | `make e2e` | Real Chromium and CSS, with **stubbed HTTP** |
| Containers | CI, `kubernetes/scripts/smoke-test.sh` | The hardened images work together and drain on shutdown |
| Manifests | CI, `kubernetes/scripts/validate-manifests.sh` | Security settings, network policies and pins |
| Backup and restore | CI, `kubernetes/scripts/test-backup-scripts.sh` and `verify-disaster-recovery.sh` | Interrupted backups, a full restore, and a failed one that rolls back |

No test drives a browser against the real backend.

### Integration tests

The suite creates its own `flowboard_it_*` database, migrates it, and drops it at the end. It refuses any other name. It needs a role that may create databases, so it uses the admin role rather than the application role.

Run each block from a linked worktree with a [valid slot](WORKTREE_WORKFLOW.md#port-slots). **Both blocks delete the entire Compose database for that slot on success**, including any data already there. Only run them if you can discard it all. `with-slot` checks all eight settings before starting a fresh shell. A missing or older helper stops the command.

```bash
./scripts/worktree.sh with-slot bash -eu -c '
  export DB_PASSWORD=disposable_app DB_ADMIN_PASSWORD=disposable_admin
  docker compose --env-file .env.example config --quiet || exit 1
  docker compose --env-file .env.example up -d --wait database || exit 1
  (cd backend && INTEGRATION_DB_HOST=127.0.0.1 INTEGRATION_DB_PORT="$DB_EXPOSE_PORT" \
    INTEGRATION_DB_USER=flowboard_admin INTEGRATION_DB_PASSWORD="$DB_ADMIN_PASSWORD" \
    INTEGRATION_DB_ADMIN_DB=flowboard npm run test:integration) || exit 1
  docker compose --env-file .env.example down --volumes
'
```

If either check fails, inspect the stack from the same worktree. The calling shell may still point to another project, so use the helper for cleanup too. Run the second command only if the entire slot database can be deleted.

```bash
./scripts/worktree.sh with-slot docker compose --env-file .env.example ps
```

`./scripts/worktree.sh with-slot docker compose --env-file .env.example down --volumes`

### Container check

Builds both images and runs the smoke test through Nginx. `dev-*` image tags from the slot keep release images safe.

```bash
./scripts/worktree.sh with-slot bash -eu -c '
  export DB_PASSWORD=disposable_app DB_ADMIN_PASSWORD=disposable_admin
  docker compose --env-file .env.example config --quiet || exit 1
  docker compose --env-file .env.example up --build -d --wait --wait-timeout 240 || exit 1
  ./kubernetes/scripts/smoke-test.sh "$CORS_ORIGINS" || exit 1
  docker compose --env-file .env.example down --volumes
'
```

## Prepared but not built

- **API tokens (`BL-43`).** `RequestPrincipal` already has `scopes` and `actorType: 'service'`.
- **Several workspaces (`BL-44`).** `RequestPrincipal` already has `workspaceId`, and the application role cannot bypass row-level security.
- **More than one backend replica.** This needs shared storage for sessions and rate limits, and migrations moved to their own job. See [scaling](../KUBERNETES.md#scaling-the-backend).
