# Delivered work

History, one line per item. It does not describe `main`; the [knowledge map](KNOWLEDGE_MAP.md) does. A finding in the [audit register](AUDIT_REPORT.md) is resolved when no open item in the [roadmap](ROADMAP_BACKLOG.md) cites it.

A merging PR adds its own row here, in ID order, with its commit or its branch name. Longer accounts of everything up to 1.0.6 are in `git show v1.0.6:docs/ROADMAP_BACKLOG.md`.

| ID | Findings | Merged | Outcome |
| --- | --- | --- | --- |
| BL-01 | AUD-01, AUD-20 | `4a642cb` | Removed four orphaned frontend modules and fixed the production build. |
| BL-02 | AUD-02 | `4a642cb` | Backend ESLint covers `src` and `test`. |
| BL-03 | AUD-03 | `4a642cb` | Cleared the frontend ESLint warnings. |
| BL-04 | AUD-16 | `4a642cb` | Aligned package and image names and removed stray files. |
| BL-05 | AUD-04 | `4a642cb` | GitHub Actions CI on `main` and pull requests. |
| BL-06 | AUD-05, AUD-36 | `0e332ad` | Nginx proxies the API docs' assets, sends no duplicate security headers, and shares one body limit with the backend. |
| BL-07 | AUD-06, AUD-32, AUD-33 | `ab0faaa` | Task and column order enforced by database constraints, row locks and bulk renumbering. |
| BL-08 | AUD-07 | `91d30e1` | Failed archive and delete actions in the task form show one inline error. |
| BL-09 | AUD-08 | `ccaefd0` | PostgreSQL 19 integration harness on disposable databases, also in CI. |
| BL-10 | AUD-09 | `b5240cc` | Any column can be marked as a completion column. |
| BL-11 | AUD-10, AUD-19, AUD-35 | `10bcbe8` | Search matches `%` and `_` literally, `archived` accepts only `true` or `false`, and archive and restore return `200`. |
| BL-12 | AUD-14 | `ae4effd` | Priority enum bound by name, and database TLS verifies certificates by default. |
| BL-13 | AUD-13 | `6e8ce22` | Health errors are sanitised, and API docs are off in production. |
| BL-14 | AUD-11 | `541782c` | The filter bar no longer overflows on any screen size. |
| BL-15 | AUD-12 | `c4cafec` | Overdue uses the viewer's calendar date. |
| BL-16 | AUD-15 | `d20611a` | Dialogs trap and restore focus, and `ConfirmDialog` replaces `window.confirm`. |
| BL-17 | AUD-15, AUD-23 | `06ad88a` | Task lists load only where needed, and deletion warnings count active and archived tasks from fresh data. |
| BL-18 | AUD-20 | `d1887d8` | Split `Board.tsx` into `FilterBar` and three hooks. |
| BL-19 | AUD-08 | `ws/bl19-test-coverage` | Browser tests create, edit and archive a task, search and restore the archive, and move columns; unit tests cover archive search and column order. |
| BL-20 | AUD-21 | `4a642cb` | Root `Makefile`. |
| BL-22 | AUD-17, AUD-37 | `5f58d2c` | Limits of 50 columns and 1,000 active tasks per column, with a scale benchmark in CI. |
| BL-23 | AUD-18 | `84c00dc` | Column deletion also takes its destination as a query parameter. |
| BL-24 | AUD-18 | `aee54bb` | Request IDs and structured HTTP logs without bodies. |
| BL-25 | AUD-18, AUD-28, AUD-38, AUD-39 | `271b296` | Least-privilege database role, atomic backup and restore, scheduled backups, and a recovery drill. |
| BL-26 | AUD-30 | `bf48c37` | Clients converge by polling every 10 seconds. Streaming was retired unbuilt by maintainer decision. |
| BL-29 | AUD-24, AUD-31 | `3749eeb` | Partial updates write only the changed columns. |
| BL-30 | AUD-25, AUD-35 | `8563506` | Invalid or null input returns `400` and changes nothing. Archived tasks cannot be edited. |
| BL-31 | AUD-26, AUD-40 | `d06ace8` | Keyboard drag starts at once and keeps focus across columns. |
| BL-32 | AUD-27 | `2397508` | Dependency refresh with no known runtime vulnerabilities. |
| BL-33 | AUD-28, AUD-38 | `7db1c66` | One baseline migration, re-squashed after BL-94 added `board_backups` (`ws/squash-baseline`). Legacy upgrades are not supported. |
| BL-35 | AUD-16, AUD-21, AUD-29, AUD-45, AUD-46, AUD-47 | `f047d08` | Lint and format cover the whole repository, and browser tests use their own port. |
| BL-36 | AUD-30, AUD-31 | `e5bef65` | The task form sends only changed fields and recovers from edit conflicts without losing the draft. |
| BL-37 | AUD-08 | `e038202` | Integration tests for every resource route. |
| BL-38 | AUD-39, AUD-44 | `b363b39` | CI boots the hardened containers, runs the smoke test and proves a clean shutdown. |
| BL-39 | AUD-34 | `e10ff71` | Response DTOs and a contract check between the API and the frontend types. |
| BL-40 | AUD-41, AUD-43, AUD-48 | `651f993` | Full-height drop lanes, accessible names and 24 px targets on every screen. |
| BL-41 | AUD-41 | `a4d30c3` | Columns scroll inside the viewport from 768 px wide. |
| BL-42 | AUD-29, AUD-37, AUD-39 | `567037f` | Staging ingress overlay, explicit proxy trust and per-client rate limits. |
| BL-45 | - | `21cc7f8` | Generated facts and a documentation check (`ws/document-distillation`, `ws/roadmap-sync-refinement`, `ws/docs-reconciliation-hygiene`). |
| BL-46 | - | `9d55581` | Item specs in their own files, with write paths checked for overlap (`ws/bookkeeping-rollup`). |
| BL-47 | AUD-14 | `be7331b` | Entities match the migrated schema exactly. |
| BL-48 | AUD-29 | `62452e4` | Default-deny auth guard with a trusted-LAN mode. |
| BL-49 | AUD-29 | `fcbc49f` | OIDC sign-in with sessions, CSRF protection and three roles. |
| BL-50 | AUD-30 | `bf48c37` | Measured polling with two clients and adopted it. |
| BL-52 | - | `docs/deepseek-audit-sync` | Retired unstarted: `make ws-list` and Git already list worktrees, so a local dashboard would add a second control plane to secure. |
| BL-53 | AUD-29 | `6878001` | Kubernetes sign-in wiring, and API docs behind the session. |
| BL-54 | - | `ee62b67` | Aligned card titles and wider columns. |
| BL-55 | - | `ws/bl55-split-files` | Split `styles.css` and `board.spec.ts` by component with no behavior change. |
| BL-56 | - | `ws/bl56-column-layout` | Columns shrink to 250 px from 768 px wide so the four default columns fit 1,100 px, and card dates drop the current year. |
| BL-57 | - | `ws/bl57-readable-form` | Fields read at 16 px on phones and 14 px above 640 px, required marks stay on the label line, permanent delete is a text-style button, and touch devices open a task without focusing the title. |
| BL-58 | - | `ws/bl58-hide-filters` | Below 1,100 px the bar is one search row and a Filters button with the active count; the rest opens in a panel, its selects side by side from 641 px. Below 640 px the header is 56 px. |
| BL-59 | - | `ws/bl59-app-manifest` | An app icon in the tab, a standalone home-screen manifest with Critical tasks and Archive shortcuts, a title per page, and a browser bar that follows the theme in use. |
| BL-60 | - | `ws/bl60-maintenance` | Dev-only `glob` advisories cleared through the 15.0.21 override; browser tests start beside a running dev server. |
| BL-65 | AUD-29 | `ws/bl65-listed-tiles` | Sign-in refuses accounts without a matching role or a listed, verified email. `OIDC_UNMAPPED_ACCESS=viewer` lets them read the board, as before. |
| BL-70 | - | `18192a2` | Browser version Todoviestin built and published with `aws/demo/demo.sh` (S3 + CloudFront), Finnish and English; real-phone and cross-device evidence pending; `ws/aws-deployment`. |
| BL-78 | - | `b1b1ab8` | Validated worktree slots before Compose use and removal, added slot recovery, and tested the generated setup commands and failure paths in the runbook. |
| BL-79 | - | `ws/bl79-request-origin` | Other websites can no longer read or change the board through a visitor's browser: a known host name, a known origin for writes, and JSON bodies only. |
| BL-80 | - | `ws/bl80-api-query` | Bounded database waits (`503` + `Retry-After` on a timeout), a readiness probe with its own connection, and `400` for a NUL character. |
| BL-83 | - | `18192a2` | Private AWS test server (`aws/dev-server`) built and run twice on 2027-01-02: no open port, off unless started, nightly stop; one-week bill check from 2027-01-03 evening. |
| BL-94 | - | `ws/bl94-language-and-board-file` | The server version speaks Finnish and English, and exports and imports the whole board as one JSON file. The server keeps the boards that an import replaced. |
