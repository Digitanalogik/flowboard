# Flowboard changes

## [Unreleased]

- Upgrade PostgreSQL from 17 to 19 (`postgres:19-alpine`) in Docker Compose and the Kubernetes StatefulSet. A major-version change requires a fresh database volume/PVC; existing PostgreSQL 17 data directories are not reusable. PostgreSQL 18+ images use a major-version data directory (`/var/lib/postgresql/19/docker`), so the Compose volume now mounts at `/var/lib/postgresql`.
- Rebrand packages (`flowboard-backend`, `flowboard-frontend`), default database/volume names (`flowboard`, `flowboard_app`, `flowboard-data`), and container image prefix (`localhost/digitanalogik`).
- Restore green frontend production build and zero-warning backend/frontend ESLint checks; remove orphaned refactoring files, legacy `.eslintignore` files, and stray `frontend/test-file.ts`.
- Add GitHub Actions CI pipeline (`.github/workflows/ci.yml`) and root `Makefile` (`make verify`).
- Add AI agent instructions (`AGENTS.md`), system knowledge map (`docs/KNOWLEDGE_MAP.md`), full codebase audit (`docs/AUDIT_REPORT.md`), phased roadmap/backlog (`docs/ROADMAP_BACKLOG.md`), and parallel Git worktree & independent review workflow (`docs/WORKTREE_WORKFLOW.md`).
- Record PostgreSQL task-update and ordering failures, browser reliability and proxy findings. Define release criteria, workstream reservations and independent review handoffs in GitHub templates.
- Check backlog dependencies and audit coverage with `make check-roadmap`, `make verify` and CI. Ignore database dumps and browser test artifacts.
- Document Antigravity (`agy`) terminal sandbox boundaries, permissive session options, and fallback handoffs in `AGENTS.md`, `docs/WORKTREE_WORKFLOW.md`, and `.agents/skills/worktree-ops/SKILL.md`.

## 1.0.3 — 2026-10-01

- Keep one pointer-following DragOverlay and a projected destination placeholder. Release places the card immediately, without a misleading flight back to its source.
- Keep the selected placement visible across query cancellation, optimistic cache notification, saving and refetch. Serialize moves; cancel a stale move if the board order changed while dragging.
- Resolve pointer targets only inside columns and persist the exact displayed insertion index. Resolve geometry against the projected order and avoid applying sortable displacement a second time.
- Support same-column reorder, cross-column/empty-column moves, outside release and Escape cancellation, failure rollback, touch handles, reduced motion and meaningful announcements.
- Make keyboard Up/Down follow rows and Left/Right reach adjacent columns. Handle highly unequal card heights, offscreen destinations and focus restoration after a delayed rollback without overriding a user's new focus choice.
- Send assignment-only patches and abort canceled task fetches.
- Set backend listener/default host/Service port to **8080** and frontend Nginx/Vite/default host/Service port to **3000**. Update proxies, health checks and NetworkPolicies consistently. Keep the LAN NodePort at **30080**.
- Use **localhost/digitanalogik/flowboard-backend:1.0.3** and **localhost/digitanalogik/flowboard-frontend:1.0.3** in Compose, Kubernetes Deployments, migration init container and the Kustomize overlay.

Verification: frontend and backend production builds; 17 frontend unit/component tests; 10 backend service/DTO tests; 10 Chromium scenarios; TypeScript checks for browser test configuration and specs; static YAML/port/image consistency checks.

Browser tests use real dnd-kit and CSS with stubbed HTTP. The suite samples 20 animation frames immediately after release while saving remains pending. It verifies the test API's order after reload. Backend tests use repository doubles. Docker image execution, a real PostgreSQL integration run and a live Kubernetes deployment were not performed in this environment.
