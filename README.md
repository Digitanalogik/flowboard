# Flowboard

A Kanban board for one team, hosted on your own network. NestJS and PostgreSQL 19 behind a React app, started with Docker Compose or Kubernetes.

- Drag cards between and within columns with a mouse, touch or the keyboard
- On a phone held upright, see one column at a time and move cards with a button
- Your own columns, colours, assignees, priorities and due dates
- Filters that live in the URL, so a filtered board can be shared as a link
- An archive, and permanent deletion with a confirmation
- Light and dark themes, from a phone to a wide desktop
- Changes by others appear in about 10 seconds, and conflicting edits are never lost silently

> **For a trusted network only.** By default there is no sign-in: anyone who can open the page can read, change and delete everything. Run it on localhost or behind a firewall. Sign-in exists, but it has not been proven on a public deployment yet, so do not put Flowboard on the internet ([`BL-27`](docs/backlog/BL-27.md)).

## Quick start

You need Docker with Compose v2.

```bash
test -e .env || install -m 600 .env.example .env
```

Change the two passwords in `.env` now. The database keeps the ones it was created with. In the same file, set `IMAGE_TAG=dev-local` and `FRONTEND_PORT=127.0.0.1:3000`. The second keeps the page on this computer. Then start:

```bash
docker compose up --build
```

Open <http://localhost:3000>. The first start creates the columns `ToDo`, `In Progress`, `Testing` and `Done`.

`docker compose down` stops it and keeps the data. Adding `--volumes` deletes the data.

**To upgrade,** read the [changelog](CHANGELOG.md) and get the new release. **This version needs a fresh volume:** export the board first (Manage board → Export JSON), then `docker compose down --volumes`, start again, and import the JSON. Do not start this version on a volume created by an older release; it looks healthy, but board import fails. If `IMAGE_TAG` in `.env` is a version number, change it first, or the new code gets the old version's name. Reload any open page afterwards.

## Good to know

- With the keyboard, `Space` picks up and drops a card, the arrow keys move it, and `Escape` cancels.
- A filtered board cannot be dragged, because the hidden cards would end up in the wrong order.
- Deleting a column asks where its tasks should go. The last column cannot be deleted.
- Deleting a person keeps their tasks, unassigned.
- Cards in a completion column, such as `Done`, are never marked overdue.
- A board holds up to 50 columns, and a column up to 1,000 active tasks.

## Configuration

Settings live in `.env`, and [`.env.example`](.env.example) explains them. You are most likely to change these:

| Variable | Default | Purpose |
| --- | --- | --- |
| `DB_PASSWORD` | example value | Password of the application's database role |
| `DB_ADMIN_PASSWORD` | example value | Password of the database administrator, for setup, backup and restore |
| `FRONTEND_PORT` | `3000` | Port of the web page. `127.0.0.1:3000` keeps it on this computer |
| `CORS_ORIGINS` | `http://localhost:3000` | The addresses people open in the browser, separated by commas. A host name such as `http://nas.local:3000` works only if it is listed |
| `AUTH_MODE` | `disabled_trusted_lan` | `enforced` requires sign-in through your OIDC provider |
| `ENABLE_SWAGGER` | off | `true` serves the API documentation at `/api/docs` |
| `IMAGE_TAG` | `1.0.9` | Image version. Use a `dev-*` tag for your own builds |

To turn sign-in on, set `AUTH_MODE=enforced` and the `OIDC_*` values. Only accounts with a matching role, or with a verified email on your lists, get in. **Images up to 1.0.6 do not check this: everyone the provider lets in can read the whole board**, so with those, restrict the accounts at the provider.

[KUBERNETES.md](KUBERNETES.md) covers the cluster deployment, backups, restores, upgrades and rollbacks.

## Development

You need Node.js 26 and Docker. Do not run these commands beside a board that you use on the same computer. They share its ports, so the migration and the page can change its data (`BL-93`).

```bash
make install
test -e .env || install -m 600 .env.example .env
docker compose up -d database
```

Backend, on port 8080:

```bash
cd backend
export DB_USER=flowboard_app DB_PASSWORD=...   # the value from .env
npm run migration:run
npm run start:dev
```

Frontend, on port 3000, in another terminal:

```bash
cd frontend
npm run dev
```

To try Flowboard without a backend, run `npm run build:demo` in `frontend/`. The folder `dist-demo/` works on any static host and keeps its tasks in the visitor's browser. The page is called Todoviestin and speaks Finnish and English. It starts empty, can be installed on a phone, and moves a board to another browser, or to a server, as a JSON file.

`make verify` runs every check that needs no database or browser. [AGENTS.md](AGENTS.md#commands) lists the others and when to run them.

## Documentation

| Read | For |
| --- | --- |
| [Roadmap](docs/ROADMAP_BACKLOG.md) | What comes next |
| [AGENTS.md](AGENTS.md) | The rules for changing the code, for people and AI agents |
| [Knowledge map](docs/KNOWLEDGE_MAP.md) | How the code works |
| [Workflow](docs/WORKTREE_WORKFLOW.md) | From claiming an item to merging it |
| [Review](docs/REVIEW.md) | How work is handed over and reviewed |
| [Changelog](CHANGELOG.md) | What each release changed |
