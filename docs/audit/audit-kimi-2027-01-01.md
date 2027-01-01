# Flowboard — Flagship Audit

**Audit target:** `925b656e4eedc06bf6d9d75a682b8108517b6ae3` (`v1.0.6-40-g925b656`).  
**Method:** strictly read-only static review. No build, test, generator, package, Docker, or mutating Git command was run. Branch-only BL-79/BL-80 material was inspected with read-only Git commands and is explicitly not treated as delivered mainline behavior.

## A. Executive Verdict & Top 5 Blind Spots

**Verdict:** Flowboard has unusually strong ordering, OIDC, accessibility, and manifest hygiene for a prototype, but the next cycle is aimed at new topology and new chrome before closing mainline request-provenance, database-availability, authorization-UX, and recovery gaps. The best next move is consolidation, not another platform layer.

1. **The highest-value hardening is invisible to the queue while AWS work is visible and ready.** At this HEAD, request-origin handling consists of CORS response headers, not a Host/Origin write guard (`backend/src/configure-app.ts:196-206`), and the global guard lets trusted-LAN requests return before CSRF verification (`backend/src/auth/auth.guard.ts:72-75`). The DataSource has connection/TLS settings but no statement, lock, query, or pool-acquisition bounds (`backend/src/database/data-source.ts:34-47`). Yet the visible frontier offers AWS staging and a private server (`docs/ROADMAP_BACKLOG.md:58-60`, `docs/ROADMAP_BACKLOG.md:128-134`), while BL-79/BL-80 are absent from that register (verified by targeted search; also supplied charter telemetry). **Cost if ignored:** cross-site writes on a trusted LAN, lingering revoked sessions, stuck database pools, and duplicated review effort while a new environment is built on the same weaknesses.

2. **The advertised three-role RBAC is only read-versus-write, and the frontend does not present even that honestly.** Every non-auth mutation requires only `member`; there is no route-level `admin` check (`backend/src/auth/auth.guard.ts:96-110`). That includes deleting tasks (`backend/src/tasks/tasks.controller.ts:102-108`), deleting/reordering workflow states (`backend/src/states/states.controller.ts:53-58`, `backend/src/states/states.controller.ts:72-108`), and deleting assignees (`backend/src/assignees/assignees.controller.ts:57-63`). The UI consumes the principal for identity/sign-out only (`frontend/src/App.tsx:284-347`), while cards still expose edit, assign, and drag controls (`frontend/src/components/TaskCard.tsx:116-179`). **Cost if ignored:** any member has full destructive power, `admin` creates a false governance boundary, and every viewer write attempt becomes a surprising `403` rather than a coherent read-only product.

3. **The phone plan blocks the universal interaction fix behind a phone-specific layout and a second workshop.** Tap-to-move addresses an existing accessibility gap and filtered-board limitation (`docs/backlog/BL-62.md:3-5`), but BL-62 depends on BL-61 and BL-90 (`docs/backlog/BL-62.md:7-10`); BL-61 then adds tabs, per-state scrolling, persisted state, gestures, and drag changes (`docs/backlog/BL-61.md:20-34`). The shared Move menu can use existing update/move endpoints without any tab layout (`docs/backlog/BL-62.md:23-28`). **Cost if ignored:** four medium features and a meeting precede the one capability that helps phone, desktop, keyboard, and filtered use immediately. A read-only diff of the active BL-79 branch already replaces tabs/workshop gating with stacked sections—evidence that the mainline plan is also stale relative to in-flight direction (*inference from branch-only `git diff`, not delivered code*).

4. **The cheap-server plan proves persistence across reboot, not recoverability.** BL-83 accepts stop/start and template-update persistence but has no off-host backup or restore criterion (`docs/backlog/BL-83.md:42-50`). Compose has a database volume but no backup workload (`compose.yaml:32-44`, `compose.yaml:136-137`). Kubernetes schedules backups, but its runbook explicitly says the backup volume dies with the node and requires a separate manual export (`KUBERNETES.md:183-192`). **Cost if ignored:** a stopped inexpensive server is still one disk/account failure away from total board loss; “still there after restart” creates unjustified confidence for daily use.

5. **Governance measures planned file ownership, not actual work, and its review surface is expanding faster than the product.** The supplied telemetry is 29,095 governance words for 11,393 code LOC (2.55 words/LOC), with 25% docs-only commits among the last 20. The rules require choosing registered ready work (`docs/WORKTREE_WORKFLOW.md:3-16`) and demand exact-write-set/DAG bookkeeping (`docs/ROADMAP_BACKLOG.md:96-115`), yet BL-79/BL-80 have real unregistered branches. BL-79’s read-only diff spans 29 files and also rewrites phone/AWS direction, well beyond request-origin hardening (*branch inspection; inference about review cost*). **Cost if ignored:** the registry gives false confidence, security fixes collide with unrelated roadmap edits, and independent reviewers spend their attention reconciling governance rather than attacking the code.

## B. Code-Level Security & Deployment Red-Team

### Three sharpest paths, ranked by exploitability × impact

1. **A website can issue blind writes to a trusted-LAN instance; DNS rebinding can make this worse.** CORS only controls browser access to responses and is not request authentication (`backend/src/configure-app.ts:196-206`). In `disabled_trusted_lan`, the guard attaches an all-powerful principal and returns before mutation CSRF checks (`backend/src/auth/auth.guard.ts:72-75`, `backend/src/auth/request-principal.ts:32-39`). Nginx accepts and forwards the incoming Host (`frontend/nginx.conf:26-33`), and no mainline Host/Origin middleware exists (targeted `backend/src` search). A cross-site form does not need CORS permission; simple writes such as assignee creation reach a public-in-LAN POST handler (`backend/src/assignees/assignees.controller.ts:38-43`). Full read/write through DNS rebinding is *inference*, but the missing Host allowlist makes it a required launch test, not a theoretical footnote. **Impact:** unauthorized board changes from any browser that can reach the LAN service.

2. **Removing a user or role at the provider does not revoke an existing session’s authority.** Login copies the mapped roles into the session (`backend/src/auth/auth.service.ts:186-211`), and each later request trusts those stored roles without revalidating the provider (`backend/src/auth/auth.guard.ts:78-107`). The default absolute session lifetime is eight hours (`backend/src/auth/auth-config.ts:175-176`, `backend/src/auth/auth-config.ts:192-205`). The runbook therefore tells the operator to restart the backend after provider-side role removal (`KUBERNETES.md:342-344`). **Impact:** a removed member can retain full destructive write access from an already-open browser for the remaining session lifetime; role downgrade has the same stale-authority problem. This is an authorization-lifecycle gap, not a defect in OIDC token verification.

3. **A slow or locked database can outlive the HTTP request and exhaust the backend pool.** TypeORM is configured without database wait bounds (`backend/src/database/data-source.ts:34-47`), while Nginx stops proxy reads after 30 seconds (`frontend/nginx.conf:34-36`). Reads materialize complete task lists (`backend/src/tasks/tasks.service.ts:54-107`), writes take row/advisory locks (`backend/src/common.ts:141-175`), and readiness itself awaits a pool query (`backend/src/health/health.controller.ts:36-42`, `backend/src/health/health.controller.ts:64-78`). Client disconnect does not establish a PostgreSQL statement/lock deadline. **Impact:** stuck transactions consume connections after clients receive `502`/timeouts; readiness can hang while liveness remains green, producing an unrecoverable-looking but still-running backend. This is precisely why the in-flight BL-80 work should precede new deployment infrastructure.

### Smallest safe deployment path

**Private validation: choose BL-83’s solo Compose server, with recovery added.** No inbound security-group rule plus Session Manager is a much smaller attack surface than an ingress/controller/cert-manager stack (`docs/backlog/BL-83.md:19-26`). It also exercises the same Compose artifact used by the application’s existing stack checks (`docs/ROADMAP_BACKLOG.md:138-140`). Its limitations are explicit: no phone access through the tunnel (`docs/AWS.md:12-13`), first ARM run and on-server builds (`docs/backlog/BL-83.md:26-40`), and no backup/restore acceptance. Add scheduled encrypted off-instance dumps plus a timed restore before calling it a daily driver.

**Public staging: BL-77 is currently brittle and proves the wrong product path.** The overlay assumes an `nginx` class and namespace (`kubernetes/overlays/public-ingress/ingress.yaml:19-26`, `kubernetes/overlays/public-ingress/frontend-ingress-netpol.patch.yaml:6-13`), while BL-77 itself says the target community controller is retired and another controller may not honor the annotations (`docs/backlog/BL-77.md:26-27`). TLS/HSTS correctness also depends on controller-wide settings not rendered by this repository (`KUBERNETES.md:394-406`). The design chooses Cognito groups (`docs/backlog/BL-77.md:21-27`), although the release promises Google sign-in on a phone (`docs/ROADMAP_BACKLOG.md:54-60`). A private CA additionally shifts certificate trust setup onto every test device (`KUBERNETES.md:444-454`). **Recommendation:** for a solo public candidate, audit one hardened EC2/Compose host with Google OIDC, managed public DNS/TLS, restricted ingress, and off-host backups. Keep k3s only if the actual production target is the home Kubernetes cluster; otherwise BL-77 buys a second control plane and a second identity provider without de-risking the deployment users will run.

Neither path should receive public exposure before BL-27’s negative-access evidence and maintainer sign-off (`docs/backlog/BL-27.md:22-35`). Also decide whether `member` really should equal `admin` before inviting other people; the current guard provides no administrative tier (`backend/src/auth/auth.guard.ts:96-110`).

## C. Architecture, Schema Evolution & Maintainability

### Real complexity hotspots

- **`Managers.tsx` is not merely long; it mixes two domains, two destructive workflows, count fetching, cache coordination, and a second custom dialog implementation.** Assignee deletion occupies the first flow (`frontend/src/components/Managers.tsx:188-349`); state deletion adds destination migration and its own focus/key handling (`frontend/src/components/Managers.tsx:482-592`, `frontend/src/components/Managers.tsx:594-910`). Downloading both full task lists to compute these warnings is wired through the shell (`frontend/src/App.tsx:135-187`). The clean extraction is therefore server-backed counts plus reusable deletion-flow primitives—not cosmetic file splitting or a new global state library.
- **The DnD stack is costly but mostly earns its complexity.** Frozen snapshots, projected order, settlement, and rollback are explicit (`frontend/src/hooks/useBoardDrag.ts:146-245`, `frontend/src/hooks/useBoardDrag.ts:361-406`), and the custom keyboard sensor replaces library timing with logical targets (`frontend/src/dragSensors.ts:35-65`, `frontend/src/dragSensors.ts:92-170`). Do not add a second phone drag model to this. A shared Move menu is the smallest alternative seam and already has server operations for append-to-state and exact ordering (`docs/backlog/BL-62.md:23-28`).
- **The service layer is intentionally SQL-heavy, but cross-cutting request concerns have no single seam.** Task listing builds a global query directly on a repository (`backend/src/tasks/tasks.service.ts:54-107`); state and assignee reads are also plain repository calls outside transactions (`backend/src/states/states.service.ts:46-48`, `backend/src/assignees/assignees.service.ts:16-18`). Targeted updates are good local design, but tenant context, query deadlines, and future observability otherwise spread across every method. Finish BL-80’s database boundary before adding another concern to these call sites.
- **The scale evidence does not prove the claimed production ceiling.** The benchmark records RSS but only asserts heap *delta* below 512 MiB, so a process already above the pod limit could pass (`backend/test/integration/scale-benchmark.spec.ts:198-216`). Its largest case is 10,000 active tasks, while the application cap permits 50,000 (`backend/src/tasks/tasks.service.ts:35-45`). Assert absolute RSS and latency budgets, and exercise the actual cap and browser separately before using this as capacity evidence.

### Evolution: labels → PostgreSQL sessions → workspaces/RLS

**BL-71 labels are a product feature, not an architectural stepping stone.** They answer several projects on one board (`docs/backlog/BL-71.md:1-5`), but they do not establish tenant ownership, identity-to-assignee mapping, or workspace-scoped workflow states. Build them only after users validate the several-projects-on-one-board workflow; otherwise a project field or separate single-board installation is smaller (*inference/product alternative*).

**BL-67 is operationally useful but currently over-sequenced.** Digest-only session storage and a same-interface store are sensibly scoped (`docs/backlog/BL-67.md:17-27`), and the existing store already isolates that contract (`backend/src/auth/session-store.ts:44-75`). It should land before multiple replicas or frequent public deployments, not before tap-to-move and recovery. It also does not solve immediate provider-role revocation: sessions carry a copied principal until expiry (`backend/src/auth/auth.service.ts:201-211`), currently for eight hours by default (`backend/src/auth/auth-config.ts:175-176`, `backend/src/auth/auth-config.ts:192-205`).


**BL-44’s RLS goal is right; its transaction assumption is incomplete.** The design says each transaction sets `app.workspace_id` (`docs/backlog/BL-44.md:17-24`), but today’s key reads run outside transactions, as cited above. On a pooled connection, a plain `SET` could leak tenant context; tenant-scoped reads and writes need one transaction with `SET LOCAL`, or an equivalently enforced connection scope. Composite workspace foreign keys also belong on labels and sessions if those resources become tenant-visible. The smallest clean seam now is **not** speculative `workspace_id` columns: retain the existing principal field (`backend/src/auth/request-principal.ts:6-13`), centralize bounded database execution through BL-80, and require a real second-team use case before migrating. When that arrives, implement one vertical workspace slice—including reads, writes, pool behavior, negative isolation tests, and previous-release compatibility—rather than an RLS-only proof detached from the application.

## D. Product & Daily-Driver UX Critique

### Highest-leverage improvements

1. **Desktop and narrow split-screen: collapse filters by available space, not by “phone” width.** Below 1100 px the current bar already spends one full row on search and another on three selects (`frontend/src/styles/filters.css:68-98`). BL-58 only puts selects behind a button up to 640 px and in short landscape (`docs/backlog/BL-58.md:17-27`), leaving 768×1024 and many half-width desktop windows with the same vertical tax. Use the compact filter button whenever the full controls do not fit comfortably, while keeping desktop drag and dense four-column scanning.
2. **Every device: ship the shared Move menu before changing the board layout.** Filtered use currently disables dragging and tells the user to clear filters (`frontend/src/pages/Board.tsx:197-201`). A single menu can offer state changes plus Top/Up/Down/Bottom, preserve focus, and use optimistic concurrency (`docs/backlog/BL-62.md:23-34`). This removes a mouse/touch dependency and reduces the need for precise drag geometry on every screen.
3. **Phone: prefer one vertical board with collapsible state sections over tabs.** Tabs hide other states, complicate global search results, require current-tab persistence and horizontal tab management, and invite drag-onto-tab behavior (`docs/backlog/BL-61.md:20-34`). Stacked sections keep one search result list and one scroll model; collapsed sections provide the same overview without another navigation paradigm (*inference/product judgment*). Keep drag only within a section where it remains useful, and let the Move menu handle all cross-state movement.
4. **Daily cleanup and reading: finish BL-64 and BL-63, but do not make them hostages to BL-61.** Today opening a card always opens an editor and a five-row textarea (`frontend/src/pages/Board.tsx:238-280`, `frontend/src/components/TaskForm.tsx:459-466`). BL-64’s plain-text read view with safe HTTP(S) links is a direct improvement (`docs/backlog/BL-64.md:19-29`). BL-63 correctly replaces sixty clicks to clear twenty done cards with one confirmed transactional action (`docs/backlog/BL-63.md:3-5`, `docs/backlog/BL-63.md:21-30`).
5. **Authorization must be visible in the experience.** A viewer needs a read-only board, not clickable controls that fail later; the server’s generic `403` is mapped to “You do not have permission” only after the action (`frontend/src/api.ts:71-86`). Derive presentation from session roles while keeping the backend guard authoritative. If `admin` remains in the model, give workflow/assignee administration a real permission boundary or rename the roles to honest `viewer`/`editor` semantics.

### Workshop versus simpler alternatives

Fold BL-90 into BL-76 rather than maintaining two two-hour governance events. BL-90 already has a working four-option prototype and measured Chromium results (`docs/backlog/BL-90.md:15-38`); BL-76 separately schedules real-device tasks and planning (`docs/backlog/BL-76.md:17-33`). Run the same five phone tasks in that session, record taps/wrong moves/hesitation, and decide from evidence. Do not hold BL-62 or BL-64 for this meeting.

**What would make me use it daily:** instant title-first capture, keyboard/tap movement with undo, a readable notes view with working links, one-click Done cleanup, filters that yield space to tasks, and boring off-host recovery. That favors the small interaction slices above over tabs, a local worktree dashboard, labels, or a second deployment control plane (*inference/product judgment*).

## E. Process & Governance Proportionality

The machinery has prevented real data-loss and deployment mistakes, but it has become an alternative delivery system. For a solo maintainer with AI parallelism, keep the invariants and adversarial thinking; reduce registration, duplication, and SHA ceremony.

### Three things to keep

1. **Non-negotiable engineering invariants.** Parameterized partial updates, ordered locks, gapless positions, authenticated routes, DnD projection rules, and restricted workloads are concise and tied to observed failure modes (`AGENTS.md:49-84`). These are cheaper than rediscovering corruption or double-moving cards.
2. **Risk-based independent review with concrete break instructions.** The review checklist asks about false-empty states, races, deployed-image parity, and excess network access—questions grounded in prior defects (`docs/REVIEW.md:27-47`). Preserve fresh-session/human review for schema, auth, DnD, ingress, restore, and CI; do not replace it with test counts.
3. **Real-environment evidence and immutable recovery discipline.** Disposable PostgreSQL/browser/container checks are explicitly separated from ordinary verification (`AGENTS.md:37-43`), while release/restore rules require atomic restoration and synchronized image tags (`AGENTS.md:78-84`). Keep timed restore evidence and immutable releases; they protect the only irreplaceable asset, the board data.

### Three things to cut or simplify

1. **Replace exact-write-set reservation and priority-monotonic DAG bookkeeping with a one-page Now/Next/Later register plus an actual branch/worktree inventory.** Today the checker treats disjoint declared paths as readiness (`docs/ROADMAP_BACKLOG.md:96-115`), which misses unregistered BL-79/BL-80 and encourages specs to become lock files. Require one outcome, owner, base SHA, reviewer, and acceptance check per active branch; reserve only migrations and genuinely shared contracts.
2. **Stop copying release history, benchmark narratives, and planning decisions into long-lived source comments.** `Board.tsx` spends its first 70 lines on polling rationale and measurements before the component begins (`frontend/src/pages/Board.tsx:15-71`). Keep the falsifier and current policy in a short comment; move historical tables to one measurement record. Apply the same distillation to repeated roadmap/delivered/runbook narratives.
3. **Limit active parallelism and make verification proportional to the delta.** Four durable tracks and up to four worktrees are institutionalized (`docs/ROADMAP_BACKLOG.md:75-84`), while full verification and merge-check are required before every push (`AGENTS.md:90-93`). Use at most two writer branches plus one reviewer; run affected checks during iteration and the full suite at review/merge. This preserves independent scrutiny without multiplying stale heads and governance merges.

### The first rule to delete

**Delete “every new head needs independent approval, including a sync with main” as an absolute SHA rule** (`docs/REVIEW.md:41-45`). Replace it with approval of the semantic delta: a clean, unrelated main sync with a clean trial merge and passing relevant checks does not need another full review; conflict resolutions and risky interactions do. The document already gestures at this exception, making the absolute rule internally awkward (`docs/REVIEW.md:43-45`).

**Real failure this could re-introduce:** an unreviewed conflict resolution can silently re-enable deleted authorization or ordering code even when both branches were individually approved. Therefore retain mandatory re-review for conflict hunks, security/data/DnD changes, and any behavioral interaction; deleting the ceremony must not become blanket self-approval.


## F. Forced-Choice Next-Cycle Plan

### Do Next (maximum three)

1. **Land a slim BL-79/BL-80 hardening sequence, then close the session/role contract.** Strip unrelated roadmap/product edits from the review and make mainline the source of truth.  
   **Falsifiable success:** a cross-site form/JSON write cannot change a disposable trusted-LAN board; a held database lock produces a sanitized bounded `503` before the proxy deadline without wedging readiness; concurrent-write/rollback suites remain green. A provider-removed member loses write access within a short documented revocation bound, viewer UI is read-only, and the maintainer has decided explicitly whether any operation is admin-only.  
   **Smallest first step:** review only BL-79’s `request-origin` middleware and its focused tests as one PR, then only BL-80’s bounded DataSource/error/readiness changes as another. Follow with focused revocation/downgrade tests rather than importing either branch’s unrelated 29-file/roadmap scope.

2. **Ship BL-62 independently of BL-61, and widen BL-58 to constrained split-screen widths.** This reverses the current BL-61 → BL-62 dependency (`docs/backlog/BL-62.md:7-10`) and attacks the common interaction first.  
   **Falsifiable success:** at 390×844 and 768×1024, collapsed filters leave at most 64 px of filter chrome; a keyboard and a touch user can move any card to any state and reorder it without dragging, including while filters are active; focus returns to the moved card and stale edits surface `409`.  
   **Smallest first step:** extract one board-level MoveMenu using the existing `PATCH /tasks/:id` and `/move` client methods (`frontend/src/api.ts:139-148`); do not touch `dragSensors.ts`, tabs, swipe gestures, or board persistence.

3. **Finish the daily workflow with BL-64, then BL-63; validate on the existing Compose stack.** Defer new hosting until the product candidate is worth operating remotely.  
   **Falsifiable success:** a 20,000-character plain-text description with safe links is readable at 390×844 without horizontal scroll; twenty completion tasks archive in one confirmed transaction while concurrent create/move tests preserve contiguous positions; both actions work without any phone-tab layout.  
   **Smallest first step:** add the read-only TaskDetail wrapper around the existing Modal and move the current editor behind an Edit button (`docs/backlog/BL-64.md:19-29`). Follow with the single state-archive endpoint rather than bundling both into one PR.

### Defer

- **BL-61 tabs and the standalone BL-90 gate:** first trial MoveMenu plus stacked/collapsible sections in BL-76. If that simpler layout succeeds, retire tabs rather than implementing them for comparison.
- **BL-67:** valuable before frequent public deployments or multiple replicas, but not ahead of the interaction fixes. Keep it behind BL-80 so session queries inherit bounded database behavior (`docs/backlog/BL-67.md:17-27`).
- **BL-83:** use it when there is a genuine remote-testing need, with off-host backup/restore added to acceptance. It is optional infrastructure, not a release prerequisite (`docs/ROADMAP_BACKLOG.md:128-134`).
- **BL-77 and public exposure:** defer the k3s/Cognito build until the production target is known. BL-27’s launch audit remains mandatory and should test the actual candidate stack, real Google accounts/roles, spoofed forwarding headers, and recovery (`docs/backlog/BL-27.md:22-35`).
- **BL-71, BL-44, BL-43, and BL-21:** respectively wait for validated multi-project need, a second team, a real M2M consumer, and the roadmap’s measured archive/board thresholds (`docs/backlog/BL-71.md:1-5`, `docs/backlog/BL-44.md:1-5`, `docs/ROADMAP_BACKLOG.md:156-177`).

### Cut / Replace

- **Replace BL-90 + tab-first BL-61** with one real-device experiment inside BL-76 and a stacked/collapsible-section prototype.
- **Replace BL-77’s second architecture and second IdP** with a same-artifact Compose/Google launch rehearsal for the solo deployment; retain k3s only for an actual Kubernetes production target.
- **Cut BL-52’s local EC2-style agent dashboard.** Existing Git/worktree inventory and agent tooling already provide the primitives; a dashboard would add another security-sensitive control plane (*inference/product judgment*).
- **Cut BL-28’s experiment menu.** File one hypothesis only when there is a user problem and a falsifier; a discovery umbrella with no experiment is queue mass, not discovery (`docs/ROADMAP_BACKLOG.md:176-180`).





## Closing Block

### 1. Confidence by section

- **A — High:** direct source and roadmap evidence; branch-only material is labeled separately.
- **B — Medium:** the vulnerable code paths and missing bounds are clear, but no live exploit, proxy-chain, database-fault, TLS, or container test was run. DNS-rebinding impact is explicitly inference.
- **C — High:** the non-transactional reads, benchmark assertion, and RLS design assumption were directly traced.
- **D — Medium:** interaction structure is code-backed, but usability ranking needs the proposed real-device session.
- **E — Medium:** repository evidence supports the process critique; productivity cost remains a maintainer judgment.
- **F — Medium:** sequencing is evidence-based, but actual user demand and production-target answers can change it.

### 2. Exact files opened and verified

All paths below are at `925b656` unless explicitly marked branch-only. Searches were used for targeted absence/usage checks; no full test file other than the named scale benchmark was read.

**Root, governance, roadmap, and deployment prose**

- `AGENTS.md`, `.env.example`, `compose.yaml`, `KUBERNETES.md`
- `docs/AWS.md`, `docs/ROADMAP_BACKLOG.md`, `docs/WORKTREE_WORKFLOW.md`, `docs/REVIEW.md`
- `docs/backlog/BL-27.md`, `BL-44.md`, `BL-58.md`, `BL-61.md`, `BL-62.md`, `BL-63.md`, `BL-64.md`, `BL-67.md`, `BL-71.md`, `BL-76.md`, `BL-77.md`, `BL-83.md`, `BL-90.md` (all under `docs/backlog/`)
- `docs/DELIVERED.md` — targeted BL-79/BL-80 registration search only

**Backend application and authentication**

- `backend/src/configure-app.ts`, `backend/src/app.module.ts`, `backend/src/main.ts`, `backend/src/common.ts`, `backend/src/common/throttler.guard.ts`
- `backend/src/auth/auth-config.ts`, `auth.controller.ts`, `auth.dto.ts`, `auth.guard.ts`, `auth.module.ts`, `auth.service.ts`, `cookies.ts`, `crypto-utils.ts`, `csrf.ts`, `jwt.ts`, `oidc-client.ts`, `pkce.ts`, `request-principal.ts`, `return-to.ts`, `roles.ts`, `session-store.ts` (all under `backend/src/auth/`)

**Backend persistence and resources**


- `backend/src/database/entities.ts`, `backend/src/database/data-source.ts`, `backend/src/database/database.module.ts`
- `backend/src/database/migrations/1710000000000-InitialSchema.ts`, `backend/src/database/migrations/1710000001000-ActivePositionMetadata.ts`
- `backend/src/tasks/tasks.service.ts`, `backend/src/tasks/tasks.controller.ts`, `backend/src/tasks/tasks.dto.ts`
- `backend/src/states/states.service.ts`, `backend/src/states/states.controller.ts`, `backend/src/states/states.dto.ts`
- `backend/src/assignees/assignees.service.ts`, `backend/src/assignees/assignees.controller.ts`
- `backend/src/health/health.controller.ts`, `backend/package.json`

**Frontend**

- `frontend/src/App.tsx`, `frontend/src/main.tsx`, `frontend/src/api.ts`, `frontend/src/types.ts`
- `frontend/src/pages/Board.tsx`, `frontend/src/pages/Archive.tsx`
- `frontend/src/components/Managers.tsx`, `TaskForm.tsx`, `TaskCard.tsx`, `KanbanColumn.tsx`, `FilterBar.tsx` (all under `frontend/src/components/`)
- `frontend/src/hooks/useBoardDrag.ts`, `frontend/src/hooks/useBoardFilters.ts`, `frontend/src/hooks/useTaskMutations.ts`, `frontend/src/dragSensors.ts`
- `frontend/src/styles/base.css`, `shell.css`, `filters.css`, `board.css`, `card.css`, `dialog.css`, `form.css`, `managers.css`, `archive.css`, `toast.css` (all under `frontend/src/styles/`), and `frontend/src/styles.css`
- `frontend/package.json`

**Kubernetes and operations**

- `kubernetes/base/backend-deployment.yaml`, `backend-service.yaml`, `database-statefulset.yaml`, `frontend-service.yaml`, `network-policies.yaml`, `backup-cronjob.yaml`, `kustomization.yaml` (all under `kubernetes/base/`)
- `kubernetes/base/scripts/init-database-roles.sh`, `kubernetes/base/scripts/backup-database-cluster.sh`
- `kubernetes/overlays/public-ingress/ingress.yaml`, `frontend-ingress-netpol.patch.yaml`, `kustomization.yaml` (all under `kubernetes/overlays/public-ingress/`)
- `kubernetes/components/oidc-egress/backend-to-oidc.yaml`
- `kubernetes/scripts/backup-database.sh`, `kubernetes/scripts/restore-database.sh`, `kubernetes/scripts/validate-manifests.sh`

**Scale evidence**

- `backend/test/integration/scale-benchmark.spec.ts` — the only test file read in full, to verify the capacity claim

**Branch-only review evidence (not mainline behavior)**

- `ws/bl79-request-origin:backend/src/common/request-origin.ts` — read with `git show`
- Read-only diffs of `backend/src/configure-app.ts`, `frontend/src/api.ts`, and `docs/ROADMAP_BACKLOG.md` on `ws/bl79-request-origin`
- Read-only diffs/stat summaries for BL-79’s and BL-80’s changed-file sets, and targeted BL-80 diffs of `backend/src/database/data-source.ts`, `backend/src/common.ts`, `backend/src/tasks/tasks.service.ts`, `backend/src/states/states.service.ts`, `docs/ROADMAP_BACKLOG.md`, and `docs/DELIVERED.md`

### 3. Five decision-forcing questions for the maintainer

1. **Which single stack will a real solo public installation run—Compose on one server or k3s?** If it is Compose, will you remove BL-77’s Cognito/k3s path and audit Google on the actual artifact instead?
2. **Is a `member` intentionally allowed to delete every task, workflow state, and assignee?** If not, which exact routes become `admin`-only; if yes, why retain a third role?
3. **Will you remove BL-62’s dependency on BL-61/BL-90 today and adopt stacked sections as the phone candidate?** What evidence would still justify implementing tabs?
4. **What are the board’s RPO and RTO, and who performs the restore drill?** If losing one day or the whole server is unacceptable, which backup/export criterion blocks BL-83 and any public launch?
5. **What concrete second-team event authorizes BL-44?** If none is scheduled, can multi-workspace RLS leave the twelve-month plan so bounded database execution and product workflow work own the backend cycle?
