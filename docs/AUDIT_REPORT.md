# Flowboard evidence register

**2026-12-30 · application revision `4a642cb` · local follow-up to `77d9006`**

The build and lint failures from the initial audit are resolved. The main release risks are **successful requests that leave incorrect data** and **an unreliable keyboard gate**. Use the [backlog](ROADMAP_BACKLOG.md) for priorities, ownership and closure criteria. For the original report, run `git show 4a642cb:docs/AUDIT_REPORT.md`. Findings below describe this snapshot. Record subsequent resolutions with a merge reference and evidence.

## What was actually exercised

| Check | Result | Boundary |
| --- | --- | --- |
| Clean sibling checkout, Node 26.13.1 and npm 12.2.3 | `make install` and `make verify` passed | Package formatting, lint, builds, 10 Jest and 17 Vitest tests, Compose config. Jest uses repository doubles. CI uses Node 24. |
| Chromium, Playwright 1.63.0 | `CI=1 make e2e` passed 8/10. A separate three-repeat run passed 19/30 | Real browser, Vite, sensors and CSS with stubbed HTTP. Details in AUD-26 below. |
| PostgreSQL 17.12 and TypeORM 0.3.31 | Migration up, second run with nothing pending, revert and reapply passed with four states. Write probes exposed AUD-06, AUD-24 and AUD-25 | Disposable container, compiled Nest AppModule on loopback with `api` prefix and the production ValidationPipe options. Targeted HTTP requests and SQL reads, no full suite. |
| Compose build and runtime | Both app images built. All services became healthy. Proxy checks exposed AUD-05 | Unique project and throwaway tags, fresh volume, only frontend published on an ephemeral loopback port. No populated upgrade or restore rehearsal. |
| Kubernetes and hosted policy | Local file inspection only | No cluster apply, Kustomize render, GitHub Actions run or branch protection verification in this review. A workflow file alone cannot establish merge enforcement. |

## Reproductions for the first assignments

Use a **disposable** database and unique Compose project per [workflow](WORKTREE_WORKFLOW.md). Never run write probes, schema reverts or cleanup against an existing workspace. Retain sanitized IDs, responses and row counts with the failing and corrected revisions.

### Task edits and order

1. Read two seeded state IDs A and B. Create assignees P and Q, then two tasks in A with priority `LOW`, assigned to P.
2. On the first task separately PATCH `/api/tasks/:id` with `{"assigneeId":"<Q>"}`, `{"assigneeId":null}`, then `{"stateId":"<B>"}`. Each succeeded but the response and an independent SQL read still showed P and A. `{"title":null}` returned 500. Check each write before proceeding.
3. Inspect [TasksService.update](../backend/src/tasks/tasks.service.ts) and [mapping](../backend/src/database/entities.ts). The entity loaded for save still holds eager relation objects when FK fields change. A fresh read cannot correct a wrong write. Test both a scalar-only update and the relation-bearing path before choosing the fix. Keep relation validation, the transaction, renumbering and fresh response.
4. With two active tasks in A, issue 12 concurrent `POST /api/tasks` requests targeting A with unique titles and priority `LOW`. All 12 succeeded. One run yielded **14 rows, 9 distinct positions, min 0, max 11**. Timing varies. Repeat with a synchronization barrier in the regression suite. Exercise state deletion and opposing moves separately.
5. The following diagnostic must return **zero rows**. Also check the IDs and order users expected. Dense positions alone cannot prove a move persisted.

```sql
SELECT state_id, count(*) AS tasks, count(DISTINCT position) AS slots,
       min(position), max(position)
FROM tasks
WHERE archived_at IS NULL
GROUP BY state_id
HAVING min(position) <> 0 OR max(position) <> count(*) - 1
    OR count(DISTINCT position) <> count(*);
```

### Browser and proxy

- **AUD-26.** In `frontend/`, reserve port 3000 and run `CI=1 npx playwright test --repeat-each=3`. All 11 failures followed Space → first ArrowRight at lines 143, 213, 230 or 241 of [board.spec.ts](../frontend/e2e/board.spec.ts). Both first-run failures also stopped there. A temporary copy waiting for overlay visibility still failed 10/30. Allowing two animation frames between keys passed 30/30 in a separate control run. This implicates timing. It does not show whether fast human input is lost. Trace pickup, keyboard listener registration and measured targets before changing tests. Neither experiment changed the tracked suite.
- **AUD-05.** Through [Nginx](../frontend/nginx.conf), GET `/`, `/api/health/ready` and `/api/docs` returned 200. Both `/api/docs/swagger-ui-bundle.js` and `/api/docs/swagger-ui.css` returned 404. The JS asset linked by the SPA returned 200 with nosniff but without CSP or X-Frame-Options. Check [location selection](https://nginx.org/en/docs/http/ngx_http_core_module.html#location) and [header inheritance](https://nginx.org/en/docs/http/ngx_http_headers_module.html#add_header). Test an actual browser load as well as status codes.

## Findings

**Observed** means a probe or check produced the result. **Source** identifies a code path or configuration. **Risk** needs validation. **Decision** needs product or operational input. **Resolved** refers to changes in `4a642cb`.

| ID | Evidence | Finding and source |
| --- | --- | --- |
| AUD-01 | Resolved | Removed four orphaned frontend modules that broke the TypeScript build. |
| AUD-02 | Resolved | [Backend flat config](../backend/eslint.config.mjs) now covers source and tests. |
| AUD-03 | Resolved | Frontend source lint warnings cleared. Browser specs are outside that lint command. |
| AUD-04 | Resolved | [CI](../.github/workflows/ci.yml) now runs on pushes to main and PRs targeting main. |
| AUD-05 | Observed | Swagger asset routing and SPA response headers fail through the proxy. See browser and proxy checks above. |
| AUD-06 | Observed | Concurrent task positions collide. [State creation](../backend/src/states/states.service.ts) also counts before saving. Transactions alone have not protected ordering. State races still need a separate probe. |
| AUD-07 | Source | [Board](../frontend/src/pages/Board.tsx) awaits archive/delete mutations but [TaskForm](../frontend/src/components/TaskForm.tsx) click callbacks do not catch rejection. Form submit already catches create/edit failures. |
| AUD-08 | Source | No committed HTTP/PostgreSQL suite. The manual smoke script writes through the deployed route. It covers neither migrations nor races. |
| AUD-09 | Source | [State DTOs](../backend/src/states/states.dto.ts) omit completion. The service forces false on creation. Deleting Done can leave no way to mark completed work. |
| AUD-10 | Source | [Task search](../backend/src/tasks/tasks.service.ts) is parameterized but treats percent, underscore and backslash as pattern syntax. Board search uses literal text. |
| AUD-11 | Risk | [Filter CSS](../frontend/src/styles.css) combines nowrap with minimum widths. Check page overflow and keyboard reachability independently of horizontal board scroll. |
| AUD-12 | Source | [TaskCard](../frontend/src/components/TaskCard.tsx) compares due dates to UTC today but displays them in local time. |
| AUD-13 | Source | [Readiness and health](../backend/src/health/health.controller.ts) propagate DB errors. [Bootstrap](../backend/src/main.ts) always mounts Swagger. Production Compose served its HTML. |
| AUD-14 | Source | [Entity](../backend/src/database/entities.ts) lacks the migration's enum name. [DB_SSL](../backend/src/database/data-source.ts) disables certificate verification when enabled. No schema diff or TLS handshake exercised. |
| AUD-15 | Source | [Modal](../frontend/src/components/Modal.tsx) lacks focus containment and return. [Managers](../frontend/src/components/Managers.tsx) use active counts and local row drafts. Destructive actions use native confirmations. |
| AUD-16 | Source | Phase 0 cleaned stray files and stale ignore configs. ESLint majors still differ. The former dump ignore missed the runbook's `pre-restore-safety.dump`, and Playwright produced untracked traces. |
| AUD-17 | Risk | Full [archive](../frontend/src/pages/Archive.tsx) fetch and per-row reorder writes scale with dataset size. No latency baseline yet. |
| AUD-18 | Decision | [Backup script](../kubernetes/scripts/backup-database.sh) redirects directly to the target, so failures can leave partial files. Backups are manual. Assess recovery objectives, logging and LAN scope. Test DELETE body interoperability before adding alternatives. |
| AUD-19 | Observed | The configured [query transform](../backend/src/tasks/tasks.dto.ts) accepted `archived=wrong` as false in a pipe probe. |
| AUD-20 | Source | [Board](../frontend/src/pages/Board.tsx) still combines URL state, filters, mutations, drag state and editor wiring. Regression cost matters more than line count. |
| AUD-21 | Source | The [Makefile](../Makefile) exists. Its verify target excludes browser checks, DB integration, image builds and Kustomize. Historical release results describe earlier code. |
| AUD-22 | Decision | Assignees can share names. Confirm identity needs before restricting valid names. |
| AUD-23 | Source | [App](../frontend/src/App.tsx) queries active tasks even on Archive with managers closed. Errors may look like zero counts. |
| AUD-24 | Observed | Successful PATCH failed to persist reassignment, unassignment and state edits. See SQL reproduction above. |
| AUD-25 | Observed | Null title gave HTTP 500. Pipe-only probes also accepted null for required PATCH fields on tasks, states and people, a date-time as dueDate, and an empty move index as zero. Downstream effects of these other inputs are untested. |
| AUD-26 | Observed | First keyboard movement intermittently failed across all five keyboard cases. See control runs above. |
| AUD-27 | Observed | [npm audit](https://docs.npmjs.com/cli/v11/commands/npm-audit/) with `--omit=dev` reported 10 backend entries (1 critical, 3 high, 6 moderate) and 2 high frontend entries. Full install summaries were 38 and 17. Counts are time-sensitive dependency signals. Application reachability and exploitability were not assessed. |
| AUD-28 | Risk | Compare `77d9006` with [Compose](../compose.yaml) and [K8s config](../kubernetes/base/kustomization.yaml). Volume key changed from kanban-data to flowboard-data and DB/user defaults changed, including kanban_app → flowboard_app on K8s. An old installation could see an empty DB or failed login. No data loss observed. |
| AUD-29 | Source | No auth. Compose publishes the frontend on all interfaces by default. Worktrees share image tags and host ports unless overridden. [Playwright](../frontend/playwright.config.ts) can reuse another checkout's server outside CI. See [isolation rules](WORKTREE_WORKFLOW.md). |
| AUD-30 | Risk | TaskForm sends all fields from its opening snapshot. Two editors can overwrite unrelated changes. [Quick assignment](../frontend/src/pages/Board.tsx) sends only assigneeId. Drag cancellation only sees order changes already known to that client. |
