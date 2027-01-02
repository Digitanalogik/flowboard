# Flowboard — Strategic, Agility & Legacy-Pruning Audit (v4)

**Auditor:** independent Principal Software Architect / Staff Security Engineer / engineering-lead pass (AI agent).
**Target:** `/home/tatu/Code/flowboard-worktrees/audit-deepseek` at `5ef80eb` (`main`, 2027-01-02, post-`v1.0.8`).
**Method:** strictly read-only. No file in the repository was created, modified or deleted; no mutating git/npm/Docker/build command was run. `docs/audit/` was **not opened** (blind audit). `.env` and `kubernetes/secret.yaml` were **not opened** (only the committed `.env.example`). Line citations come from files I opened; anything unopened is marked *inference* or listed under "not opened" in the Closing Block.

**Baseline re-verified (not taken on trust):**
- `node scripts/check-doc-facts.mjs` → `Facts: 111 source files / 16,265 LOC, 181 backend unit cases, 181 integration, 276 frontend unit, 74 E2E, 28 routes, tag 1.0.8` — 0 errors, 0 warnings.
- `grep` of route decorators across `backend/src/**/*.controller.ts` → **28** exactly, spread 8 tasks / 5 states / 4 assignees / 4 auth / 4 board / 3 health, no undocumented controller.
- `wc -w` of `docs/**/*.md` excluding `docs/audit/` → 35 files, 24,693 words; plus root `AGENTS.md`, `README.md`, `KUBERNETES.md`, `CHANGELOG.md` gives the ~32.6k total.
- `docs/backlog/*.md` → 24 open specs; distinct `BL-*` IDs across delivered/roadmap/changelog/audit/backlog → **85**; distinct `AUD-*` in `docs/AUDIT_REPORT.md` → **49**.
- Last 20 commits: **5 are docs-only** (25 %).
- `docs/ROADMAP_BACKLOG.md:3` still says "rolled up through `18192a2`" while HEAD is `5ef80eb` — the register's own currency claim is two merges stale.

---

## A. Executive Reality Check & Strategic Crossroads

**What Flowboard actually is at 16.3k LOC / 28 routes.** A single-tenant, single-replica, trusted-LAN-first Kanban with a genuinely mature *craft* layer (row-locked ordering, deferrable uniqueness, contract-tested OpenAPI, 712 test cases), carrying — before it has a single external user — **three deployment stories** (Compose, Kustomize base + 2 overlays, AWS demo + dev-server), **two product surfaces** (the server app and the static "Todoviestin" demo with its own 475-line API re-implementation), **two UI languages**, and **a governance layer larger than the app's own source in words** (≈2.0 doc words per code line).

### Top 5 blind spots, tensions and mismatches

**A1 · Product: the project is three products, and the one with a real user is the one without backups.**
*Claim:* effort is split across a server app, a browser-only demo backend, and an AWS "dev server", while the only board holding data anyone cares about (the maintainer's, on Compose in the primary checkout) has **no backup command at all**.
*Evidence:* `docs/backlog/BL-92.md:5` — "The cluster has checked backups and a rehearsed restore. An installation started the way the README says, with Compose, has no command for either"; backup tooling exists only under `kubernetes/base/backup-cronjob.yaml` and `kubernetes/scripts/`; the daily driver is started the Compose way (`README.md:15-31`, `AGENTS.md:23`). Meanwhile `frontend/src/demo/server.ts` is 475 lines of second API (`frontend/src/demo/` totals ~1,050 lines) and `aws/dev-server/server.sh` is 468 lines.
*Cost:* the first real data-loss event costs the maintainer the board this codebase exists to protect, while ~1,400 lines of backup/DR harness protect a cluster nobody runs.

**A2 · Architecture: compatibility obligations were written for users who do not exist.**
*Claim:* the repo's hardest schema rule — *"the previous release must still run on the new schema"* (`AGENTS.md:53`) — protects a lineage whose previous releases include images that **ignore sign-in**.
*Evidence:* `README.md:58` — "Images up to 1.0.6 do not check this: everyone the provider lets in can read the whole board"; yet `kubernetes/overlays/public-ingress/kustomization.yaml:30-32` exists solely so that "the pinned application tag (1.0.8) carries the BL-48/BL-49/BL-53 auth code"; `AGENTS.md:84` freezes the backend at one replica with `Recreate` because sessions and rate limits live in memory (`backend/src/auth/session-store.ts:44-54`).
*Cost:* every migration pays a compatibility tax, every release pays a rollback rehearsal against an image you would never want to roll back to, and one overlay exists only to work around that lineage.

**A3 · Security: the role model is half-built in three directions at once.**
*Claim:* three roles, two distinct powers, one unused scope array, and a viewer blocked only from writing while the UI still offers every write control.
*Evidence:* `backend/src/auth/roles.ts:4-6` (viewer < member < admin), `backend/src/auth/auth.guard.ts:104-109` (writes need `member`), `backend/src/board/board.controller.ts:70-74` (import/backups additionally need `admin` — the *only* admin-only capability), `backend/src/auth/request-principal.ts:10-11` (`scopes` "reserved for BL-43", `workspaceId` "single workspace until BL-44"), `docs/backlog/BL-91.md:5` ("The UI currently offers Save, Archive and Delete, and only the server explains that the viewer cannot use them"), `docs/KNOWLEDGE_MAP.md:146`.
*Cost:* authorization must be reasoned about in four places (`roles.ts`, `auth.guard.ts`, controller-level `hasRole`, and the client's `principal.roles.includes('admin')` at `frontend/src/App.tsx:416`) for a capability set a solo board never exercises; and the OpenAPI contract advertises `scopes`/`workspaceId`/`actorType: 'service'` that nothing reads.

**A4 · Operations: the supported deployment path and the used deployment path are crossed.**
*Claim:* the Kubernetes path is the most expensive to keep true and the least used, and its public overlay targets an archived controller.
*Evidence:* `docs/backlog/BL-77.md:5` — "The current overlay assumes the retired community ingress-nginx controller"; `kubernetes/overlays/public-ingress/ingress.yaml:20-24` (`ingressClassName: nginx` plus controller-specific annotations), `kubernetes/overlays/public-ingress/kustomization.yaml:41-47` (image tags), `kubernetes/scripts/validate-manifests.sh` (556 lines) and `verify-disaster-recovery.sh` (436 lines) that CI runs on every push (`.github/workflows/ci.yml:75-89`, `:112-135`), while `docs/AWS.md:3` records the AWS scripts were run twice and are frozen under a one-week bill check.
*Cost:* CI minutes and mental budget keeping green a manifest that cannot be applied as written on any maintained controller, while `BL-27` blocks on exactly that.

**A5 · Process: the governance harness costs more than the app changes it guards.**
*Claim:* for a solo maintainer driving AI agents, the fixed pre-edit reading load is ~40 KB of prose plus a 5-section spec schema, DAG hygiene, write-path reservations and doc byte budgets — and it still cannot keep the prose true.
*Evidence:* `AGENTS.md:5-14` (reading map), `docs/KNOWLEDGE_MAP.md` (21,500-byte budget in `scripts/check-doc-facts.mjs:33-42`), `docs/REVIEW.md` (4,000-byte budget), `docs/WORKTREE_WORKFLOW.md` (6,000-byte budget), `docs/ROADMAP_BACKLOG.md:134-138` (5-section specs, `**Split:**`/`**Parent:**` tokens, cell-length limits, overlap failure rules), enforced by `scripts/check-roadmap.mjs` (578 lines) + `check-roadmap.test.mjs` (798) + `check-doc-facts.mjs` (749) + `worktree.test.mjs` (831), all inside `make verify` (`Makefile:84-88`). Staleness it did not catch: `.env.example` never mentions `SESSION_COOKIE_NAME`, `CSRF_COOKIE_NAME`, `AUTH_TX_COOKIE_NAME` (read by `backend/src/auth/auth-config.ts:209-223`) or `ENABLE_SWAGGER` (read by `backend/src/configure-app.ts:248-250`); `docs/ROADMAP_BACKLOG.md:3` is two merges behind HEAD; `docs/FACTS.md:23` (release snapshot, 14,938 LOC) contradicts today's 16,265 LOC by design.
*Cost:* each agent invocation spends its first ~10-15 % of context on meta-documentation, and the two checks that would catch real drift (schema diff, OpenAPI diff) already exist elsewhere.

---

## B. Zero-User Legacy & Pruning Audit

With zero external deployments, "keep the previous release working" and "never break an existing 1.0.x" are costs with no beneficiary. Below is what can be cut or squashed today, grouped by the charter's three axes.

### B1 · Schema, migrations and speculative auth/tenancy placeholders

- **Three migrations, two of which are already a squashed baseline.** `InitialSchema1710000000000` is explicitly a BL-33 squash (`backend/src/database/migrations/1710000000000-InitialSchema.ts:3-9`), `ActivePositionMetadata1710000001000` only inserts the `typeorm_metadata` row the generated column needs, and `BoardBackups1710000002000` creates one table (`backend/src/database/migrations/1710000002000-BoardBackups.ts:11-21`); all three are registered in `backend/src/database/data-source.ts:104-108`. At N=0 you can fold 1000 and 2000 into 0000 and ship **one** migration. The only thing lost is two `down()` steps nobody will run.
- **Compatibility for old images.** `AGENTS.md:53` ("the previous release must still run on the new schema") plus the rollback rehearsal in `docs/ROADMAP_BACKLOG.md:91` and `kubernetes/scripts/verify-disaster-recovery.sh`. Keep the *restore* guarantee (`BL-92.md:26`: "An archive made with the previous release restores into the current one"); drop the *roll-back-the-image* guarantee, which for ≤1.0.6 means rolling back to a release with no auth (`README.md:58`).
- **Placeholders that never became behaviour.** `RequestPrincipal.scopes` and `.workspaceId` (`backend/src/auth/request-principal.ts:10-11`), `actorType: 'service'` (`:3`), `TRUSTED_LAN_PRINCIPAL.workspaceId = 'default'` and `scopes: ['*']` (`:33-38`), `DEFAULT_WORKSPACE_ID` (`backend/src/auth/auth.service.ts:43`), the same two fields on `SessionRecord` (`backend/src/auth/session-store.ts:9-10`) and on the client type (`frontend/src/types.ts:120-121`). Nothing reads them; they are copied through four DTOs/records and into the OpenAPI schema.
- **`viewer` + `OIDC_UNMAPPED_ACCESS=viewer`.** The only way to become a `viewer` is to be unmapped with that knob on (`backend/src/auth/auth-config.ts:64-77`, `backend/src/auth/roles.ts:62`); a viewer can read everything, gets `403` on writes from the guard (`auth.guard.ts:104-109`) but is shown every write control (`BL-91.md:5`). With N=1 that is a mechanism with no user; deleting it also deletes BL-91.
- **Dead knobs.** `OIDC_POST_LOGOUT_REDIRECT_URI` is URL-validated at boot and never consumed (`backend/src/auth/auth-config.ts:85-86`, `:129-135`; `compose.yaml:85-86`; `KNOWLEDGE_MAP.md:75`). `SESSION_COOKIE_NAME`, `CSRF_COOKIE_NAME`, `AUTH_TX_COOKIE_NAME` are configurable (`auth-config.ts:209-223`) while the SPA hard-codes `fb_csrf` (`frontend/src/api.ts:30`) — a knob that breaks every write if set (see C1-b), and is not even in `.env.example`.
- **`admin` vs `member` parity.** They differ only in import/backups/restore (`board.controller.ts:70-74`) and in the UI's `canImport` gate (`App.tsx:416`). That is a real capability, so keep the role — but stop implying a broader matrix exists.

### B2 · Dual implementations and product surface

- **`frontend/src/demo/server.ts` (475 lines) is a second backend with no shared contract test.** It re-implements task CRUD, move, archive/restore, state CRUD + reorder + delete-with-move, assignee CRUD, per-column capacity, name uniqueness, optimistic-version conflicts and the 201/204 status mapping (`demo/server.ts:115-466`), with the only sync guarantee a comment (`demo/server.ts:25-30`). Drift already exists: the demo never checks `description` ≤ 20 000 (`tasks.dto.ts:59-63`), never validates colours as hex (`assignees.dto.ts:21-24`, `states.dto.ts:36-38`) and uses UTF-16 `.length` for limits (`demo/server.ts:48-53`) while the DTOs use validator's code-point counting.
- **A third copy of the same limits lives in `frontend/src/boardFile.ts` (244 lines) against `backend/src/board/board.dto.ts` (210 lines).** The comment at `boardFile.ts:60-61` says "The limits follow the backend's `board.dto.ts`", and the `satisfies Record<keyof WorkflowState, Check>` at `boardFile.ts:115` only guards *field names*, not limits. For a whole-board import format with one producer and one consumer this is acceptable; with three consumers it is a maintenance tax until the first drift incident.
- **Bilingual UI is the cheapest thing in the new surface — keep it.** `type Text = keyof typeof fi` (`frontend/src/i18n/index.ts:12`) makes a missing Finnish string a build error; `fi.ts` is 380 lines. The weak spot is `tServer` (`i18n/index.ts:67-72`), a heuristic that replaces the *first* number in an English server message with `{max}` and looks it up: a message with two numbers, or changed wording, silently falls back to English.
- **Phone tab/MoveMenu surface is small (~220 lines of hooks/components) but the media query is duplicated into four stylesheets** (`frontend/src/hooks/usePhoneLayout.ts:8-10` names `board.css`, `card.css`, `toast.css`, `demo.css`), with no test tying the CSS copy to the JS constant.
- **Three deployment targets.** Compose (139 lines) + Kustomize base/overlays (9 manifests, ~800 lines) + 5 K8s scripts (~1,600 lines) + AWS (2 templates, 2 scripts, ~750 lines) + `KUBERNETES.md` (24.7 KB) + `docs/AWS.md`. At N=0 the only target that has ever run the maintainer's real board is Compose (`README.md:15-31`, `AGENTS.md:23`).

### B3 · Infrastructure, scripts and docs

- **`kubernetes/overlays/public-ingress/`** exists to serve `BL-27`, and by its own spec assumes a retired controller (`BL-77.md:5`; `ingress.yaml:20-24`). Keeping it validated on every CI push is ceremony in service of an undecided deployment.
- **`scripts/worktree.sh` (734 lines) + `worktree.test.mjs` (831 lines)** = 1,565 lines of slot/lock/merge orchestration for one maintainer, and `tools/worktree-command-generator.html` (283 lines) is a static re-statement of the same command surface. The slot mechanism itself is high-value for BL-93; the *testing and HTML* around it is not.
- **History in the search path.** `docs/workshop/Flowboard-tyopaja-2027-01-01.md`, `docs/AUDIT_REPORT.md` (98 lines) and `docs/audit/` are already labelled "history, leave out of searches" (`AGENTS.md:16`) — every agent still greps through them.

### Ranked Delete / Squash / Simplify table

| # | Action | Path(s) | Why safe while users = 0 | Drag that disappears |
| --- | --- | --- | --- | --- |
| 1 | **Squash** 3 migrations → 1 | `backend/src/database/migrations/1710000001000-ActivePositionMetadata.ts`, `…2000-BoardBackups.ts` → fold into `1710000000000-InitialSchema.ts`; `backend/src/database/data-source.ts:104-108` | No installed database exists to migrate; `schema.spec.ts` only asserts an empty diff after migrating the registered set (`KNOWLEDGE_MAP.md:95`) | 2 files, the `down()` metadata dance, one "which branch holds the migration lock" reservation |
| 2 | **Delete** "the previous release must run on the new schema"; keep "previous backups restore" | `AGENTS.md:53`, `docs/ROADMAP_BACKLOG.md:91`, `kubernetes/scripts/verify-disaster-recovery.sh` | Rolling back to ≤1.0.6 means rolling back to no auth (`README.md:58`); BL-92's restore criterion keeps the valuable half | A rollback rehearsal and a constraint on every future migration |
| 3 | **Delete** speculative auth/tenancy fields | `backend/src/auth/request-principal.ts:3,10-11,33-38`; `auth.service.ts:43`; `session-store.ts:9-10`; `frontend/src/types.ts:120-121`; `backend/src/auth/auth.dto.ts` | Nothing reads them; they are inert copies | 4 fields × ~10 files plus 4 OpenAPI columns that promise tenancy |
| 4 | **Delete** the CSRF/session cookie-name knobs (keep fixed names) | `backend/src/auth/auth-config.ts:209-223`; `frontend/src/api.ts:30` | The SPA already hard-codes `fb_csrf`; the knob can only break writes (C1-b) | A silent "every write is 403" trap; `BL-67.md:23` already asks for this |
| 5 | **Delete** `OIDC_POST_LOGOUT_REDIRECT_URI` and `OIDC_UNMAPPED_ACCESS=viewer` (+ `viewer`) with BL-91 | `auth-config.ts:64-77,85-86,129-137`; `roles.ts:6,62`; `auth.guard.ts:104-109`; `docs/backlog/BL-91.md` | One board, one owner; sign-out is local | A role, a config branch, a roadmap item, and the "viewer sees write buttons" defect class |
| 6 | **Delete / move** the retired-controller overlay until BL-77 answers | `kubernetes/overlays/public-ingress/*`, references in `kubernetes/scripts/validate-manifests.sh` | It cannot be applied as written on a maintained controller (`BL-77.md:5`) | A CI step and two manifests kept "valid" for a decision not made |
| 7 | **Simplify** the backlog: row + falsifiable sentence + intended files; drop 5-section specs, DAG monotonicity, cell limits, overlap failure | `docs/backlog/*.md` (24), `docs/ROADMAP_BACKLOG.md:133-138`, `scripts/check-roadmap.mjs`, `scripts/check-roadmap.test.mjs` | No second writer exists to collide with; `make merge-check` already trial-merges | ~10-15 KB of reading per task and ~1,400 lines of checker + tests |
| 8 | **Delete** `tools/worktree-command-generator.html` and wording-only worktree tests | `tools/`, `scripts/worktree.test.mjs` | Duplicate of a CLI that is right there | 283 lines + a large test surface guarding the tool, not the app |
| 9 | **Freeze** the AWS dev-server path after the 2027-01-10 bill check | `aws/dev-server/*`, `docs/AWS.md:3` | It is a throwaway test machine by its own rules (`docs/AWS.md:31`) | 468-line script + template + a docs section that must stay current |
| 10 | **Keep, do not rewrite**: OIDC/JWT plumbing, `request-origin.ts`, `pg-client.ts`, `common.ts` error mapping | see C2 | These are the parts that are actually right | — |

---

## C. Deep Code & Security Review (new + core surface)

### C1 · Three sharpest concrete failure modes, ranked severity × likelihood

**C1-a · Phone "Add task" creates in the first column, not the visible one (functional; hits every non-first tab).** *(High severity × high likelihood)*
`frontend/src/pages/Board.tsx:294` opens the editor with `stateId: shownStates[0].id`, but `shownStates` is simply `states` in board order unless a state filter is set (`frontend/src/hooks/useBoardFilters.ts:46-52`), while the column actually on screen is `tabs.currentId` (`frontend/src/hooks/useStateTabs.ts:26`, rendered at `Board.tsx:245`). On a phone the per-column add button is removed (`Board.tsx:270`: `onAdd={phone ? undefined : …}`), so the fixed `+` is the only creation path — and after swiping to "In Progress" it silently creates in "ToDo". The E2E suite encodes the behaviour as expected and only ever adds from the first tab (`frontend/e2e/crud.spec.ts:174`: *"A phone held upright has one Add button, and it adds to the first state."*). Impact: work lands in the wrong column on the layout the next release is named after (`docs/ROADMAP_BACKLOG.md:43-45`, `docs/backlog/BL-61.md:5`), with no toast saying which column received it. Fix: `stateId: tabs.currentId ?? shownStates[0].id`, plus a Playwright case that swipes before adding.

**C1-b · The CSRF cookie name is configurable on the server and hard-coded in the browser (config; silently fatal if touched).** *(High severity × low likelihood, zero cost to remove now)*
`backend/src/auth/auth-config.ts:214-218` names the CSRF cookie from `CSRF_COOKIE_NAME` (default `fb_csrf`); `frontend/src/api.ts:30` reads the literal `'fb_csrf'`. Setting the variable leaves reads working and turns every write into `403`, which the client renders as *"You do not have permission to perform that action."* (`frontend/src/api.ts:89-91`) — the user is told they lack permission when the deploy is misconfigured. The same pattern exists for `SESSION_COOKIE_NAME`/`AUTH_TX_COOKIE_NAME`, and none of the three appears in `.env.example`. It is already queued as a step of `BL-67` (`docs/backlog/BL-67.md:23`); deleting the knobs today is cheaper than carrying the trap until that item lands.

**C1-c · After an import, every other open client holds dead ids until its next poll.** *(Medium severity × medium likelihood)*
`BoardService.replace` mints new UUIDs for every state, assignee and task (`backend/src/board/board.service.ts:78-82`, applied at `:269-270`), and the `X-Board-Revision` precondition only protects the *importing* client's view (`board.service.ts:225-229`). The comment claims "a page that was open before the import knows only the old ones, so its drag, form or delete cannot hit anything on the new board" (`board.service.ts:76-79`) — true for *safety*, not for *experience*: another tab keeps the old list for up to the 10 s poll (`frontend/src/pages/Board.tsx:77`) or the 15 s `staleTime` (`frontend/src/main.tsx:29-33`), so its next drag, quick-assign or save gets `404 Task not found` from `lockTaskAndStates` (`backend/src/tasks/tasks.service.ts:488-490`) and surfaces as an error toast / cancelled drag (`frontend/src/hooks/useBoardDrag.ts:223-247`). Related hygiene: `board_backups` keeps 10 full copies with no byte or age bound and stores the board in a plain `json` column (`board.service.ts:23`, `:231-246`; `1710000002000-BoardBackups.ts:19`), so a board near the 10 MB import cap can put ~100 MB into the database. Cheapest mitigations: expose a board epoch/revision in list responses (or force one quick refetch after any 404), and cap each backup row by size or add an age cutoff.

*Lower severity, still worth a line:* `BoardService.restore` skips `checkBoard()` (`board.service.ts:200-210` vs `:178-181`). Today the only producer of backups is `readBoard` itself, so this is safe; it becomes a landmine the day `MAX_ACTIVE_TASKS_PER_COLUMN` or `MAX_WORKFLOW_STATES` is lowered, because the restored board would violate a limit nothing re-checks.

### C2 · What looks unexpectedly solid — do **not** rewrite

- **`backend/src/common/request-origin.ts`** is the best-engineered new module: Host allowlist with IP literals exempted (`:61-87`), `X-Forwarded-Host` deliberately ignored (`:77`), origin required on writes only (`:89-106`), non-JSON bodies refused *before any parser exists* (`:39-46`, `:108-115`), mounted ahead of the body parsers and the router (`configure-app.ts:216-227`), and honest about its own blind spot (scripts send no `Origin`, `:48-60`).
- **`backend/src/database/pg-client.ts`** works around a real `pg` behaviour — a client-side `query_timeout` leaves the connection bound to an aborted transaction and it returns to the pool (`:8-24`) — by ending the socket, wired into both the runtime pool (`data-source.ts:132`) and the dedicated readiness pool (`health/health.controller.ts:40-77`). The whole timeout ladder is coherent and justified (`data-source.ts:58-83`).
- **`BoardService.replace` gets its lock order right.** `lockAllWorkflowStates(manager, 'FOR UPDATE')` takes the advisory lock and `FOR UPDATE` on `workflow_states` ordered by id (`common.ts:448-467`), then re-reads states → assignees → tasks under lock (`board.service.ts:223-224`, `readBoard` at `:88-101`), matching the task-write path (`tasks.service.ts:495-513`). The revision is a hash over exactly what the export returned (`board.service.ts:159-164`), and the replacement is one transaction that snapshots the old board first (`:220-262`). This is the surface most likely to be broken by a "simpler" rewrite.
- **The hand-rolled OIDC relying party** avoids a dependency without taking shortcuts: asymmetric-only algorithm allowlist with `none`/`HS*` refused (`backend/src/auth/jwt.ts:34-45`), key type matched to algorithm (`:152`), issuer/aud/azp/exp/iat checked (`:194-232`), constant-time nonce (`:234`), one JWKS refresh on unknown `kid` (`auth.service.ts:394-397`), discovery issuer compared to the configured issuer (`oidc-client.ts:64-74`), 4xx vs outage distinguished (`:127-135`), state stored hashed and single-use with browser binding (`session-store.ts:128-141`), `returnTo` normalised against protocol-relative escapes (`return-to.ts:38-52`). If `PUBLIC_INTERNET_MODE` is ever turned on, leave this alone.
- **`boardFile.ts` and `board.dto.ts` are honest mirrors**, including the awkward parts (emoji-aware length counting at `boardFile.ts:69-78`, calendar-date validation on both sides, `MAX_POSITION`/`MAX_VERSION` at `board.dto.ts:29-32`). The `satisfies` check is a good cheap canary.
- **The demo is small, isolated and not in the production bundle.** `frontend/vite.demo.config.ts:8-9` — "`src/main.tsx` never imports it"; `App.tsx:117-126` isolates the edition through an `Edition` prop; `demo/server.spec.ts` is 256 lines. The drift I found is in validation breadth, not in behaviour that breaks the demo.

---

## D. Agility & Process Redesign (solo maintainer + AI agents)

### Keep (3) — the guardrails that actually stop agent regressions

1. **The database invariants, as executable rules, not prose.** Lock order by ascending UUID, targeted column `UPDATE` instead of `save(loadedEntity)`, bulk renumber that leaves neighbours' `version`/`updated_at` alone, deferrable uniqueness. Evidence they work: `backend/src/common.ts:432-467`, `backend/src/tasks/tasks.service.ts:236-279`, `:602-621`, `backend/src/states/states.service.ts:152-180`. Agents reach for `repository.save()` and row-by-row loops by default; these rules plus the integration suite are the highest-ROI thing in the repo. (`AGENTS.md:51-59` states them; encoding more of them as tests would let the prose shrink.)
2. **The OpenAPI ↔ TypeScript contract gate.** `npm run openapi:check` (`backend/package.json:7`, `scripts/check-openapi.test.mjs`) plus `make openapi-check` inside `verify` (`Makefile:88`). When one agent edits a Nest DTO and another edits `frontend/src/types.ts`, this is the only check that catches the split, and it costs seconds.
3. **The self-migrating schema test and the disposable-PostgreSQL integration job.** `schema.spec.ts` asserting an empty diff after migrate/revert/migrate (`KNOWLEDGE_MAP.md:95`) and `.github/workflows/ci.yml:39-73`, plus `compose-smoke`'s executable PSS assertions (`.github/workflows/ci.yml:169-231`). These turn doctrine ("`synchronize` off", "read-only rootfs") into failures.

### Cut or lighten (3) — the biggest ceremony, token tax and false safety

1. **The structured backlog: 24 five-section specs, `**Split:**`/`**Parent:**` tokens, cell-length limits, priority monotonicity, write-path overlap failure.** `docs/ROADMAP_BACKLOG.md:133-138`, `scripts/check-roadmap.mjs` (578 lines) + `check-roadmap.test.mjs` (798 lines), all inside `make verify`. The overlap rule solves *parallel writers*, which does not exist for one maintainer plus one agent. Keep the table (it is a good index), keep `After` as a plain note, drop the schema and most assertions.
2. **The per-item independent-review apparatus: `ws-review` shadow worktrees, a named reviewer, and the "someone who did not write it approved exactly this commit" gate.** `docs/REVIEW.md:9-19`, `docs/WORKTREE_WORKFLOW.md:18,83-92`, `scripts/worktree.sh:381-421`. For a solo owner every commit already passes through the same eyes; what still earns its keep is a *second model session on the diff* for the listed high-risk areas (`AGENTS.md:95`). Keep that, drop the worktree/slot/approval choreography around it.
3. **The documentation budget machinery as a CI gate.** `scripts/check-doc-facts.mjs` (749 lines + 420 test lines), byte budgets at `:33-42`, `--strict` inside `verify` (`Makefile:74-76`). It polices length and cross-links, not truth: it did not catch `.env.example` missing four live variables or `ROADMAP_BACKLOG.md:3` being two merges stale. Keep `--write` for `docs/FACTS.md` (one home for counts) and one grep for "living doc cites a delivered item"; drop the rest.

### The #1 workflow change

**Make the test the spec.** Delete the 5-section spec schema and the `docs/backlog/<BL-id>.md` requirement: an item becomes a roadmap row with a one-sentence falsifiable acceptance criterion plus a list of intended files, and the first commit is the failing test (the repo already writes failing tests first — `docs/WORKTREE_WORKFLOW.md:60`). Move the row to `docs/DELIVERED.md` in the same commit as today (`AGENTS.md:92`), without the SHA/char-limit/audit-ID bookkeeping.

*Failure mode this re-introduces:* an agent starts before the contract is written down, so it "fixes" the wrong behaviour or wanders into adjacent files; and with no declared write paths two branches can touch the same file. *Cheap containment that already exists:* slot isolation with its own ports and Compose project (`scripts/worktree.sh:232-260`, `docs/WORKTREE_WORKFLOW.md:83-92`) stops the dangerous half (touching the maintainer's live board — BL-93); `make merge-check` trial-merges before push (`Makefile:19-21`); one line in the workstream issue naming the files restores the reservation for free. *Expected gain:* ~10-15 KB less prose per task, two fewer CI scripts and their failure modes, and no change to the DB/auth/contract/integration gates that actually protect data.

---

## E. Strategic Direction & Next-3-Month Architecture Choices

**Lane to take: (1) lean N=1 / small-team daily driver — with (2) as a zero-cost by-product, and (3) explicitly out.**

*Why (1).* Every signal in the repo says the maintainer's own board comes first: `docs/adr/0001-protect-attention.md:9` ("Flowboard is the maintainer's own board first"), `AGENTS.md:23` treats the live board as the thing agents must not touch, `docs/ROADMAP_BACKLOG.md:41` gates the next release on "one week of daily use", and `docs/backlog/BL-76.md:45` puts "one team at home or on a LAN" as the first identity option. Lane (2) already pays for itself as a static page (`README.md:88`); lane (3) has no user, no cluster and no second team.

*What must be explicitly excluded for the next 3 months:*
- **Multi-workspace / RLS (`BL-44`)** — `docs/backlog/BL-44.md` step 1 says "Confirm a second team actually needs an isolated workspace" and calls the item design-only. It also has the largest schema blast radius on the board.
- **M2M API tokens (`BL-43`)** — no machine client exists; its `After` list (`docs/ROADMAP_BACKLOG.md:210`) makes it the most dependent item open.
- **Archive paging and card slimming (`BL-21` children)** — `docs/backlog/BL-21.md:30-46` supplies exact, measured triggers ("archive passes 1,000 tasks", "board passes 300"). Do nothing until one fires.
- **Labels (`BL-71`)** — `docs/backlog/BL-71.md` step 1 records the maintainer is still choosing between *labels* and *projects*, and "one Flowboard should switch between projects". That decision outranks the ticket.
- **Kubernetes as a supported target for now** — see below.

*Deployment question (Compose + TLS + Google OIDC vs K8s `BL-77`/`BL-27`).* Take **single-host Compose + TLS in front + Google OIDC**. Evidence: the README's own quick start is Compose (`README.md:15-31`); `docs/AWS.md:17-24` already chose one small machine with no open port and Session Manager; three outside reviews advised the same (`docs/backlog/BL-77.md:5`); the public-ingress overlay assumes the archived community controller and pins 1.0.8 images that must not be rebuilt (`ingress.yaml:20-24`, `kustomization.yaml:41-47`). So answer `BL-77` in writing as "Compose, one machine, TLS, Google", re-scope `BL-27`'s evidence list to that stack (its own step 1 allows a target change with an approved plan, `docs/backlog/BL-27.md:20`), and keep `kubernetes/` in the tree as best-effort or move it aside — but stop burning CI on a manifest you will not apply.

*Timing for the three named items:*
- **`BL-67` (PG sessions) — not now.** Its value is "a restart signs everyone out" (`docs/backlog/BL-67.md:5`); with N=1 on `restart: unless-stopped` (`compose.yaml:46,115`) that is a 30-second re-login. Its real cost is a migration plus a revocation-policy design the maintainer has explicitly deprioritised (`BL-67.md:22`). Do only step 5 (delete the cookie-name knobs, done in F-1-2) now; build the table when a second person is signed in or when public exposure makes restarts routine.
- **`BL-71` (labels) — after `BL-64`, and only if a second project actually shares one board.** If it ships, settle project-vs-label first (`BL-71.md` step 1), then the schema slice; it needs the migration lock, so serialize it against anything else touching `backend/src/database/`.
- **`BL-44` (multi-workspace RLS) — park indefinitely.** No second team exists, the item's own first step is a confirmation gate that is not met, and it still depends on `BL-43` and `BL-27`.

---

## F. Forced-Choice Action Plan

I am deliberately re-ordering `make check-roadmap`'s frontier, which currently offers BL-62, BL-67, BL-93 and BL-92. BL-62 is polish on screens that can already drag; BL-67 solves a restart inconvenience; **BL-93 and BL-92 are the two that protect the only real data in the system** and should go first.

### 1 · Clean Up / Squash / Cut Now (max 5)

| # | Item | Concrete change | Why now |
| --- | --- | --- | --- |
| 1 | **Squash to one migration + drop old-image compatibility** | Fold `1710000001000-ActivePositionMetadata.ts` and `1710000002000-BoardBackups.ts` into `1710000000000-InitialSchema.ts`; update `data-source.ts:104-108`; restate `AGENTS.md:53` as "previous *backups* restore, previous *images* need not roll back" | Zero databases exist; the only rule lost protects a release that ignores auth (`README.md:58`) |
| 2 | **Delete dead auth/tenancy surface and the cookie-name knobs** | Remove `scopes`, `workspaceId`, `actorType: 'service'` from `request-principal.ts`, `session-store.ts`, `auth.service.ts:43`, `types.ts:120-121`; remove `OIDC_POST_LOGOUT_REDIRECT_URI`; delete `SESSION_COOKIE_NAME`/`CSRF_COOKIE_NAME`/`AUTH_TX_COOKIE_NAME` and keep `fb_*` fixed; drop `OIDC_UNMAPPED_ACCESS=viewer` + `viewer` (and `BL-91`) | Removes C1-b outright and 4 phantom contract fields; one small PR, zero behaviour change |
| 3 | **Retire the archived-controller overlay from CI** | Move `kubernetes/overlays/public-ingress/` to the BL-77 write path (`kubernetes/staging/`, per `BL-77.md:11-16`) or stop validating it; keep `base` + `lan-nodeport` | CI stops asserting validity for a manifest that cannot be applied (`BL-77.md:5`) |
| 4 | **Cut governance weight** | Delete the 5-section spec schema + `check-roadmap`'s structural rules; keep `FACTS --write` + one "no delivered items in living docs" grep; delete `tools/worktree-command-generator.html` and `docs/workshop/`; fix `.env.example` (add/remove the variables that actually exist) | Saves ~10-15 KB reading per task and ~1,400 checker lines; the drift it did not catch proves it is over-built |
| 5 | **Decide the AWS dev-server's fate after 2027-01-10** | Either promote `aws/dev-server/` to the staging host for `BL-27` or delete it and its `docs/AWS.md` section | It is documented as a throwaway (`docs/AWS.md:31`); keeping it "supported" costs a 468-line script and a docs section |

### 2 · Build Next (max 3)

1. **`BL-93` — keep development away from the live board.** *Success criterion (falsifiable, from `docs/backlog/BL-93.md:32`):* with a board on 3000/8080/5432, a migration, a development backend and a development page from slot 1 use only 5532/8180/3100 and **no row of that board changes**; without a slot the old ports still work. *Smallest first step:* have the slot write `PORT` and `DB_PORT` (extend `set_slot_settings` in `scripts/worktree.sh:232-260`) and make `frontend/vite.config.ts` read them instead of the hard-coded 8080 (`BL-93.md:7-8`).
2. **`BL-92` — back up and restore a Compose board with one command each.** *Success criterion:* after `docker compose down --volumes`, a restore brings back columns, order, assignees and the archive; an interrupted backup leaves no new archive (`BL-92.md:24-26`). *Smallest first step:* `make board-backup` that runs the existing `kubernetes/base/scripts/backup-database-cluster.sh` inside a one-off container of the Compose database service (`BL-92.md:17`); run it against the maintainer's own board the same day.
3. **Fix C1-a and ship `BL-62` — a Move that works everywhere.** *Success criterion:* a card reaches any state in two taps/clicks with and without filters, and on a phone `+` creates in the state currently on screen. *Smallest first step:* the one-line `stateId: tabs.currentId ?? shownStates[0].id` fix in `frontend/src/pages/Board.tsx:294` plus a Playwright spec that swipes to the second tab before adding; then expose the existing `MoveMenu` on wider screens (`docs/backlog/BL-62.md:23`).

### 3 · Park Indefinitely

- **`BL-44`** multi-workspace RLS — needs a second team that does not exist.
- **`BL-43`** M2M tokens — needs a machine client; most dependent item on the board.
- **`BL-71`** labels — until the project-vs-label decision and a second project on one board.
- **`BL-72`, `BL-73`, `BL-74`, `BL-75`** (`BL-21` children) — until the measured triggers fire (`docs/backlog/BL-21.md:30-46`).
- **`BL-67`** PG sessions — until a second person is signed in (its step 5 is done now by F-1-2).
- **`BL-91`** viewer UI — delete with the `viewer` role, or revive only if viewers ever exist.
- **`BL-34`** duplicate assignee names — cosmetic while the board is one person's.
- **`BL-28`** experiment menu, **`BL-64`** read view, **`BL-63`** bulk archive, **`BL-68`** licence/README, **`BL-69`** published images — all real, none urgent at N=1; `BL-68`/`BL-69` belong to lane (2) and pay off only if that lane is chosen.
- **`BL-61`, `BL-76`, `BL-27`, `BL-77`** — leave open; they need a human decision before any code.

---

## Closing Block

### 1 · Confidence

| Section | Confidence | Rationale |
| --- | --- | --- |
| **A** Executive reality check | **High** | Every claim rests on opened files; the three-product split and the backup asymmetry are visible in the tree without inference. |
| **B** Legacy & pruning | **High** | I read all three migrations, the principal/session/config surface and the demo server; the judgement calls are strategic (what to keep), not factual. |
| **C** Code & security review | **Medium-High** | C1-a and C1-b are verified line-by-line; C1-c is verified on the server side plus the client poll/stale windows, but I did not run a two-client import to watch the 404. |
| **D** Agility & process | **Medium** | Sizes, budgets and script counts are measured; the ROI judgements are opinion, and I did not read each budget's history. |
| **E** Strategic direction | **Medium** | The deployment argument is well-evidenced (`BL-77.md`, `AWS.md`, `README.md`); the 3-month lane is a recommendation, not a fact. |
| **F** Action plan | **Medium-High** | Items 1-2 are low-risk deletions; the build-next ordering is my judgement against the current `check-roadmap` frontier, which I challenge deliberately. |

### 2 · Exact files opened and verified

**Backend source** (`backend/src/`): `main.ts`, `app.module.ts`, `configure-app.ts`, `common.ts`, `common/request-origin.ts`, `common/throttler.guard.ts`, `database/entities.ts`, `database/data-source.ts`, `database/pg-client.ts`, `database/migrations/1710000000000-InitialSchema.ts`, `database/migrations/1710000001000-ActivePositionMetadata.ts`, `database/migrations/1710000002000-BoardBackups.ts`, `board/board.controller.ts`, `board/board.service.ts`, `board/board.dto.ts`, `tasks/tasks.controller.ts`, `tasks/tasks.service.ts`, `tasks/tasks.dto.ts`, `states/states.controller.ts`, `states/states.service.ts`, `states/states.dto.ts`, `assignees/assignees.controller.ts`, `assignees/assignees.service.ts`, `assignees/assignees.dto.ts`, `health/health.controller.ts`, `auth/auth-config.ts`, `auth/auth.guard.ts`, `auth/auth.service.ts`, `auth/auth.controller.ts`, `auth/roles.ts`, `auth/session-store.ts`, `auth/request-principal.ts`, `auth/jwt.ts`, `auth/oidc-client.ts`, `auth/csrf.ts`, `auth/return-to.ts`, `auth/cookies.ts`.

**Backend config** (`backend/`): `package.json`, `Dockerfile`.

**Frontend source** (`frontend/src/`): `main.tsx`, `Flowboard.tsx`, `App.tsx`, `api.ts`, `types.ts`, `boardFile.ts`, `pages/Board.tsx`, `hooks/useBoardDrag.ts`, `hooks/useBoardFilters.ts`, `hooks/useTaskMutations.ts`, `hooks/usePhoneLayout.ts`, `hooks/useStateTabs.ts`, `components/ManageBoard.tsx`, `components/ManageServerBoard.tsx`, `components/MoveMenu.tsx`, `components/StateTabs.tsx`, `components/LanguageSwitch.tsx`, `components/TaskForm.tsx` (lines 1-140), `i18n/index.ts`, `i18n/language.ts`, `i18n/useLanguage.ts`, `demo/server.ts`, `demo/main.tsx`, `demo/Todoviestin.tsx`, `demo/DemoBar.tsx`, `demo/ManageBoard.tsx`, `demo/storage.ts`, `e2e/crud.spec.ts` (lines 140-215).

**Frontend config** (`frontend/`): `package.json`, `nginx.conf`, `Dockerfile`, `vite.demo.config.ts`.

**Infra & CI**: `compose.yaml`, `Makefile`, `.env.example`, `.github/workflows/ci.yml`, `kubernetes/base/backend-deployment.yaml`, `kubernetes/base/network-policies.yaml` (lines 1-60), `kubernetes/overlays/public-ingress/ingress.yaml`, `kubernetes/overlays/public-ingress/kustomization.yaml`, `kubernetes/components/oidc-egress/backend-to-oidc.yaml`, `aws/demo/template.yaml` and `aws/dev-server/template.yaml` (selected keys by grep only).

**Scripts**: `scripts/check-doc-facts.mjs` (lines 1-60), `scripts/check-roadmap.mjs` (lines 1-60), `scripts/worktree.sh` (function index only).

**Docs**: `AGENTS.md`, `.clinerules`, `README.md`, `docs/ROADMAP_BACKLOG.md`, `docs/KNOWLEDGE_MAP.md`, `docs/FACTS.md`, `docs/DOC_DISTILLATION.md`, `docs/REVIEW.md`, `docs/WORKTREE_WORKFLOW.md`, `docs/AWS.md` (lines 1-40), `docs/adr/0001-protect-attention.md`, `docs/backlog/BL-21.md`, `BL-27.md`, `BL-44.md`, `BL-61.md`, `BL-62.md`, `BL-67.md`, `BL-71.md`, `BL-76.md`, `BL-77.md`, `BL-91.md`, `BL-92.md`, `BL-93.md`; `KUBERNETES.md` (headings only); `docs/DELIVERED.md`, `docs/AUDIT_REPORT.md`, `CHANGELOG.md` (line counts and ID greps only).

**Deliberately not opened:** `docs/audit/**` (blind-audit rule), `.env`, `.worktree.env` (secrets), `node_modules/`, lockfiles, `dist/`, image assets, most `*.spec.*` files, `Managers.tsx` (946 lines), `dragSensors.ts`, `TaskForm.tsx` beyond line 140, `frontend/src/styles/*.css`, the body of `KUBERNETES.md`, the bodies of `kubernetes/scripts/*`, and `aws/*.sh`.

**Explicitly not verified (would need running code):** the two-client import 404 window (C1-c); whether a real phone behaves as the emulated layout does (BL-61's seven-day trial); CI timings; the one-week AWS bill.

### 3 · Five decision-forcing questions for the maintainer

1. **What is the success metric for the next three months** — "my own board never loses data and my dev boxes never touch it", or "a stranger can run it from GitHub"? Every ordering in section F flips on the answer; today the repository optimises for the second while the first has no backups.
2. **Will you answer `BL-77` as "one machine, Compose, TLS in front, Google OIDC"?** If yes, may I move `kubernetes/overlays/public-ingress/` out of the CI-validated path and stop treating Kubernetes as a supported target until someone other than you runs a cluster?
3. **Will more than one person (or any read-only person) ever use a board in 2027?** If not, do you authorise deleting `viewer`, `OIDC_UNMAPPED_ACCESS`, `scopes`, `workspaceId`, `actorType: 'service'` and `BL-91` in one change — shrinking the auth contract to what the code actually enforces?
4. **Does the browser-only "Todoviestin" demo have a consumer you intend to keep feeding** (a public page, a portfolio), or was it the vehicle for `BL-70`/`BL-83` that can now be frozen at 1.0.8? Its 475-line second backend is the largest piece of duplicated logic in the repo.
5. **Are you willing to trade the structured backlog for one-sentence items plus a failing test** — deleting the 5-section spec schema, the write-path overlap rule and `check-roadmap`'s structural assertions, while keeping the DB/auth/contract/integration gates exactly as they are?









