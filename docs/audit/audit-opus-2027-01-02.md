# Flowboard strategic audit at `5ef80eb` (2027-01-02)

## A. Executive Reality Check & Strategic Crossroads

Flowboard is a solid single-team board that carries the process and deployment weight of a platform. The code is in better shape than the plan around it. What threatens its one real user today is an open default port, a board without a backup, and a queue of work for people who do not exist yet.

1. **Building has outrun using.** 268 of the 276 commits were made in the last four days, and three releases came out within 26 hours (`git log`). The gate before the next release is one week of daily use of 1.0.7 (`docs/ROADMAP_BACKLOG.md:41`). 1.0.8 followed seven hours later as an "interim" release (`docs/ROADMAP_BACKLOG.md:35`), with two items closed "with evidence pending" (`docs/ROADMAP_BACKLOG.md:37`).
   **Cost:** features become permanent upkeep before anyone knows whether they were needed.

2. **The board that matters is the least protected.** Kubernetes has a nightly backup (`kubernetes/base/backup-cronjob.yaml:14`) and a recovery drill in CI (`.github/workflows/ci.yml:89`). Your real board runs in Compose, which has no backup command (`docs/backlog/BL-92.md:5`), and one `docker compose down --volumes` would delete it (`docs/backlog/BL-92.md:20`). The roadmap ranks the fix P2 and says it "holds up no release" (`docs/ROADMAP_BACKLOG.md:167-169`). The proposed decision record says a real board needs a backup that somebody has restored (`docs/adr/0001-protect-attention.md:19`).
   **Cost:** one wrong command or one dead disk ends the only real use.

3. **The sign-in code has never met a real provider.** `backend/src/auth/` is 1,964 lines of hand-written OIDC, token and session code, 12% of the product. The 1.0.7 approval did not cover a real provider (`docs/ROADMAP_BACKLOG.md:93`). The item that would, `BL-66`, waits for the Kubernetes-or-Compose decision in `BL-77`. It need not: Google accepts `localhost` without HTTPS (`docs/backlog/BL-66.md:5`), and the default callback already points there (`.env.example:50`).
   **Cost:** the first surprise arrives on the day you need sign-in to work.

4. **The board's rules exist three times and already differ.** They are in the backend services, in the browser edition (whose header says "Change them here too", `frontend/src/demo/server.ts:25-30`) and in the HTTP stub behind the browser tests (`frontend/e2e/fixtures.ts:107-171`). Moving a card to another column raises `version` in the first two (`backend/src/tasks/tasks.service.ts:342-351`, `frontend/src/demo/server.ts:192-196`) but not in the stub (`frontend/e2e/fixtures.ts:127-140`). Moving it within a column changes `updatedAt` only in the backend (`backend/src/tasks/tasks.service.ts:353-361`). Both differences are harmless today, but they show that syncing by hand does not hold. No test drives a browser against the real backend (`docs/KNOWLEDGE_MAP.md:223`).
   **Cost:** every rule change needs three edits, and browser tests can pass while the product is broken.

5. **The roadmap orders work by file locks, not by value.** `After` also serves as a file reservation (`docs/ROADMAP_BACKLOG.md:137`). So `BL-62`, the Move menu on larger screens, directly or indirectly holds up 13 of the other 23 open items, including the licence (`BL-68`) and row-level security (`BL-44`). A way to tell two people called Anna apart waits for the public-launch sign-off (`docs/backlog/BL-34.md:9`). Behind this are three identities: "for one team" (`README.md:3`), "the maintainer's own board first" (`docs/adr/0001-protect-attention.md:9`) and the "Internet & ERP Horizon" (`docs/ROADMAP_BACKLOG.md:19`).
   **Cost:** agents work on whatever is unlocked, not on what helps.

## B. Zero-User Legacy & Pruning Audit

- **Schema:** the files are fine, but the promise around them is expensive. There are three small migrations, and the third has never been in a release (it is absent from tag `v1.0.8`). The weight is the rule that the previous release must run on every new schema (`AGENTS.md:53`, `KUBERNETES.md:312`), kept for installations that do not exist.
- **Dual implementations:** Finnish and the phone tabs are worth their cost. The browser edition is the expensive one (A4). Kubernetes changed by only 18 added and 11 removed lines since 1.0.6, so it costs you decisions rather than edits.
- **Infrastructure:** the public overlay is already obsolete. It needs a retired controller (`KUBERNETES.md:401`), and the validator fails if you replace it (`kubernetes/scripts/validate-manifests.sh:207`, `kubernetes/scripts/validate-manifests.sh:228`). It also blocks board imports over 256 kB (`kubernetes/overlays/public-ingress/ingress.yaml:14`), and the validator insists on that too (`kubernetes/scripts/validate-manifests.sh:221`).

| # | Cut | Exact paths | Why it is safe now | What goes away |
| --- | --- | --- | --- | --- |
| 1 | **Delete** Kubernetes from `main`, keep it in a tag | `kubernetes/overlays/`, `kubernetes/components/`, `kubernetes/base/*.yaml`, `kubernetes/scripts/{validate-manifests,test-backup-scripts,backup-database,restore-database}.sh`, most of `KUBERNETES.md`, `.github/workflows/ci.yml:128-135`. | No installation, and your board runs in Compose. Depends on question 1 | About 1,970 of 2,726 lines, the `BL-77` decision, and keeping two stacks equal |
| 2 | **Simplify** roadmap and docs bookkeeping | `scripts/check-roadmap.mjs:344-371,439-446,520-522`, `scripts/check-doc-facts.mjs:37-46,79-193,503-607`, `tools/worktree-command-generator.html` | No user sees it, and Git keeps the history | Part of the 4,529 lines in `scripts/`, which equal over a quarter of the product's own size (see D) |
| 3 | **Delete** the `viewer` role and `BL-91` | `backend/src/auth/auth-config.ts:64-75,137`, `backend/src/auth/roles.ts:6,62`, `compose.yaml:93`, `.env.example:65-68` | Only the non-default `OIDC_UNMAPPED_ACCESS=viewer` creates one. The app's only role check is for import (`frontend/src/App.tsx:416`) | A half-built role that sees buttons the server refuses, and an item that holds up three others |
| 4 | **Delete** the tenancy and machine-client placeholders `scopes`, `workspaceId` and `actorType` (keep `roles`) | `backend/src/auth/request-principal.ts:3,8,10-11`, `backend/src/auth/session-store.ts:7-10,32-35,66-69`, `backend/src/auth/auth.service.ts:43,83-86,203-206,422-425`, `backend/src/auth/auth.guard.ts:86-89`, `backend/src/auth/auth.dto.ts:9-19`, `backend/src/configure-app.ts:164-167`, `frontend/src/types.ts:118-121` | They are copied from place to place, and nothing reads them to decide anything | Public API fields that would harden into a contract |
| 5 | **Delete** settings and code with no effect | `OIDC_POST_LOGOUT_REDIRECT_URI` (`backend/src/auth/auth-config.ts:130-135`, `compose.yaml:85-86`), three cookie-name settings (`backend/src/auth/auth-config.ts:177-187,209-223`), `redactHeaders` (`backend/src/common/structured-logger.ts:12-36,141-164`), `sessionConfig()` (`backend/src/auth/auth.service.ts:373-375`), the keyboard fallback (`frontend/src/dragSensors.ts:244-254,337-391`) | Unused, used only by tests, or unreachable because `frontend/src/hooks/useBoardDrag.ts:146` always passes `onTargetChange` | Also a trap: renaming the CSRF cookie breaks every write, because the app hard-codes its name (`frontend/src/api.ts:30`) |
| 6 | **Delete** API inputs that no client sends | Task filters (`backend/src/tasks/tasks.service.ts:63-99`, `backend/src/tasks/tasks.dto.ts:148-167`) and the query form of a column delete (`backend/src/states/states.controller.ts:76-106`) | The app sends only `archived` (`frontend/src/api.ts:149-150`) and deletes a column with a request body (`frontend/src/api.ts:123-133`) | Tests and contract for input that nobody uses |
| 7 | **Squash** migrations 1 and 2, and suspend the previous-release rule | `backend/src/database/migrations/1710000000000-InitialSchema.ts`, `backend/src/database/migrations/1710000001000-ActivePositionMetadata.ts`, `AGENTS.md:53` | TypeORM compares only names (`backend/node_modules/typeorm/migration/MigrationExecutor.js:152-156`), so one file that keeps the second name is skipped on your existing board | Testing every migration against old code. The squash is cosmetic; suspending the rule is the gain |
| 8 | **Decide** on the AWS test server after the bill check on 10 January (`docs/AWS.md:3`) | `aws/dev-server/` (717 lines) | It describes itself as throwaway (`docs/AWS.md:36`) | It becomes the host for a Compose rehearsal, or it goes |
| 9 | **Delete later** the old-look conversion in the browser edition | `frontend/src/demo/oldBoards.ts`, `frontend/src/demo/storage.ts:4,11-12,101,108` | Probably only your own browsers hold such boards (*inference*). Open each one once first | A one-time conversion that would otherwise stay for ever |

- **Before row 1,** move out the four scripts that Compose and CI depend on: `init-database-roles.sh` (`compose.yaml:40`), `backup-database-cluster.sh` (`docs/backlog/BL-92.md:17`), `smoke-test.sh` (`.github/workflows/ci.yml:234`) and `verify-disaster-recovery.sh` (`.github/workflows/ci.yml:89`).
- **Keep `admin` beside `member`.** They differ only in replacing the board and reading its saved copies (`backend/src/board/board.controller.ts:70-74`), and that is the one action worth guarding.

## C. Deep Code & Security Review of the New + Core Surface

### 1. A plain start opens the board to the whole network (severity critical, likelihood medium)

`docker compose up` publishes the page on every network interface (`compose.yaml:132`, `.env.example:12`) with sign-in off (`compose.yaml:78`). Only a manual edit described in `README.md:23` keeps it private. The new origin guard is no help here: it stops other websites, and it accepts any IP address as host by design (`backend/src/common/request-origin.ts:53-57,79`).

Anyone on the same Wi-Fi can download the board and replace it. Eleven replacements in a row also push the original out of the server's ten copies (`backend/src/board/board.service.ts:23,241-246`). That takes 22 requests, well inside the limits (`backend/src/common/throttler.guard.ts:44,57`), and Compose has no other backup. This has been easy to trigger: under the README's earlier advice, a start from a new terminal opened the board to the network (`docs/backlog/BL-93.md:10`). The backlog still has the safe default only as a question for you (`docs/backlog/BL-93.md:28`). Treat it as a bug.

**Fix:** default to `127.0.0.1:3000` in both files. A development backend also listens on every interface (`backend/src/main.ts:12`), which `BL-93` does not cover.

### 2. A half-written task disappears without a question (severity medium, likelihood high)

Escape (`frontend/src/components/Modal.tsx:194`) or a press beside the dialog (`frontend/src/components/Modal.tsx:205-211`) closes the editor at once (`frontend/src/pages/Board.tsx:87,326`). The text lives only in that form (`frontend/src/components/TaskForm.tsx:203-211`) and can be 20,000 characters long (`frontend/src/components/TaskForm.tsx:467`).

With sign-in on there is a third way to lose it. Once the session has ended, coming back to the tab after more than a minute swaps the whole app for the sign-in screen (`frontend/src/App.tsx:155-161,310-312`, `frontend/src/main.tsx:29`). Sessions end after eight hours by default (`backend/src/auth/auth-config.ts:175`) and at every backend restart (`backend/src/auth/session-store.ts:49-51`).

The app protects a draft in the rare case, an edit conflict (`frontend/src/components/TaskForm.tsx:393-395`). It also asks before archiving, which can be undone (`frontend/src/components/TaskForm.tsx:563-574`). I found no test that closes a changed form.

**Fix:** ask before closing a changed form, and keep the draft in `sessionStorage` until it is saved or discarded.

### 3. After an upgrade, a newly opened page can still run the old app (severity medium, likelihood medium)

Nginx sends `index.html` without a cache rule (`frontend/nginx.conf:49-56`), while the app files it names are cached for seven days (`frontend/nginx.conf:58-60`). The browser then decides for itself how long the page is fresh, commonly a tenth of the file's age (*inference*, not measured). The older the image, the longer the old app survives.

I reproduced this with the same cache headers in Chromium 161, for an image built ten days earlier. After the upgrade, a new tab ran the old app and sent no request at all. With `no-cache`, the new tab got the new app. A manual reload also helps, and the README asks for one (`README.md:33`), but a security fix in the app may not reach someone who never reloads.

The browser edition already sends `no-cache` (`aws/demo/demo.sh:161-162`). The smoke test checks cache headers only on assets (`kubernetes/scripts/smoke-test.sh:99-105`). On 2 January a board meant to run 1.0.7 "still showed 1.0.6" (`docs/backlog/BL-28.md:33`). This may be why (*inference*), yet that item proposes a version display instead.

**Fix:** `Cache-Control: no-cache` in `location /`, and one assertion in the smoke test.

### Smaller faults

- The browser edition replaces a board it cannot read, or one from a newer version, with an empty one (`frontend/src/demo/storage.ts:84-105`). A test expects this (`frontend/src/demo/server.spec.ts:64-68`). Save the raw text under another key first, because you keep real projects there (`docs/backlog/BL-71.md:25`).
- An export over 10 MB cannot be imported anywhere (`frontend/src/components/ManageBoard.tsx:99-107`), and an import gives every row a new id (`docs/KNOWLEDGE_MAP.md:121`). The JSON file is a useful emergency copy, not a backup.
- The recovery drill compares three tables and misses the new `board_backups` (`kubernetes/scripts/verify-disaster-recovery.sh:85-91`).

### Unexpectedly solid: do not rewrite

- **Board replacement** (`backend/src/board/board.service.ts:216-262`). One transaction takes the locks, compares the revision, keeps a copy, and deletes only what is in that copy.
- **The origin guard** (`backend/src/common/request-origin.ts:61-118`). It handles foreign host names, cross-site writes and form posts in about 60 lines.
- **Database wait limits** (`backend/src/database/pg-client.ts:25-66`, `backend/src/database/data-source.ts:58-83`). A connection that timed out is dropped, never reused inside an old transaction.
- **Large imports.** Validating a 10 MB file blocked the process for 0.55 seconds at most when I measured it. With sign-in on, only an admin's import is read at that size (`backend/src/configure-app.ts:187-198`).
- **Translations.** A missing key does not compile (`frontend/src/i18n/index.ts:12`).
- **Role mapping.** It ignores unverified email addresses (`backend/src/auth/roles.ts:54-61`).

## D. Agility & Process Redesign

The harness prevents real accidents, but on balance it now slows you down. Of the last 100 non-merge commits, 35 touch only documents, and so do 5 of the last 20.

**Keep**

1. **Tests against the real thing:** PostgreSQL 19 integration (`.github/workflows/ci.yml:39-73`), the real containers (`.github/workflows/ci.yml:137-368`) and the API contract check (`docs/KNOWLEDGE_MAP.md:216`).
2. **One worktree and port slot per agent,** with the merge check before every push (`scripts/worktree.sh:232-283`, `.githooks/pre-push:13-23`). Close its hole first: the slot sets neither `PORT` nor `DB_PORT` (`scripts/worktree.sh:238-247`), so an agent's migration can reach your real board (`docs/backlog/BL-93.md:7-8`).
3. **"Rules that must hold"** in `AGENTS.md`, plus independent review for data, sign-in and infrastructure.

**Cut or lighten**

1. **The roadmap as lock manager** (`scripts/check-roadmap.mjs:344-371,439-446`). Use an ordered list of at most five items, and let `After` mean a real prerequisite only. `merge-check` already finds conflicting branches.
2. **Approval of the exact commit for everything** (`docs/REVIEW.md:3,9`). A typo and a migration get the same ceremony.
3. **Byte budgets, the hand-written test counter and delivery bookkeeping** (`scripts/check-doc-facts.mjs:37-46,79-193,503-607`). Five of the eight budgeted documents are over 98% full, so a new true sentence pushes out an old one. That has already happened: the knowledge map lost the sentence that no test drives a browser against the real backend (`docs/DOC_DISTILLATION.md:28`).

**The #1 change: two lanes, chosen by path.** Today's rules stay for migrations, backend services, sign-in, drag code, import and storage code, dependencies, deployment files and CI. Everything else merges on green checks, without a backlog row, a reservation or a reviewer. By my path list, 17 of the 29 merges into `main` since 1.0.6 would have qualified, 8 of them documents only.

- **What it could bring back:** a "harmless" screen change breaks card order or loses input, and the browser tests stay green because they talk to a stub (A4).
- **Cheap containment, in three parts:**
  - The path list lives in a script, not in an agent's judgement.
  - One browser test drags a card on the real containers, reloads, and checks the order. Run it after the smoke test (`.github/workflows/ci.yml:234`) and as a `make` target, because you may merge without CI (`docs/WORKTREE_WORKFLOW.md:70`).
  - Every upgrade of your own board starts with a backup.

## E. Strategic Direction & Next-3-Month Architecture Choices

**Choose lane 1, the lean daily driver.** It is the only lane with a user, and what it lacks is small and known. Lane 2 means maintaining a second implementation, so freeze the browser edition: keep it online, use it, add nothing. Lane 3 serves nobody yet and works against the current design of one replica with sessions and rate limits in memory (`AGENTS.md:84`).

**Exclude for these three months:** Kubernetes, public internet exposure, several workspaces, machine tokens, a read-only role, the public announcement, and new features in the browser edition.

**Deployment: single-host Compose with TLS in front.** Every application setting in the public overlay already has a Compose variable (`kubernetes/overlays/public-ingress/kustomization.yaml:22-39` against `compose.yaml:69,71,78-79,84,95`), so this needs no backend code. You give up network policies and the built-in nightly job. `BL-92` plus one cron line replaces the job. The order is Google on `localhost` first, then TLS on a name that only your own network can reach. So decide `BL-77` for Compose, and leave `BL-27`, the public launch, for later.

**Timing**

- **`BL-67`, sessions in PostgreSQL: later.** A restart is today's way to remove somebody (`docs/backlog/BL-67.md:21`), so lasting sessions also need a revocation policy. Until then, raise `SESSION_TTL_SEC` to as much as seven days (`backend/src/auth/auth-config.ts:176,201`) and fix the draft loss in C2. The trigger is daily use of sign-in where sign-outs still hurt.
- **`BL-71`, labels: a real need in the wrong shape.** It records your own wish, one Flowboard that switches between projects (`docs/backlog/BL-71.md:25`). That is a project, not a label. If two projects are live at once, it goes ahead of `BL-62`, `BL-63` and `BL-64`. Until then, a second Compose project on another port gives you a second board without code, because each has its own data volume (`compose.yaml:1-2,138-139`).
- **`BL-44`, row-level security: not in this horizon.** Projects for one person do not need it.

## F. Forced-Choice Action Plan: Clean Up vs. Build Next

The queue offers `BL-62`, `BL-67`, `BL-93` and `BL-92` as ready. Do `BL-93` and `BL-92` first, and take the other two out of the queue.

### 1. Clean Up / Squash / Cut Now

1. Kubernetes out of `main`, once question 1 is answered (B1).
2. The viewer role, placeholders and dead settings, in one pull request (B3, B4, B5).
3. The two lanes, a five-item list instead of the dependency graph, and no bookkeeping checks (B2, D).
4. The API inputs that nobody sends (B6).
5. The previous-release schema rule, replaced by "back up before upgrading" (B7).

### 2. Build Next

| # | Item | Success criterion that can fail | Smallest first step |
| --- | --- | --- | --- |
| 1 | **A board that cannot be lost by accident:** `BL-92`, `BL-93` and the three fixes in C | With made-up data, note `X-Board-Revision` from an export, run `docker compose down --volumes`, restore, and get the same revision. A plain start does not answer on the computer's network address. Escape on a changed form asks first. The page is served with `no-cache` | Save your own board with `pg_dump` before any other work |
| 2 | **Sign-in proven with Google on `localhost`,** and one browser test on the real containers | A listed account gets in and an unlisted one is refused. A draft survives a backend restart. The browser test fails when you break the move endpoint on purpose | Register `http://localhost:3100/api/auth/callback` with Google, and start a throwaway board in slot 1 with a matching `OIDC_REDIRECT_URI`, which the slot does not set |
| 3 | **Seven days on a real phone** (`BL-61`), with no new phone screens meanwhile | At least five of the seven days have a dated note, and the week ends in ship, revise or retire. Fewer notes mean the phone is not the priority | Open the board to your home network on purpose for that week, or use Todoviestin as a stand-in |

### 3. Park Indefinitely

| Items | What brings them back |
| --- | --- |
| `BL-27`, `BL-66`, `BL-77` in their cluster form | Somebody outside your network needs access |
| `BL-43` | A named script or system needs the API |
| `BL-44` | A second team |
| `BL-34` | Two real people with the same name |
| `BL-91` | Nothing: delete it with the role |
| `BL-21`, `BL-72`, `BL-73`, `BL-74`, `BL-75` | 1,000 archived or 300 active tasks (`docs/backlog/BL-21.md:32`) |
| `BL-67` | Daily sign-in where sign-outs still hurt |
| `BL-62`, `BL-63`, `BL-64` | The result of the phone week. `BL-62` also closes an accessibility gap (`docs/backlog/BL-62.md:5`), so it comes first if somebody cannot drag |
| `BL-71` | Two projects live at the same time |
| `BL-68`, `BL-69` | You decide to announce. Choose the licence now anyway: the public repository has none (`docs/backlog/BL-68.md:5`) |
| `BL-28`, `BL-76` | One observed annoyance, or a second person who wants to try it |

## Closing Block

### 1. Confidence

| Section | Confidence | Why |
| --- | --- | --- |
| A | High | It rests on Git history, specs and code. The ranking is judgement |
| B | High for dead code, Medium for Kubernetes | I searched for every use of the dead code, but I cannot see whether a cluster is running |
| C | High | All three follow from code I read, and I reproduced the third with a stand-in server. I did not test a running Flowboard |
| D | Medium | The 17 of 29 depends on my path list, and the speed gain is an estimate |
| E | Medium | The lane is clear. `BL-71` and Kubernetes depend on your answers |
| F | Medium | The first two items to build are firm. The rest depends on the phone week |

### 2. Files opened

- **Backend:** all of `backend/src/` except the four small module files for assignees, board, states and tasks. Also the migration lookup in TypeORM's `MigrationExecutor.js`.
- **Frontend:** all application code in `frontend/src/`, the styles `shell`, `filters` and `board`, and parts of `dialog`. Also `index.html`, `nginx.conf`, `Dockerfile`, the Vite and Playwright settings, both `package.json` files and `public/manifest.json`.
- **Tests, for specific questions only:** `frontend/e2e/{fixtures,phone.spec,form.spec,crud.spec}.ts`, `frontend/src/demo/{server,oldBoards}.spec.ts`, `frontend/src/i18n/fi.spec.ts` and `frontend/src/components/Modal.spec.tsx`.
- **Deployment:** `compose.yaml`, `.env.example`, `Makefile`, `.githooks/pre-push`, `.github/workflows/ci.yml`, everything in `aws/`, and the Kubernetes manifests except the services, namespace and backup volume.
- **Kubernetes scripts:** all read, but only parts of `validate-manifests.sh`, `verify-disaster-recovery.sh` and `test-backup-scripts.sh`.
- **Process and docs:** `AGENTS.md`, `README.md`, `KUBERNETES.md`, `docs/{ROADMAP_BACKLOG,KNOWLEDGE_MAP,AWS,DOC_DISTILLATION,REVIEW,WORKTREE_WORKFLOW,FACTS}.md`, `docs/adr/0001-protect-attention.md`, all 24 specs in `docs/backlog/`, `scripts/{check-roadmap,check-doc-facts}.mjs` and `scripts/worktree.sh`.
- **Not opened:** `docs/audit/`, `.env`, `.worktree.env`, `kubernetes/secret.yaml`, `docs/AUDIT_REPORT.md`, `docs/DELIVERED.md`, `docs/workshop/` and `CHANGELOG.md`.
- **Limits of the blind audit:** the roadmap (`docs/ROADMAP_BACKLOG.md:97-108`) and `docs/backlog/BL-77.md:5` summarise earlier outside reviews, and the second says that they advised Compose, as I do. My session also loads one-line notes from earlier reviews of this repository. I used neither as evidence.
- **What I ran:** read-only Git and search commands, plus small scripts in a temporary folder. One timed the import checks with the already built backend code, and one tested browser caching. I ran none of the project's tests, builds or checks.

### 3. Questions for the maintainer

1. Does anything run on the cluster at `10.15.10.4` today, and would you miss `kubernetes/` if it lived only in a tag?
2. Which is your real board: the one in Compose, or Todoviestin in a browser? The backup goes there first.
3. Will a named second person sign in before April? If not, roles and the launch gate can wait.
4. Do you have two projects live at the same time? If so, `BL-71` as projects becomes the next feature.
5. May a plain `docker compose up` answer only on your own computer from now on?
