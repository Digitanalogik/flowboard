# Flowboard delivery plan

**Planning baseline · 2026-12-30 · `4a642cb` · unreleased changes on 1.0.3**

**Recommendation · hold the next release.** Edits can appear successful without persisting, concurrent creates duplicate positions, and Chromium keyboard checks fail intermittently. See the [reproduction notes](AUDIT_REPORT.md). Keep the existing single workspace on a trusted network. No release date, version, staffing or feature expansion has been agreed.

## Feature roadmap

| Horizon | What a user should be able to do | How to decide whether to proceed |
| --- | --- | --- |
| Now · trust saved changes | Change an owner or column, work alongside another editor, reload and see the expected result. Recover from a failed action. | Demonstrate persisted changes and dense ordering under overlapping requests. Close the release gates below. |
| Next · daily use | Finish work in any terminal column, see accurate overdue badges, use filters on a phone and manage the board by keyboard. | Walk through BL-10 and BL-14 through BL-17 with a team using a custom workflow. Collect failed steps and accessibility issues before adding more controls. |
| Later · larger boards | Find and restore old work quickly while the active board remains responsive. | Collect representative board sizes, payloads and p95 search and move times. Agree a budget with users before BL-21 or BL-22. |
| Explore · collaboration | Recognize the right teammate and see other people's edits without losing a draft. Test whether limiting work in progress helps. | Evaluate BL-34, BL-36 and BL-26 with two clients. Treat BL-28 as separate experiments. Broader access requires BL-27 first. |

## First four assignments

These are proposed reservations. Check open [issues](https://github.com/Digitanalogik/flowboard/issues) and [PRs](https://github.com/Digitanalogik/flowboard/pulls) before claiming. The coordinator confirms one owner, one different reviewer and the write set per [workstream](WORKTREE_WORKFLOW.md). Use fewer slots if reviews queue up. No agent should claim an entire stream.

| Stream | First slice and branch | Exclusive writes for this slice | Handoff |
| --- | --- | --- | --- |
| WS-1 · data integrity | BL-29 · `ws/bl29-task-patch` | `backend/src/tasks/tasks.service.ts`, `backend/test/integration/task-patch.spec.ts` | Start with the SQL reproduction. Agree fixture imports with WS-2 before coding. Rebase onto BL-09 before landing regression and fix together. |
| WS-2 · database tests | BL-09 · `ws/bl09-pg-harness` | `backend/test/integration/support/`, `backend/test/integration/schema.spec.ts`, `backend/jest*.cjs`, `backend/package.json`, `backend/package-lock.json`, `.github/workflows/ci.yml` | Publish setup/teardown interface first. Keep integration specs out of default Jest discovery. Land before WS-1. |
| WS-3 · input reliability | BL-31 · `ws/bl31-keyboard` | `frontend/e2e/board.spec.ts` and `frontend/src/dragSensors.ts` | Reproduce on unchanged main first. Request `Board.tsx` separately if needed. Schedule exclusive host port 3000 for browser runs. |
| WS-4 · proxy | BL-06 · `ws/bl06-nginx` | `frontend/nginx.conf` and a focused proxy test under `frontend/test/` | Use a separate Compose project and tag. Verify with docs enabled before BL-13 changes their default. |

**Merge order.** Prioritize BL-31 to restore a trustworthy browser check. BL-09 and BL-06 can land in either order once all required checks pass. BL-29 follows BL-09, then BL-07 owns ordering across both services. WS-2 can expand coverage in separate specs after the harness lands. WS-4 takes BL-32 and BL-33 next. Triage dependency alerts immediately and queue lockfile changes behind the current writer. Stagger central docs through the coordinator before final review.

**Later specializations.** WS-5 owns cross-stack editing and Board refactoring, WS-6 browser and component coverage, WS-7 archive queries and UI, WS-8 observability, WS-9 sync, WS-10 identity and access, WS-11 product discovery. Activate these streams as slots free up. WS-5 and WS-7 must serialize client API changes. WS-6 reserves individual specs with the feature owner. WS-8 waits for the bootstrap changes in BL-13.

## How to read the queue

- **P0** blocks release, **P1** targets the next increment, **P2** follows demonstrated need, **P3** is discovery. S fits a focused PR, M may need slices, L must be split before claiming. Sizes express uncertainty and scope, never delivery dates.
- **After** lists required merges. A dash means no listed predecessor. Design decisions and shared files still need clearance. Only the first assignments above have proposed write sets. Later rows describe a queue per stream.
- **Evidence** points to [audit IDs](AUDIT_REPORT.md). The last column is the minimum proof in addition to [verification and independent review](WORKTREE_WORKFLOW.md). A passing reproduction alone does not close an item.
- Live ownership and blockers live in the tracking issue. Move a completed row to **Delivered** with its merge evidence. Keep IDs stable. Use one Markdown row per ID, comma-separated references and a dash for none. Run `make check-roadmap` after editing rows. The check validates references and cycles. Assignment, evidence quality and write conflicts need human or agent review.

## Now · make saved work trustworthy

| ID | Priority / size | Stream | After | Evidence | Outcome and acceptance |
| --- | --- | --- | --- | --- | --- |
| BL-09 | P0 M | WS-2 | - | AUD-08 | Establish a repeatable HTTP + PostgreSQL 19 harness. Mirror the production pipe and prefix, reject shared DB targets, migrate twice, assert four seeds, revert/reapply on a disposable DB, test readiness and one 400, run via a dedicated command in CI. BL-37 covers the rest. |
| BL-29 | P0 M | WS-1 | BL-09 | AUD-24 | Persist task changes. Cover unassigned → A → B → null, state A → B with occupied columns, combined edits and invalid relations. Assert response IDs and eager objects, independent GET, SQL rows, contiguous positions and rollback. Preserve untouched metadata and assignment-only client patches. |
| BL-07 | P0 L | WS-1 | BL-29 | AUD-06 | Serialize all order writers. First agree a common lock order and re-read stale rows. Cover task create, edit, move, archive, restore, delete, state create/rename/reorder/delete and last-state races. Use independent connections and controlled overlap. Assert no lost tasks, no duplicate/gapped positions, one state minimum, archived migration and bounded completion. Diagnose existing bad positions before any separate repair migration. |
| BL-31 | P0 M | WS-3 | - | AUD-26 | Isolate first keyboard movement after pickup. Distinguish application input loss from a test timing issue. Preserve focus, cancel, unequal heights and 20-frame checks. Require the full Chromium suite and ten consecutive runs of the keyboard cases without retries, sleeps or weaker assertions. |
| BL-32 | P0 M | WS-4 | - | AUD-27 | Triage runtime advisories per package. Record advisory, installed path, exposure, fix and owner. Split backend and frontend upgrades. For each high/critical result supply a tested fix or maintainer-approved exception with reason and expiry. Compare full and production audits and rebuild affected images. |
| BL-33 | P0 M | WS-4 | - | AUD-28 | Prove a safe upgrade from `kanban-data` and old DB settings. Document retaining or migrating data, rehearse backup/restore with populated Compose and disposable PVC fixtures, compare IDs, counts and order, test rollback. Choose a new immutable tag before publishing any changed images. |
| BL-06 | P1 S | WS-4 | - | AUD-05 | Route API assets to Nest and retain static headers. Check Swagger JS/CSS content types and UI via Nginx, real hashed assets with CSP and frame protection, missing asset 404, SPA deep link and readiness. |
| BL-30 | P1 M | WS-1 | BL-09 | AUD-25 | Reject null for non-nullable task, assignee and state fields while retaining omission and explicit unassignment/date clearing. Test HTTP 400 and unchanged rows. Agree date-only and integer input compatibility before tightening timestamp and move-index coercion. |
| BL-08 | P1 S | WS-3 | BL-31 | AUD-07 | Catch rejected archive/delete promises once, show one error and leave editor retryable. Test failure, cancellation, retry and success. Keep existing inline create/edit errors and prevent duplicate toasts or unhandled rejections. |
| BL-37 | P1 L | WS-2 | BL-09 | AUD-08 | Extend real HTTP tests by resource. Cover status codes, filter combinations, unknown fields, conflicts, reorder permutations, archived-only and mixed state migration, assignee removal, 204 deletes and failed transactions. Link BL-29 and BL-07 specs instead of duplicating them. |

**Exit for the next release.** Close every P0 with evidence. Run the full CI suite, a clean install and a populated upgrade on the same candidate. Verify create → assign → move → archive → restore → reload through the proxy, compare saved order, and record rollback evidence. The maintainer decides scope and disposition of open P1s. No wider network exposure.

## Next · make everyday use predictable

| ID | Priority / size | Stream | After | Evidence | Outcome and acceptance |
| --- | --- | --- | --- | --- | --- |
| BL-11 | P1 S | WS-1 | BL-09 | AUD-10, AUD-19 | Treat percent, underscore and backslash literally in parameterized search. Reject malformed or repeated archived flags with 400. Test omission, true, false and combined filters against PostgreSQL. |
| BL-12 | P1 M | WS-1 | BL-09 | AUD-14 | Separate enum metadata from TLS configuration. Check schema diff for `task_priority_enum` churn. When TLS is enabled, verify a trusted CA succeeds and an untrusted certificate fails by default. Document configuration and upgrade impact. |
| BL-13 | P1 M | WS-1 | BL-06, BL-09 | AUD-13 | Return sanitized 503 on DB failure for health and ready, keep live independent, verify recovery. Separately gate Swagger UI and schema in production with a documented override. Test both modes through Compose. |
| BL-14 | P1 S | WS-3 | BL-31 | AUD-11 | Keep desktop filters on one row. At 390×844 and tablet width all filters and reset must be reachable without page overflow. Recheck board-only horizontal scrolling and keyboard moves. |
| BL-15 | P1 S | WS-3 | - | AUD-12 | Use the viewer's calendar day for overdue badges. Test yesterday, today, tomorrow and completed tasks near midnight in zones on both sides of UTC. |
| BL-16 | P1 M | WS-3 | BL-08 | AUD-15 | Trap and restore focus, label dialogs uniquely, support Escape and safe initial focus. Replace native confirmations in Board, TaskForm, Archive and Managers. Test nested cancellation, focus return and one submit by keyboard. |
| BL-17 | P2 M | WS-3 | BL-16 | AUD-15, AUD-23 | Include archived effects in removal warnings and signal missing counts. Avoid loading active tasks on Archive until needed. Sync clean rows on refetch without overwriting dirty inputs. Test loading, failed queries, cancel and retry. |
| BL-10 | P1 M | WS-5 | BL-07, BL-16 | AUD-09 | Let teams mark terminal columns. API first, optional boolean on create/update, default false on create and preserve on omitted update. Test true → false, rename and existing Done. Then update API client and manager with a visible toggle, reserving Managers separately from BL-17. Verify overdue badges after reload. |
| BL-19 | P2 M | WS-6 | BL-16 | AUD-08 | Extend component tests for editor, Archive search/restore/delete, managers, migration dialog and toast lifetime. Add browser CRUD and archive paths. Label stubbed HTTP and retain separate real-stack smoke evidence. |
| BL-18 | P2 M | WS-5 | BL-08, BL-19 | AUD-20 | Extract filters, mutations and drag lifecycle in separate behavior-preserving reviews. Demonstrate URL filters, disabled dragging, assignment-only requests, rollback and focus via unit and browser tests after each slice. |
| BL-35 | P1 M | WS-2 | BL-09 | AUD-16, AUD-21, AUD-29 | Check protection settings with the maintainer, require current PR checks and independent approval where available. Demonstrate a failed check and stale review block integration. Close lint/format gaps around tests and config in separate changes. Document remaining manual gates. |
| BL-36 | P1 M | WS-5 | BL-29 | AUD-30 | Define stale-edit behavior before live sync. Test two sessions editing different fields and the same field. Preserve unrelated edits, surface conflicts without discarding drafts, and document compatibility for older clients. |

**Exit for feature expansion.** Demonstrate the task lifecycle by keyboard and on a narrow screen, error recovery with unsaved edits, correct local dates and configurable completion. Review the observed workload and user feedback before funding scale changes.

## Later · scale and operations

| ID | Priority / size | Stream | After | Evidence | Outcome and acceptance |
| --- | --- | --- | --- | --- | --- |
| BL-21 | P2 L | WS-7 | BL-11, BL-17 | AUD-17, AUD-23 | Measure archive payload and latency first. Design bounded server search with stable tie-breaks and backwards-compatible list responses. Test page boundaries, debounce, stale responses, cache keys and restoring the last item. Preserve the full active board. |
| BL-22 | P2 M | WS-1 | BL-07 | AUD-17 | Profile reorder SQL. Compare query counts and latency at documented sizes before/after batching. Keep concurrency, rollback, timestamps and archived-row checks passing. Defer if gains are negligible. |
| BL-23 | P2 S | WS-1 | BL-37 | AUD-18 | Validate a client/proxy need for a DELETE query fallback. If justified, preserve body compatibility and reject conflicting destinations. Test both routes, UUID errors and unchanged migration rules. |
| BL-24 | P2 M | WS-8 | BL-13 | AUD-18 | Trace a failed request across logs using a request ID, redact sensitive data and measure overhead. Decide metrics exposure and rate limits separately with trusted proxy and health-probe tests. |
| BL-25 | P2 L | WS-4 | BL-33 | AUD-18, AUD-28 | Start with tested backup failure handling, retention, off-node storage and timed restore. Consider automated scheduling, TLS ingress, disruption budgets and a migration Job as separate decisions. Verify Restricted PSS, policies, ports and one Recreate backend until migration ownership changes. |

## Explore · product decisions, no implementation commitment

| ID | Priority / size | Stream | After | Evidence | Outcome and acceptance |
| --- | --- | --- | --- | --- | --- |
| BL-34 | P3 S | WS-11 | - | AUD-22 | Can people distinguish two assignees with the same name? Test two identities through assignment and filtering. Decide whether a disambiguator helps. Preserve existing duplicates pending a decision. |
| BL-26 | P3 L | WS-9 | BL-07, BL-36 | AUD-30 | Do users need fresher boards? Compare refresh, polling, SSE and WebSockets with two clients. Measure convergence and reconnect behavior, preserve snapshots and stale-drop cancellation. |
| BL-27 | P3 L | WS-10 | - | AUD-29 | Before any broader exposure, define trust boundary, identity, roles and direct API access. Compare proxy SSO and native sessions. Require denied anonymous reads/writes, revocation, recovery and rollout tests before changing scope. |
| BL-28 | P3 L | WS-11 | - | - | Interview users about bottlenecks. Trial one hypothesis at a time, starting with advisory WIP limits and measuring blocked work. Evaluate labels, checklists, shortcuts, Markdown and history independently. Multiple boards require an isolation and access model first. |

For BL-28, choose a single experiment from observed user friction. Assign a new backlog ID and test budget before implementation.

| Signal from users | Smallest experiment | Evidence to collect |
| --- | --- | --- |
| Too many tasks started | Advisory column limit | Compare work age and completions, check override needs before enforcing a hard limit. |
| Hard to find related work | One label filter | Time a retrieval task and confirm combined filters still disable drag. |
| Repeated steps missed | Flat checklist | Count missed steps and test archive/restore fidelity before considering subtasks. |
| Need richer descriptions | Preview a limited Markdown subset | Compare comprehension and review rendering safety before accepting new markup. |
| Frequent mouse-only actions | Shortcut for search | Test keyboard discovery, text inputs, dialogs and drag key conflicts. |
| Unclear who changed what | Read-only task activity prototype | Check whether people can reconstruct an edit. Decide attribution and retention first. |
| Teams need separate workspaces | Map access and data boundaries | Obtain an explicit product scope decision and define cross-board isolation tests before a schema proposal. |

The maintainer records release version before tagging, access model before broader deployment and LAN versus ingress before changing the overlay. Keep NodePort 30080, one workspace and no public access meanwhile. For each experiment, record who benefits, the observed problem, a success measure and a ship, revise or stop decision before allocating implementation IDs.

## Delivered

| ID | Priority / size | Stream | After | Evidence | Outcome and acceptance |
| --- | --- | --- | --- | --- | --- |
| BL-01 | DONE | Core | - | AUD-01, AUD-20 | `4a642cb` removed four orphan modules and restored the frontend build. |
| BL-02 | DONE | Core | - | AUD-02 | `4a642cb` fixed backend flat config and lint coverage for src and test. |
| BL-03 | DONE | Core | - | AUD-03 | `4a642cb` cleared frontend source lint warnings. |
| BL-04 | DONE | Core | - | AUD-16 | `4a642cb` aligned names and defaults and removed stray files. Existing installation upgrades remain in BL-33. |
| BL-05 | DONE | Core | - | AUD-04 | `4a642cb` added Actions checks for main pushes and PRs targeting main. |
| BL-20 | DONE | Core | - | AUD-21 | `4a642cb` added the root Makefile. |
