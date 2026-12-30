# Flowboard changes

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
