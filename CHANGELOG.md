# Flowboard changes

## [Unreleased]

## 1.0.4 — 2026-12-30

- Infrastructure upgrade: Node.js 26 (`node:26-alpine` Dockerfiles, CI, `.nvmrc`, package `engines`), NestJS 12.8.0 (`@nestjs/swagger` 12.2.0, `@nestjs/typeorm` 12.0.4, `@nestjs/cli` 12.1.0, TypeScript 6), React 19.3.1, and Vite 8.4.6 (Vitest 5.1.2, `@vitejs/plugin-react` 6.4.0). Backend Jest runs with `NODE_OPTIONS=--experimental-vm-modules` so the ESM-only NestJS 12 packages load natively while ts-jest retains full type checking. Bump image tags atomically to `1.0.4` across packages, Compose, and Kustomize.
- Upgrade PostgreSQL from 17 to 19 (`postgres:19-alpine`) in Docker Compose and the Kubernetes StatefulSet. A major-version change requires a fresh database volume/PVC; existing PostgreSQL 17 data directories are not reusable. PostgreSQL 18+ images use a major-version data directory (`/var/lib/postgresql/19/docker`), so the Compose volume now mounts at `/var/lib/postgresql`.
- Rebrand packages (`flowboard-backend`, `flowboard-frontend`), default database/volume names (`flowboard`, `flowboard_app`, `flowboard-data`), and container image prefix (`localhost/digitanalogik`).
- Restore green frontend production build and zero-warning backend/frontend ESLint checks; remove orphaned refactoring files, legacy `.eslintignore` files, and stray `frontend/test-file.ts`.
- Add GitHub Actions CI pipeline (`.github/workflows/ci.yml`) and root `Makefile` (`make verify`).
- Add AI agent instructions (`AGENTS.md`), system knowledge map (`docs/KNOWLEDGE_MAP.md`), full codebase audit (`docs/AUDIT_REPORT.md`), phased roadmap/backlog (`docs/ROADMAP_BACKLOG.md`), and parallel Git worktree & independent review workflow (`docs/WORKTREE_WORKFLOW.md`).
- Complete principal architectural review and empirical PostgreSQL 17 / Compose / Nginx / Chromium verification (`AUD-31`–`AUD-48`): document partial-`PATCH` TypeORM `save()` clobbering, rollback-safe stored-generated-column ordering constraints, state-deletion TOCTOU races, `@dnd-kit` keyboard listener-attachment timing and mid-drag focus loss, multi-device/palmbook geometry and unnamed mobile controls, empty OpenAPI schemas, duplicate proxy headers, superuser DB privileges, and atomic `pg_restore --single-transaction --exit-on-error` runbooks.
- Restructure delivery roadmap (`BL-01`–`BL-44`) into **Waves 0–4** across **4 durable file-aligned tracks (`WS-1`–`WS-4`)** with per-ticket starting points, batched wave register bookkeeping, and a dedicated **Wave 4 Public-Internet Launch Gate** (TLS/Ingress/rate-limiting `BL-42`, OIDC/session AuthN & default-deny RBAC `BL-27`, scoped M2M API tokens `BL-43`, and PostgreSQL RLS multi-workspace isolation seam `BL-44`).
- Upgrade `scripts/check-roadmap.mjs` (`make check-roadmap`) to enforce escaped-pipe-safe parsing, 4-track ownership, non-inverted priority dependencies, 100% audit coverage, and cross-document `BL-*`/`AUD-*` reference integrity across `AGENTS.md`, `README.md`, `KUBERNETES.md`, `CHANGELOG.md`, and `docs/*.md`.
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
