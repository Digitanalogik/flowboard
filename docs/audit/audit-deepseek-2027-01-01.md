# Flowboard — Flagship Audit (independent)

**Date** 2027-01-01 · **Snapshot** `925b656` (worktree `audit-deepseek`) · **Mode** read-only

> **Baseline correction up front.** `origin/main` is **`8336022`** (`Merge pull request #75 from Digitanalogik/ws/bl80-api-query`), and `925b656` is an ancestor of it (`git merge-base --is-ancestor` → true). `BL-80` is therefore **merged**, carries a `docs/DELIVERED.md` row, and is serialized into the `After` lists of `BL-67`/`BL-43` on `origin/main`; and a parallel branch `docs/backlog-refinement` (`678dc4f`, audit-kimi) already re-sequences 1.1.0, folds `BL-90` into `BL-76` and registers `BL-79`. Everything below that cites `path:line` is from **`925b656`**, except where a worktree is named explicitly (`bl79-request-origin`, `bl80-api-query`, `docs/backlog-refinement`).

---

## A. Executive Verdict & Top 5 Blind Spots

**Verdict: the code is ahead of the plan, and the plan is ahead of the product.** The safety-critical machinery is real and unusually disciplined: I read the whole auth stack and found no shortcut (see §B), the write paths never touch `repository.save()`, and the DnD tests cover what the comments claim. **Almost every remaining risk sits in the seams the code does not own: the default posture, the edge you deploy behind, and the register that tells you what to do next.**

### A1. On the default install, any website a LAN user visits can write to the board — and the hole is in the *framework*, not in your code

- `compose.yaml:76` → `AUTH_MODE: ${AUTH_MODE:-disabled_trusted_lan}`; `compose.yaml:130` publishes the frontend on **all** interfaces (`"${FRONTEND_PORT:-3000}:3000"`), which `docs/KNOWLEDGE_MAP.md:36` states plainly.
- In that mode the guard returns before any CSRF check: `backend/src/auth/auth.guard.ts:72-76`.
- `backend/src/configure-app.ts:187` replaces only the **JSON** parser (`useBodyParser('json', false, { limit: '256kb' })`). Nest's Express adapter then installs the **urlencoded** parser at `init()`, because `isMiddlewareApplied` compares the middleware's *handler name*: `@nestjs/platform-express/adapters/express-adapter.js:486-497` and `:706-712`. `express.json`'s handler is named `jsonParser` (so it is skipped), `express.urlencoded`'s is `urlencodedParser` (not applied, so it gets registered).
- Consequence: a plain cross-site `<form method="POST" action="http://localhost:3000/api/assignees">` with `name=…&avatarColor=%23ffffff` is parsed into a DTO and accepted (`backend/src/assignees/assignees.dto.ts:14-25`); `POST /api/states` likewise (`backend/src/states/states.dto.ts:26-44`). Forms are not subject to CORS and need no preflight, and in this mode there is no CSRF token to supply.
- **Cost if ignored:** silent, unauthenticated integrity writes from any web page a user on that LAN opens (spam states/assignees; archive/restore of any task id the attacker learns), on the *shipping default*. The fix is one of: register JSON only, `NestFactory.create(AppModule, { bodyParser: false })` in `backend/src/main.ts:7`, or land `BL-79` (already written — see A2).

### A2. The fix for the two sharpest holes exists, on a branch, and is invisible to `make check-roadmap`

- `ws/bl79-request-origin` contains `7495a61` and `backend/src/common/request-origin.ts`: `421` for a Host that is not localhost/IP/`CORS_ORIGINS` (`:76-87`), `403` for a foreign `Origin` on a write (`:94-106`), `415` for a non-JSON body (`:108-115`). That closes **both** the DNS-rebinding read (§B1 #1) and the urlencoded CSRF (A1).
- `grep -rn "BL-79" docs/*.md docs/backlog/*.md AGENTS.md CHANGELOG.md` at `925b656` → **no matches**; the row is only added by `docs/backlog-refinement` (`678dc4f`).
- **Cost if ignored:** the most valuable unreleased code in the repository is unclaimable under your own Definition of Ready (`docs/ROADMAP_BACKLOG.md:105-113`) — a fresh session following the workflow literally *cannot* find it, and will re-derive it or pick up a P1 cosmetic item instead. The shadow-worktree symptom is real, but the underlying defect is that **branch state is not a source of truth the roadmap can see**.

### A3. `BL-67` (sessions in PostgreSQL) silently deletes the runbook's only revocation mechanism

- Roles are read **once**, at login, and snapshotted into the session: `backend/src/auth/auth.service.ts:186-211`. Nothing re-reads them.
- The documented removal procedure is a restart: `KUBERNETES.md:344` ("take their email off the list and apply the overlay… `kubectl -n flowboard rollout restart …` Otherwise an open session keeps its role until it expires"). `deleteSessionsOf` is only invoked on a *rejected* login (`auth.service.ts:194`); there is no admin revocation path (`backend/src/auth/session-store.ts:89-98` is the whole API).
- `docs/backlog/BL-67.md:25-27` accepts "a signed-in browser keeps working after a backend restart" and "sign-out still revokes at once" — with **no** revocation or role-change requirement. Move sessions into PostgreSQL and the restart trick becomes a no-op with an 8-hour window (`SESSION_TTL_SEC:-28800`, `compose.yaml:92`).
- **Cost if ignored:** a security regression *shipped as an item that passes its own acceptance criteria*: removing someone's address from the list stops revoking anything. Cheapest guard: a `roles_revision` (or the hash of the role config) stored with the session and compared per request — a few lines inside `BL-67`, not a new item.

### A4. The only public-exposure artifact targets a retired controller, so the launch gate cannot be produced as specified

- `kubernetes/overlays/public-ingress/ingress.yaml:8-18` is written against NGINX-specific annotations (`limit-rpm`/`limit-burst-size`, `hsts-*`, `ssl-protocols`, `force-ssl-redirect`) and `ingressClassName: nginx`; the netpol patch selects the `ingress-nginx` **namespace** (`frontend-ingress-netpol.patch.yaml:7-10`).
- Your own docs say the project is retired (`KUBERNETES.md:398`: "The community ingress-nginx project is retired… use a maintained compatible one") and `docs/backlog/BL-77.md:26` says choosing a controller comes first.
- **Cost if ignored:** `BL-27`'s evidence (the actual blocker of `BL-66`, `BL-43`, `BL-44` and the Google-sign-in release) is gated by a **`BL-77`** step that is *a rewrite of the overlay*, not a step inside it — and it appears nowhere as its own row. Meanwhile "Wave 4 code is delivered" is true and unverifiable.

### A5. Two AWS stacks for one person, and the cheaper one cannot answer the question the expensive one is for

- `BL-83` builds a private `t4g.small` reachable only through a Session Manager tunnel (`docs/AWS.md:13`, `docs/backlog/BL-83.md:19-35`); `AWS.md:13` itself notes "It works on a computer, not on a phone." Google OIDC cannot be exercised through it either: the redirect URI would have to be a public HTTPS origin.
- `BL-77` builds a k3s cluster with a **private CA** (`docs/backlog/BL-77.md:27`) and a **Cognito** user pool (`BL-77.md:25`) — so the audit tests Cognito's `cognito:groups` + `OIDC_ROLE_CLAIM`, not Google's `email`/`email_verified` path, which is the code that actually differs (`backend/src/auth/roles.ts:44-63`).
- **Cost if ignored:** two CloudFormation stacks, two credential surfaces, two doc sections, a second IdP — and neither answers "can a stranger get in", because the private DNS name and private CA mean the only attacker is you, and the real IdP path stays untested until Google is wired to a public name.

### A6. The audit's own subject: governance is now the second-largest module

- 77 source files / 11,393 LOC (`node scripts/check-doc-facts.mjs`) against 42 markdown files / ~29,357 words, and `scripts/` alone is **4,463 lines** (including 2,045 lines of tests for the scripts). `docs/ROADMAP_BACKLOG.md` carries **79** tracked items and 26 open specs for one maintainer (`node scripts/check-roadmap.mjs`).
- In the last 20 commits: 8 merges, and 6 of the 11 non-merge commits are docs-only or docs+register. One of them, `820d357` ("docs: plan a private AWS test server"), had to edit two governance scripts (`scripts/check-doc-facts.mjs:37-46` doc-budget table, `scripts/check-roadmap.mjs:31-36` checked-docs list) so a *new page* would be accepted.
- **Cost if ignored:** the first thing every fresh session loads is `AGENTS.md` (8 KB) plus the 32 KB roadmap (`scripts/check-doc-facts.mjs:41`), and the queue is now longer than the product's risk list. The cost is not money: it is the **claims that outrun the code** (the 1.0.6 image ignoring `OIDC_UNMAPPED_ACCESS`, `KUBERNETES.md:342`), which is exactly the failure class the register exists to prevent.


---

## B. Code-Level Security & Deployment Red-Team

### B0. What I checked and found sound (not re-reported)

I read `configure-app.ts`, `main.ts`, `app.module.ts`, `common.ts`, `throttler.guard.ts` and all 15 files of `backend/src/auth/` in full. `parseTrustProxy` rejects `/0` and malformed prefixes (`configure-app.ts:19-45`); the Swagger gate shares the read tier and requires a session (`:98-171`), and fails closed if the providers are missing (`:229-234`); CORS is `credentials:false`; CSRF is session-bound and constant-time (`csrf.ts:20-27`); the ID-token path pins the issuer at both the discovery document (`oidc-client.ts:67-74`) and the claims (`jwt.ts:197-199`), allowlists asymmetric algorithms only (`jwt.ts:34-45`), checks `azp`/multi-audience (`jwt.ts:212-217`) and compares `nonce` with `safeEqual` (`jwt.ts:234`); `return-to.ts:25-53` is genuinely open-redirect-proof (normalises, rejects `//`, `\`, control characters, re-checks); `parseCookies` cannot be oversubscribed. The access log carries `actorId`, never raw headers (`request-id.middleware.ts:64-78`). No secrets in git history (`git log -S 'BEGIN PRIVATE KEY'`, `-S 'AIza'` → nothing; `git ls-files` shows only `.env.example`).

### B1. Sharpest attack paths, ranked by exploitability × impact

**1 — DNS rebinding: there is no Host-header allow-list anywhere in the app (full read of the board, default posture).**
`configure-app.ts` and `auth.guard.ts` contain no `Host` validation (both files read end to end). In `disabled_trusted_lan` there is no session to require, so an attacker page on `evil.example` whose DNS first answers the attacker's IP and then `127.0.0.1` becomes **same-origin** with Flowboard for the victim's browser at `http://evil.example:3000`: `GET /api/tasks` returns the whole board, `POST /api/tasks` writes. (`SameSite=Lax` is irrelevant — the attacker is not using *your* cookie, they are using *their* origin.) Exploitability depends on the browser's private-network-access posture (Chrome's local-network-access permission is only partly rolled out — *inference*; Firefox/Safari have no equivalent). **The fix is written**: `bl79-request-origin/backend/src/common/request-origin.ts:76-87` (421 on a foreign Host). Not on `main`, not in the register (A2).

**2 — Blind cross-site write through the framework-installed urlencoded parser (integrity, default posture).** See A1 for the mechanism (`configure-app.ts:187` + `express-adapter.js:486-497`, `auth.guard.ts:72-76`). The attacker cannot read the response (CORS), so the impact is limited to writes — but `create-state`/`create-assignee` need no identifier the attacker lacks. Ranked below #1 only because it is blind. Note this is **not** AUD-29 ("Compose publishes on `0.0.0.0`"): it is about the browser *on* the LAN, and a perfectly firewalled install has it.

**3 — The revocation path is a restart, and nothing in the code models revocation.** See A3. A second, smaller edge: `CSRF_COOKIE_NAME` is configurable (`backend/src/auth/auth-config.ts:214-218`) but the SPA hard-codes `fb_csrf` (`frontend/src/api.ts:27`). An operator who sets it gets working reads and `403` on **every** write, with no error explaining why. Either drop the knob or publish the value to the SPA — never leave a setting that silently disables all writes.

**Also observed (operational, not exploitable):** the LAN Kustomize overlay sets no `TRUST_PROXY`, so `req.ip` is the frontend pod IP and **all LAN users share one 300/120/30-per-minute bucket** — documented at `KUBERNETES.md:358` and quantified in `frontend/src/pages/Board.tsx:52-57` (18 GET/min per visible poller ⇒ ~16 clients). It is the one place where the default deployment converts a security control into an availability incident; setting `TRUST_PROXY=1` in the LAN overlay (plus `externalTrafficPolicy: Local` on the NodePort) is a two-line change with the documented caveat.


### B2. Solo AWS vs K8s + Google OIDC — what is wrong, brittle or unnecessary in each

| | `BL-83` (private `t4g.small`, Compose) | `BL-77`/`BL-27` (k3s + ingress + OIDC) |
| --- | --- | --- |
| **What it proves** | real ARM host, real Compose, real images, real upgrade/stop/start; **nothing** about sign-in | the overlay, the policies, the ingress, OIDC end-to-end |
| **Wrong** | cannot test Google sign-in (tunnel-only `localhost`, `docs/AWS.md:13`); the pinned base digests (`backend/Dockerfile:1,11`) must be a multi-arch **manifest list** or the `aarch64` build fails on `t4g` — unverifiable from the repo (*inference*; nobody has run Flowboard on ARM, `docs/AWS.md:56`) | the manifest is written for a retired controller (`KUBERNETES.md:398`); the private CA + private DNS (`BL-77.md:27`) mean the "attacker" is you; the IdP is Cognito (`BL-77.md:25`), so the Google-specific claim path (`email_verified`, `select_account`, `roles.ts:39-63`) is still untested |
| **Brittle** | one host, one disk, one `.env` generated on the box; the schedule stop is the only cost control; state is the board the maintainer cares about → the "made-up data only" rule matters | four subsystems on a 4 GB box that "nobody has measured together" (`BL-77.md:22`) — netpol + policy patch + `secretKeyRef(optional)` + init-container migration must all be right at once; a controller swap rewrites the annotations **and** the netpol namespace selector |
| **Unnecessary** | — | EKS/Cognito/private CA: three moving parts to prove "an unauthenticated request gets 401", which Compose plus a TLS terminator proves in an afternoon |

**My read of the simplest safe path.** Split the two questions the audit is mixing:
1. *"Does sign-in work against Google, from a phone, over HTTPS, with no other access?"* — one small EC2 instance, Compose, a TLS terminator with a real name and a real certificate, `PUBLIC_INTERNET_MODE=true` + `AUTH_MODE=enforced` + `AUTH_COOKIE_SECURE=true` (all already coded, `backend/src/auth/auth-config.ts:14-38`), Google with `select_account`, and a firewall that allows the maintainer's phone network only. That produces evidence in days, using **zero** k8s.
2. *"Do the Kubernetes manifests survive an attacker?"* — worth paying for only if Kustomize is a deliverable you will stand behind. If yes: **choose the controller first** (its own row), then `BL-77`. If no: say so in `KUBERNETES.md`, and stop letting a retired ingress controller gate the launch.

---

## C. Architecture, Schema Evolution & Maintainability

### C1. The three real hotspots (verified, with the seam that would pay)

1. **`frontend/src/components/Managers.tsx` (910 lines, largest file) is not complex because of its subject — it is complex because the API has no counts.** `TaskCounts` (`:64-81`), `loadTaskCounts`/`resolveTaskCounts` (`:32-53`), `assigneeDeleteMessage` (`:162-186`), `stateTaskCounts`/`migrationCountsDetail` (`:438-520`) and the prop threading through `App.tsx:142-187` all exist to answer "how many tasks will this affect" by **scanning two full task lists on the client**. That is `BL-72`/`BL-73` (`docs/ROADMAP_BACKLOG.md:158-160`), and it is the single highest-leverage deletion in the frontend. Do not refactor the file; add the endpoint.
2. **The DnD stack is ~1,150 lines (`useBoardDrag` 449 + `dragSensors` 391 + `dragAndDrop` + `Board` 286) — it is the product, and it is *not* accidental complexity.** `Board.tsx:16-70` documents the measurement that retired SSE; `useBoardDrag.ts:251-297` is focus-preservation code a keyboard user can feel. Nothing here should be simplified; the *only* thing I would change is the cancel-on-remote-change rule: `useBoardDrag.ts:379-387` throws away a completed drag with a toast because another client's poll changed the order mid-gesture. A drop that rebases (`targetIndex` is valid against the fresh list; the moved task's id is the only thing that must still exist) is one function call, and removes the only routine way a two-user board says "try again".
3. **`backend/src/tasks/tasks.service.ts` (617 lines) is the highest-risk file and it is cohesive** — six write paths, hand-written SQL, correct lock order, savepoint retry. The duplication that *will* bite is "relocate to the end of a column + renumber" appearing three times (`update` `:247-252,272-274`, `restore` `:434-445`, `move` `:340-350`). Not urgent; worth one private helper the next time a bug is found in one of the three.


### C2. Planned evolution: what breaks, what is premature, the smallest clean seam

**`BL-71` (labels) → the motivation is wrong, not the feature.** The outcome cell says "so several projects share one board" (`docs/ROADMAP_BACKLOG.md:71`) — that is a *tenancy* need expressed as a labelling one. Labels also have a hidden dependency on the tenant key: label *names* must be unique per workspace, not globally, or two projects cannot both have a "Blocked". So `BL-71`'s schema decision cannot be made before `BL-44` fixes the tenant key. **Skip the schema now; if labels ship before tenancy, accept "names may repeat, labels are per board" as a decision, not a migration.**

**`BL-67` (sessions in PG) is small and clean *except* A3.** The store's surface is six methods (`session-store.ts:60-147`), the doc says its location is not part of the public contract (`:44-54`), and `data-source.ts:45` has a fixed migration list so a third migration is a one-line registration. Ship it **with** the revocation revision (A3) or the item is a regression that passes its own `## Accept`.

**`BL-44` (multi-workspace + RLS) is the one that must not be started as written, because four things in the current code are *global by construction* and a naive RLS migration makes them silently wrong:**

| Global today | Where | What RLS does to it |
| --- | --- | --- |
| `pg_advisory_xact_lock(0x46425753, 1)` + `SELECT … FOR UPDATE` over the whole table | `backend/src/common.ts:157-176` | one global mutex across **all** tenants for every state create/reorder/delete |
| `MAX_WORKFLOW_STATES` = `lockedStates.length` (counts every row) | `backend/src/states/states.service.ts:56-60` | the ceiling becomes "total states across tenants" — one tenant locks out the others |
| `MAX(position)+1` / `count(*)` per column | `backend/src/tasks/tasks.service.ts:551-583` | correct today because a column is per-state; `MAX_ACTIVE_TASKS_PER_COLUMN` (`:45`) is the per-column compromise the docs already explain |
| `findAll()` with no tenant predicate (tasks `:54-108`, states `:46-48`, assignees `:16-18`) | — | RLS filters reads, but `FORCE ROW LEVEL SECURITY` makes each of these a full-table scan unless the composite index leads with the tenant key |

**Smallest clean seam to build now (and it is not a table):** the principal already carries `workspaceId` (`backend/src/auth/request-principal.ts:10`, set at `auth.service.ts:206`), but **no service ever reads it**. If `BL-44` ever happens the work is: (a) `SET LOCAL app.workspace_id` in one transaction helper, (b) tenant-scoped lock and ceiling, (c) composite indexes. Doing (a) *now* as a no-op (`app.workspace_id = 'default'`) would be a change with no observable behaviour and no test that can fail — the definition of premature. **Recommendation: skip both `BL-71`'s schema and `BL-44` until a second tenant exists, and record *why* in the roadmap so the next session does not "helpfully" start it.**

---

## D. Product & Daily-Driver UX Critique

### D1. The first screen is still the whole problem, and `BL-58` only fixes half of it

At 390×844 the first card starts ~293 px down (measured in `docs/backlog/BL-58.md:5`). `BL-58` takes the filter bar from ~150 px to ≤64 px (`BL-58.md:26`) — good — but the **sticky header stays 68 px** (`frontend/src/styles/shell.css:4-16`, `position: sticky` at `:12`) and keeps 24 px of side padding plus a blur. After `BL-58` the first card still lands near ~200 px, i.e. ~24 % of a phone screen spent on chrome. **The cheapest real win is to unstick the header below 640 px** (it holds no state that must stay visible) or collapse it to a 44 px row. That is a ~10-line CSS change in `shell.css` and it belongs in the same PR as `BL-58` — otherwise you ship half a fix and measure 200 px next time.

The same logic explains split-screen: at 768–1024 the three selects wrap to two grid rows (`frontend/src/styles/filters.css:68-98`); the "filters behind one button" breakpoint should be **width-based** (≤1100), not "phone only". The audit-kimi branch already widened `BL-58` in that direction, and I agree with it.

### D2. `BL-90` (the workshop) is the right instinct gated on the wrong dependency

Six questions (`docs/backlog/BL-90.md:21-28`) with "starting points" is a well-formed protocol, and folding it into `BL-76` (one real-device evaluation, not two) is correct. But **`BL-90` blocks four `P1` items on a date with people** (`BL-61`–`BL-64` all name it, `docs/ROADMAP_BACKLOG.md:49-52`). For a solo maintainer the critical path now depends on recruiting humans. The cheaper instrument that answers the same questions:
- Take the two candidate layouts (stacked sections vs. one-state-at-a-time tabs) and render **the same five tasks** from `BL-90.md:17` in emulated Chromium at 390×844 — you already have both prototypes (`BL-90.md:18`). Count taps, wrong moves, time-to-first-move. That is 30 minutes, no people, and it falsifies the layout choice.
- Keep the real-device session for **`BL-76`** (whether the chosen design feels right), which is the question only humans can answer.


### D3. Tabs vs. stacked sections, and the "two taps" promise

- "Any state in two taps" (`BL-62`) is partly satisfiable **now** without a layout change: tap the card → the `TaskForm` already has a state `<select>` (`frontend/src/components/TaskForm.tsx:205`). So the honest baseline is "three taps plus a save", which is a UX problem, not a missing capability. A **"Move to…"** menu on the card (one tap → list of states) is the cheapest step toward the two-tap promise, works in *every* viewport, and gives desktop pointer users the non-drag column change they do not have today (keyboard Left/Right exists in `dragSensors.ts`; a mouse has only drag). It needs the same server call: `PATCH /tasks/:id/move` with `targetIndex = end`.
- One-state-at-a-time **tabs** are a whole second layout: two nested scroll containers (`frontend/src/styles/board.css:132-138` already makes `.task-list` the scroller), scroll restoration, and URL state so a reload or shared link does not jump. **Stacked sections** (one open at a time) gets most of the vertical win with none of that. Try stacked first; keep tabs as the fallback the `BL-90` questions decide.
- The prototype caveats are honest and should stay in the spec: drag is paused while a filter is active (`BL-90.md:34`); the 1.0.6 edge-drag jump is a real drag-engine behaviour; "the next-state button only moves forward" (`:36`) is a one-way trip with one-level undo — a "Move to…" menu has neither limitation.

### D4. What would make me use this daily (and is not on the roadmap)

Ranked by frequency × cost of absence, all cheap:
1. **"Mine" in one click.** Today a filter is search box → assignee select (3 steps). A one-tap chip writing `?assignee=<me>` is ~20 lines and it is the #1 daily query on any multi-person board.
2. **Undo instead of a confirmation for archive.** Archiving costs a `ConfirmDialog` (safe, slow); a toast "Archived — Undo" interrupts less, and `api.restoreTask` already exists (`frontend/src/api.ts:151-152`).
3. **A keyboard "n" for a new task** — the modal trap, Escape and Tab handling are already correct (`Modal.tsx`, `ConfirmDialog.tsx`), so the shortcut is nearly free on an otherwise mouse-first board.
4. **An activity/history line.** The actor reaches the guard (`auth.guard.ts:92-94`) but is never persisted; on a shared board "who moved this" is the question that costs the most time. This one is **not** cheap — it is a schema change (an `events` table) and deserves a `BL-*` row before labels if the board is ever used by more than one person.


---

## E. Process & Governance Proportionality

**Does the machinery help or slow a solo AI-assisted maintainer? Both, and the split is legible in the numbers.** 29,357 words / 11,393 LOC (2.58 : 1), 4,463 lines of governance scripts, 6 of the last 11 non-merge commits are docs, and a *planning-only* commit had to extend two scripts to be accepted (`820d357`). The counter-evidence is equally legible: `docs/REVIEW.md:26-36` lists eight defect classes that reviews in this repo actually caught (a column with archived tasks called empty, a role change the docs promised), and `docs/DOC_DISTILLATION.md` ("What we learned") records docs growing by a third in a day without budgets. So the mechanism works; it is aimed at the wrong target.

### E1. Three things to keep

1. **The database "Rules that must hold"** (`AGENTS.md:22-36`). They encode the hard-won invariants (no `repository.save()` on a loaded entity, lock order, deferred unique, renumber without touching neighbours). This is the highest-value prose in the repository and has a measurable payoff: I could verify each rule in one read of `tasks.service.ts`.
2. **`make verify` + `make merge-check` + the write-path overlap check** (`docs/ROADMAP_BACKLOG.md:102`). For an agent fleet this is the best idea in the process: two open rows whose `Write paths` overlap fail the check before either is claimed. Keep it exactly as is.
3. **"Has someone who did not write it approved exactly this commit?"** (`docs/REVIEW.md`) together with the adversarial review table (`REVIEW.md:26-36`). That is the rule that catches the bugs the author cannot see, and the table is a reusable attack list.

### E2. Three things to cut or simplify

1. **The per-item prose contract (`## Goal` / `## Depends on` / `## Write paths` / `## Steps` / `## Accept`) as a *precondition* for work, enforced by a 578-line checker.** Keep the two fields that carry information nobody can re-derive — `Write paths` (the reservation) and `Accept` (the falsifier) — and let the rest be one paragraph. `Steps` is the part that goes stale first (`docs/DOC_DISTILLATION.md`, rule 5: "Leave out what the code shows"). 26 specs × five mandatory headings is a quarter of the register's word count for no verifiable benefit.
2. **`BL-52` — the local dashboard to see worktrees and start agent sessions** (`docs/ROADMAP_BACKLOG.md:121`). This is a product (a local web app with session control) to manage four worktrees that `make ws-list` and `git worktree list` already print. It competes with Flowboard itself for the maintainer's attention and has no user but the tooling.
3. **Per-document byte budgets as gates** (`scripts/check-doc-facts.mjs:37-46`). They were added for a real failure, but the gate is now a magnet for trivia: a new page must be added to two registries before its content is checked. Replace the *gate* with a *warning* and keep "when the limit is reached, take something out" (`DOC_DISTILLATION.md`, rule 3) as policy.

### E3. The #1 rule to delete first, and the failure it re-introduces

> **`AGENTS.md:90` — "Keep the docs true in the same PR. … Move your row to `docs/DELIVERED.md` and delete its spec."**

Why this one and not a safety rule: it is the only rule that taxes *every* change — code, docs and tests — with bookkeeping that produces no artefact a user or reviewer reads, and it is the one the repository already cannot keep true. The shipped 1.0.6 image ignores `OIDC_UNMAPPED_ACCESS` and lets every Google account read the board, and the only place that is written down is a caveat in `KUBERNETES.md:342` — so the rule's own purpose (the docs describe what the deployed thing does) was violated while every `make docs-check` stayed green, because the check can see that a row exists, not whether it is true. A rule that cannot fail when its purpose is violated is a cost, not a control.

**The failure mode it would re-introduce**, stated plainly so this is a real trade: the roadmap drifts back to describing intent — "sign-in is enforced" while the Kubernetes tag is 1.0.6 and it is not — which is what happened twice in this repo (`KUBERNETES.md:342`; the `OIDC_UNMAPPED_ACCESS` note against `BL-65`). That failure is *recoverable*: the specs are in git history and the facts are regenerated from source. What I would put in the rule's place: `docs-check` should verify **claims about shipped artifacts against the artifact** (the image tag in the overlay versus the code that carries it) — the check that would actually have caught the 1.0.6 caveat.


---

## F. Forced-Choice Next-Cycle Plan

The ready frontier is `BL-58`, `BL-67`, `BL-77`, `BL-83` (`node scripts/check-roadmap.mjs`). **My order is different, and I would challenge all four** — three of them assume the wrong risk.

### Do Next (max 3)

**F1 — Finish what is already written: register and land `BL-79` (request-origin guard), with the JSON-only body rule folded in.**
- *Why now:* it closes the only two attack paths that work against the **default** install (§B1, A1/A2), it is ~120 lines plus tests, and it sits on a branch with no row. Highest safety per hour in the repository.
- *Falsifiable success criterion:* on a clean Compose stack with `AUTH_MODE=disabled_trusted_lan`: a request with a foreign `Host` answers `421`, a write with a foreign `Origin` answers `403`, a form-encoded POST answers `415`; the same requests from `http://localhost:3000` still succeed; each assertion has a test that fails when the guard is removed.
- *Smallest first step:* confirm the branch is complete and green (`git -C ../Kanban-worktrees/bl79-request-origin log --oneline -3`, `git show --stat 7495a61`), add the row to `docs/ROADMAP_BACKLOG.md` (the exact diff already exists on `docs/backlog-refinement`, `678dc4f`), and open the PR.

**F2 — `BL-58` (filters behind one button), widened to "unstick the header below 640 px" and to constrained split-screen.**
- *Why now:* it is the only item on the frontier that helps *every* user on *every* device, it is sized `S`, and it is already the confirmed next goal. It also unblocks `BL-61`'s chain.
- *Falsifiable success criterion:* at 390×844 with no active filter the **first card's** top edge is ≤ 170 px (today ~293 px, `BL-58.md:5`), asserted in the existing responsive test; the filter trigger has an accessible name with the count plus `aria-expanded`; at 1024×600 the bar is one row. The test fails if the sticky-header rule (`frontend/src/styles/shell.css:12`) is restored.
- *Smallest first step:* measure the current first-card top in the existing Playwright layout spec, record it in the spec as the baseline, then make the CSS-only change.

**F3 — `BL-67` (sessions in PostgreSQL), with a revocation requirement added to its `## Accept` before anyone codes it.**
- *Why now:* it is the item that most improves the operator's life after every deploy, it has a clean seam (§C2), and it is the item that will otherwise become a security regression (A3).
- *Falsifiable success criterion:* (a) an existing session survives `rollout restart`; (b) **new:** after removing an identity from `OIDC_MEMBER_EMAILS` and applying the overlay, that identity's **existing** session is refused at its next request (not eight hours later); (c) a `pg_dump` of the session table contains neither a usable session id nor a CSRF token; (d) the 1.0.6 backend still boots against the migrated schema.
- *Smallest first step:* add (b) to `docs/backlog/BL-67.md` `## Accept` and pick the mechanism in `## Steps` — cheapest is a `roles_revision` (hash of the role/email lists) stored on the session row and compared per request, failing closed when the config changes.

### Defer

- **`BL-77` (staging cluster)** — defer behind one decision row: *choose a maintained ingress controller and rewrite the public-ingress overlay for it.* Until then `BL-77` is a rewrite dressed as a build. If the evidence is needed sooner, use the `BL-83` box + TLS + Google (§B2) and record the public-ingress overlay as untested.
- **`BL-83` (private AWS test server)** — keep; it is cheap, but it is a *convenience*, not a gate: it cannot test sign-in (§B2). It need not precede anything.
- **`BL-71` (labels)** — defer until the tenant key decision; the motivation ("several projects share one board") is a tenancy question (§C2).
- **`BL-90` (workshop)** — defer the *human* session into `BL-76`; run the 30-minute emulated two-layout comparison now (§D2) so four `P1` items are not blocked on a date.
- **`BL-44` (multi-workspace + RLS)** — defer indefinitely and record *why* (no second tenant; four global constructs must change first, §C2).
- **`BL-52` (worktree dashboard)** — cut, not defer (§E2).

### Cut / Replace

- **Cut `BL-52`** — a tool to manage tooling; `make ws-list` is the whole product.
- **Replace the `BL-90` gate** with the two-layout measurement plus a `BL-76` real-device confirmation (§D2).
- **Replace `BL-62`'s "tabs" starting point** with the "Move to…" menu and stacked sections; keep tabs as the fallback the measurement decides (§D3).
- **Replace the docs-truth rule's mechanism** (`AGENTS.md:90`) with an artifact check (§E3), or at minimum stop treating a register row as evidence that the artifact matches.


---

## Closing Block

### 1. Confidence

| Section | Confidence | Why |
| --- | --- | --- |
| **A** | **High** on A1–A3 (mechanism verified in Nest's own adapter code and in the guard); **Medium** on A4–A6 (they rest on docs + the git graph, which I read; the AWS judgement is mine) | |
| **B** | **High** on B1 #1–#3 and on the "what is sound" list (full read of every file cited); **Medium** on the browser-PNA detail (*inference*) and on the multi-arch digest question (unverifiable from the repo) | |
| **C** | **High** on the code facts (counts, locks, ceilings, the seams); **Medium** on the ordering recommendation (a plan decision) | |
| **D** | **Medium** — UX is judgement; the *measurements* are the repo's own (`BL-58.md`, `Board.tsx:16-70`), and the CSS/JS facts are verified | |
| **E** | **Medium–High** on the metrics (42 md / 29,357 words, scripts 4,463 lines, 6 of 11 non-merge commits docs, 79 tracked items) and on the *keep* list; the *cut* list is a recommendation | |
| **F** | **Medium** — the order is a judgement call; each Do-Next item has a falsifiable criterion and an existing seam | |

### 2. Files opened and verified

**Backend** — `src/main.ts`, `src/app.module.ts`, `src/configure-app.ts`, `src/common.ts`, `src/common/{throttler.guard,request-id.middleware,structured-logger}.ts`, `src/health/health.controller.ts`, `src/auth/{auth.service,auth.controller,auth.guard,auth-config,auth.module,cookies,csrf,crypto-utils,jwt,oidc-client,pkce,request-principal,return-to,roles,session-store}.ts`, `src/database/{data-source,entities,migrations/1710000000000-InitialSchema,migrations/1710000001000-ActivePositionMetadata}.ts`, `src/tasks/tasks.service.ts`, `src/states/{states.service,states.dto}.ts`, `src/assignees/{assignees.service,assignees.dto}.ts`, `Dockerfile`.
**Frontend** — `src/App.tsx`, `src/pages/Board.tsx`, `src/api.ts`, `src/hooks/useBoardDrag.ts`, `src/components/{TaskCard,FilterBar,Managers,TaskForm}.tsx`, `src/styles/{shell,board,filters}.css`, `nginx.conf`, `playwright.config.ts`.
**Infrastructure** — `compose.yaml`, `kubernetes/base/{kustomization,backend-deployment,network-policies}.yaml`, `kubernetes/overlays/public-ingress/{kustomization,ingress,frontend-ingress-netpol.patch}.yaml`, `kubernetes/overlays/lan-nodeport/kustomization.yaml`, `kubernetes/components/oidc-egress/backend-to-oidc.yaml`, `kubernetes/scripts/validate-manifests.sh` (excerpts).
**Governance** — `AGENTS.md`, `.clinerules`, `docs/{ROADMAP_BACKLOG,KNOWLEDGE_MAP,FACTS,DOC_DISTILLATION,REVIEW,WORKTREE_WORKFLOW,AWS,AUDIT_REPORT}.md`, `docs/backlog/{BL-27,BL-58,BL-67,BL-77,BL-83,BL-90}.md`, `KUBERNETES.md` (auth, proxy, TLS sections), `Makefile`, `scripts/{check-doc-facts.mjs,check-roadmap.mjs}` (excerpts, executed read-only), `.env.example`, `.github/workflows/ci.yml` (structure).
**Other worktrees (read)** — `bl79-request-origin/backend/src/common/request-origin.ts`; `git show` of `820d357`, `678dc4f`, `7495a61`, `8336022`; `git merge-base` / `--is-ancestor`. **Not opened:** `.env`, `kubernetes/secret.yaml`, any private key, `node_modules` (except the Nest adapter/pipe excerpts used to verify body-parser and ValidationPipe behaviour).

### 3. Decision-forcing questions

1. **Is Kubernetes a deliverable you will defend, or a staging harness?** If a harness: cut `BL-77`'s cluster and run the launch evidence on one TLS-terminated instance. If a deliverable: does the next cycle start with a **controller-choice row** before `BL-77`?
2. **Will you land `BL-79` before the next release, ahead of `BL-58`?** It is the only change that fixes two live issues on the default install, it is already written — and the queue will not offer it until you register it.
3. **For `BL-67`: is "removing someone from `OIDC_MEMBER_EMAILS` revokes their existing session at the next request" a hard requirement, or are you willing to write in `KUBERNETES.md` that role removal takes effect only at the provider's next sign-in?**
4. **What is the one thing you want the *product* to be in three months** — a board for your own work (then "Mine in one tap" and history beat labels/tabs), or a demo a stranger can evaluate (then `BL-68`/`BL-69`/`BL-70` should come forward and `BL-52`/`BL-77` are distractions)?
5. **Are you willing to delete the "row in `DELIVERED.md` + delete the spec + five mandatory H2s" rule** and replace it with a check that compares the shipped image tag against the code it carries — the check that *would* have caught the 1.0.6 `OIDC_UNMAPPED_ACCESS` gap? If not, what does that rule buy that the check cannot?

