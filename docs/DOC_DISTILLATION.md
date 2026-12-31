# Documentation distillation: design for crystallized knowledge

**Status:** implemented — S1, S2, S3, S5, S6 and the Q1 bookkeeping rule landed
in this branch; S4 (register shape) and Q3 remain open. No application code,
schema, contract, or CI permission changed.

**Measured against:** `main` at `d1887d8` (2026-12-31), packages at `1.0.4`.

---

## 1. The short version

Flowboard's documentation is not short of content; it is short of **states of
matter**. The same facts (file counts, test counts, release tags, which slice is
done, what is still broken) are typed by hand into four or five documents, and
the only mechanical guard (`scripts/check-roadmap.mjs`) checks IDs, table shape,
DAG cycles, priority monotonicity, and cross-document ID references — nothing
about truth.

The proposal is four rules plus one small checker:

1. **One home per kind of truth.** Generated numbers are generated; contracts are
   hand-written invariants; history is append-only and anchored to a SHA.
2. **Living docs speak only in the present tense.** No "BL-xx adds/will/fixes"
   in `AGENTS.md`, `README.md`, or `docs/KNOWLEDGE_MAP.md`; if a behavior is not
   in `main`, it is not described as a fact.
3. **Status lives only in the registers**, and each delivered row names the merge
   SHA — which makes "merged but not rolled up" mechanically detectable from git.
4. **Anything derivable is never typed twice.** `docs/FACTS.md` is a generated
   block, verified by `node scripts/check-doc-facts.mjs`.

Sections 2–4 are the evidence, 5–7 the design, 8 the rollout slices, 9 the
decisions that need a maintainer.

---

## 2. What was measured

| Artifact | Role today | Lines | Words | Machine-checked |
| --- | --- | ---: | ---: | --- |
| `.clinerules` | Cline entry rules | 23 | 442 | ID refs only |
| `AGENTS.md` | Agent operating guide + invariants | 202 | 2,483 | ID refs only |
| `docs/KNOWLEDGE_MAP.md` | System/architecture reference | 239 | 4,128 | ID refs only |
| `docs/ROADMAP_BACKLOG.md` | Plan + status register | 154 | 5,467 | IDs, table shape, DAG, priority |
| `docs/AUDIT_REPORT.md` | Evidence register | 102 | 2,737 | table shape, 100% coverage |
| `docs/WORKTREE_WORKFLOW.md` | Process + host isolation | 174 | 2,099 | ID refs only |
| `KUBERNETES.md` | Deployment/DR runbook | 436 | 3,851 | ID refs only |
| `README.md` | Product + setup guide | 184 | 1,864 | ID refs only |
| `CHANGELOG.md` | Release history | 31 | 619 | ID refs only |
| `.github/pull_request_template.md` | PR handoff | 27 | 507 | none |
| `.github/ISSUE_TEMPLATE/workstream.md` | Slice reservation | 28 | 394 | none |
| `.agents/skills/worktree-ops/SKILL.md` | Worktree/sandbox runbook | 181 | 907 | ID refs only |

Total governance surface: **~26,700 words**, of which an agent is told to read
`AGENTS.md` + `KNOWLEDGE_MAP.md` + `AUDIT_REPORT.md` + `ROADMAP_BACKLOG.md` +
`WORKTREE_WORKFLOW.md` (**~17,000 words**) before touching code.

Shared invariants are also stated **outside** their owning document: the
`repository.save(loadedEntity)` rule appears in `AGENTS.md §4`,
`KNOWLEDGE_MAP §2`, `ROADMAP` `BL-07`/`BL-29`, `.clinerules`, and
`WORKTREE_WORKFLOW §1`; the port matrix appears in `AGENTS.md`,
`KNOWLEDGE_MAP §1`, `README.md`, `WORKTREE_WORKFLOW §3`, and `SKILL.md §2`.

---

## 3. Drift observed in `main` before this branch

When the prototype checker first ran against `d1887d8` it reported **5 errors and
20 warnings**. Each was real drift between the documents and the code that
shipped; all of it is fixed on this branch (`make docs-check --strict` now
reports `0 error(s), 0 warning(s)`), and the table stays as the record of what
the guard is for:

| # | Drift | Where | Actual |
| --- | --- | --- | --- |
| D1 | "`36` production source files, `4,327` LOC" | `AGENTS.md:18`, `KNOWLEDGE_MAP.md:3`, `ROADMAP_BACKLOG.md:23` | 44 files, 6,781 LOC at `d1887d8`; the quoted numbers are the `4a642cb` count, reproduced exactly by the same definition |
| D2 | `IMAGE_TAG` default `1.0.3` | `KNOWLEDGE_MAP.md:51` | packages, `compose.yaml` and Kustomize are all `1.0.4` (`README.md:79` is correct) |
| D3 | Test inventory "3 suites / 32 tests", "6 / 56", "3 / 17", "10 E2E" | `KNOWLEDGE_MAP.md §6` | 43 backend unit, 58 integration, 76 frontend unit, 19 E2E (`docs/FACTS.md`) |
| D4 | "Known limitations at `4a642cb`" lists `AUD-24`, `AUD-31`, `AUD-06`, `AUD-32`, `AUD-33`, `AUD-26`, `AUD-40`, `AUD-41`, `AUD-48` as current | `README.md:9` | all nine are fixed in `main` by merged `BL-29`, `BL-07`, `BL-31`, `BL-40` (locked row order, targeted updates, `BoardKeyboardSensor`, `align-items: stretch`, `aria-label`s are all present) |
| D5 | "unlocked today, `AUD-06`/`BL-07`" | `KNOWLEDGE_MAP.md:133` | the state-create path is locked and renumbered |
| D6 | 18 slices merged, register still says open | `ROADMAP_BACKLOG.md` `Delivered` lists only `BL-01`–`BL-05` and `BL-20` | merged: `BL-06` `0e332ad`, `BL-07` `ab0faaa`, `BL-09` `ccaefd0`, `BL-13` `6e8ce22`, `BL-14` `541782c`, `BL-15` `c4cafec`, `BL-18` `d1887d8`, `BL-25` `271b296`, `BL-29` `3749eeb`, `BL-31` `d06ace8`, `BL-32` `2397508`, `BL-33` `7db1c66`, `BL-35` `f047d08`, `BL-36` `e5bef65`, `BL-37` `e038202`, `BL-38` `b363b39`, `BL-39` `e10ff71`, `BL-40` `651f993` |
| D7 | Release verdict still says "hold the next release until Wave 0 and Wave 1 `P0` gates close" | `ROADMAP_BACKLOG.md:5`, `AGENTS.md:26-29` | true at `75ca639`; stale as a description of `main` |
| D8 | Two unreferenced artifacts sit in the governance root | `implementation_plan.md` (a `BL-35` handoff with absolute paths under `/home/tatu/Code/Kanban-worktrees/BL-35-tooling/...`), `tools/worktree-command-generator.html` | neither is linked from any checked document |

None of this is a mistake anyone made; it is the predictable result of the
current rules. The batched-rollup rule (`AGENTS.md §6.4`,
`WORKTREE_WORKFLOW §1`) forbids feature PRs from touching the registers, while
the living docs are supposed to stay current. Between milestones the two diverge,
and every agent pays for it by reading stale "known limitations" as present
truth.

---

## 4. Why it drifts (root causes)

1. **Status is written as prose inside living docs.** "`BL-29` adds targeted
   updates" cannot stay true in both the pre- and post-merge world, so the
   sentence must be rewritten on merge — and nothing forces that.
2. **The same fact is duplicated on purpose.** Ports, tags, counts, and
   invariants are restated in 3–5 places because each document tries to be
   self-contained. Every duplicate is a future contradiction.
3. **The registers are both plan and state.** `ROADMAP_BACKLOG.md` holds
   acceptance criteria (evergreen) and `DONE` status (per-merge) in one row, and
   the row is owned by a "coordinator rollup" with no schedule and no check.
4. **Git knows the status; the register does not ask.** The branch convention
   `ws/bl<nn>-<slug>` already records which slice a merge belongs to; no check
   reads it.
5. **Volume is mistaken for rigor.** The biggest cells (up to 2,162 characters in
   `KNOWLEDGE_MAP.md`, 1,404 in `ROADMAP_BACKLOG.md`) are unreadable in a diff,
   invite silent merge conflicts, and force agents to skim — which is exactly how
   D4 gets believed.

---

## 5. Target model: four layers, one rule each

| Layer | Owns | Examples | Rule |
| --- | --- | --- | --- |
| **L0 · Crystal** | Facts a machine can derive | [`FACTS.md`](FACTS.md) (routes, runtime, release tags; source size and test counts per release) | Never hand-edited; regenerated with `--write`, or `--write-release` in a release PR; drift in the first block fails the check |
| **L1 · Contract** | Non-negotiable invariants | `AGENTS.md §4`, `.clinerules` | Present tense only; states *what must hold*, never *who is fixing it* |
| **L2 · Living reference** | How the system works now | `docs/KNOWLEDGE_MAP.md`, `KUBERNETES.md`, `README.md`, `WORKTREE_WORKFLOW.md` | Present tense only; may cite an ID as provenance, never as future work; no counts (link to L0) |
| **L3 · History** | What happened / what was planned | `docs/AUDIT_REPORT.md`, `docs/ROADMAP_BACKLOG.md` + `Delivered`, `CHANGELOG.md` | Append-only snapshots anchored to a SHA/tag; dated entry line mandatory |
| **L4 · Work in flight** | The slice being written | Workstream issue, PR description, PR evidence table | Not a repo file; expires at merge |

Consequences of the split worth calling out:

- **"State vs. status."** If a sentence's truth can change without the code
  changing, it belongs to L3, not L1/L2. "Health returns a sanitized `503`" is
  L2; "`BL-13` adds sanitized `503`s" is L3 and must not appear in L2.
- **Counts leave the prose.** `AGENTS.md`/`KNOWLEDGE_MAP.md` stop quoting file
  and test counts and link to `docs/FACTS.md` instead; the *definition* of each
  count lives once, in that file's counting rules.
- **Registers become immutable evidence plus one mutable index.** Row text in
  `ROADMAP_BACKLOG.md` and `AUDIT_REPORT.md` is history and stops changing; the
  only edit a merge makes is moving an ID into `Delivered` with the merge SHA and
  a link to the PR evidence.
- **Per-slice plans stop living in the repo root.** `implementation_plan.md` is
  the shape of a good handoff, but as a root file it silently rots; the content
  belongs in the issue/PR (L4), or in `docs/plans/<BL-id>.md` only when it is
  explicitly linked and given an expiry.
- **Why the plan does not live in Flowboard itself.** Until the Wave 4 gate
  (`BL-42`, `BL-27`) lands, Flowboard is a single-workspace, unauthenticated app
  (`AUD-29`) with no audit trail, so it cannot be the trustworthy store for its
  own dependencies. The L3 registers plus the `make check-roadmap` frontier are
  the dependency store; `docs/FACTS.md` keeps the numeric claims honest; issues
  and PRs hold work in flight.

---

## 6. The guard: `scripts/check-doc-facts.mjs`

One dependency-free Node script:

```bash
node scripts/check-doc-facts.mjs --write   # regenerate the L0 block in docs/FACTS.md
node scripts/check-doc-facts.mjs --write-release # also record the release's size and test counts
node scripts/check-doc-facts.mjs           # errors fail; warnings report
node scripts/check-doc-facts.mjs --strict  # warnings fail too
```

### Errors (blocking)

| Check | Catches |
| --- | --- |
| Facts-block parity | `docs/FACTS.md` block differs from the working tree (D1, D3) |
| Release snapshot | The source-size and test-count snapshot belongs to a release other than the package version. The counts are not compared with the tree, so parallel branches do not conflict over them |
| Release-tag pins | backend `package.json` version ≠ frontend version ≠ `compose.yaml` `IMAGE_TAG` default ≠ any `localhost/digitanalogik/flowboard-*` tag in `kubernetes/**` |
| Documented release tag | `README.md` / `KNOWLEDGE_MAP.md` claim a tag other than the package version (D2) |
| Inventory claims | Living docs assert a source-file count, LOC count, or Node major that contradicts the tree (D1) |
| Broken relative links | Any checked document links to a path that does not exist |
| Missing checked documents | A document in `check-roadmap.mjs`'s `checkedDocs` is absent |

### Warnings (report, then `--strict` blocks)

| Check | Catches |
| --- | --- |
| Merged but not delivered | A merge whose branch is `ws/bl<nn>-<slug>` whose ID is not `DONE` in `ROADMAP_BACKLOG.md` (D6) |
| Unmapped merged branch | A merged `ws/*` branch carrying no BL id (`ws/document-distillation`, the slice that delivered `BL-45`) that no `Delivered` outcome cites — the blind spot that let a delivered row sit open |
| Stray root artifacts | Root `*.md` or `tools/**` files no checked document references (D8) |

### Deliberate non-goals

- **No prose linting.** Present tense is a review rule (L1/L2 discipline), not a
  regex; a checker that guesses intent will be muted within a week.
- **No behavioural claims.** Locking order, DnD projection, and `ValidationPipe`
  settings stay in `AGENTS.md §4` and their tests.
- **No runtime evidence.** Integration/Compose/K8s results stay in PR evidence
  tables and CI logs. `docs/FACTS.md` counts test *cases*, not test *results*.
- **No register editing.** The script never moves a row; the merging PR (or the
  coordinator for wave-level rollups) does, informed by the warning list.

### Integration (wired)

```make
docs-check:
	node --test scripts/check-doc-facts.test.mjs
	node scripts/check-doc-facts.mjs --strict
```

`docs-check` runs inside `make verify`, and `docs/FACTS.md` plus this file are in
`checkedDocs` in `scripts/check-roadmap.mjs`, so their `BL-*`/`AUD-*` references
are validated like the rest. `check-roadmap.mjs` also requires every
`Delivered` row to carry a backticked merge SHA and no `After` dependency, which
is what makes the self-service rollup rule (Q1) trustworthy. It additionally
enforces parallel-lane readiness: every open `L` row carries a `**Split:**`
disposition (child slice IDs, or a `pending`/`none` triage note), each child is
`S`/`M` with `**Parent:**`, and two claimable rows may never share a write path.

---

## 7. Rollout: six reviewable slices

Ordered so each slice shrinks the next one's diff. Nothing here changes
application behavior, so every slice rolls back by reverting its commit.

| Slice | Track | Files | Outcome | Acceptance |
| --- | --- | --- | --- | --- |
| **S1 · Wire the guard** | `WS-2` | `Makefile`, `scripts/check-roadmap.mjs`, `docs/FACTS.md`, `docs/DOC_DISTILLATION.md` | `make docs-check` exists; both new docs are ID-checked | `make check-roadmap` and `make docs-check` run; `--strict` still red only on D1/D2/D3/D5/D6/D8 until S2–S5 land |
| **S2 · Coordinator rollup** | `WS-2` (coordinator) | `docs/ROADMAP_BACKLOG.md`, `docs/AUDIT_REPORT.md`, `CHANGELOG.md` | The 18 merged IDs move to `Delivered` with SHAs; resolved `AUD-*` rows get a dated resolution note | `check-doc-facts.mjs` reports zero "merged but not delivered" warnings; `make check-roadmap` stays green (rows must keep `DONE` + `Core` + 6 fields) |
| **S3 · De-status living docs** | `WS-1`/`WS-3`/`WS-4` per section, one PR | `AGENTS.md`, `README.md`, `docs/KNOWLEDGE_MAP.md` | Present tense only; counts link to `docs/FACTS.md`; `README.md` "known limitations" becomes a current trust-posture paragraph; `AGENTS.md`/`README.md` baselines name the current SHA/tag | The 5 prototype errors reach zero; no sentence in L1/L2 claims future work |
| **S4 · Register shape** | `WS-2` | `docs/ROADMAP_BACKLOG.md`, `docs/AUDIT_REPORT.md` | Open rows become an index (ID, priority, track, `After`, evidence, one-line outcome); the long `Start/Proceed/Accept` playbooks move into the issue template or `docs/plans/<BL-id>.md` | No table cell above ~300 characters; a simulated concurrent edit of two rows produces no conflict |
| **S5 · Leftovers** | `WS-2` | `implementation_plan.md`, `tools/worktree-command-generator.html`, `docs/WORKTREE_WORKFLOW.md` or `README.md` | Delete the stale `BL-35` handoff; either document the command generator in the worktree workflow or remove it | `check-doc-facts.mjs` reports no stray root artifacts |
| **S6 · Reading path** | `WS-2` | `AGENTS.md` top matter, `.clinerules`, `docs/KNOWLEDGE_MAP.md` | One owner per shared fact (a table of "fact → owning document"); `AGENTS.md` opens with a 5-line read map and a word budget; `.clinerules` stays a thin entry point | Each duplicated invariant has exactly one canonical location and links from the rest |

Two sequencing notes:

- **S2 before S3.** S3's edits are only reviewable once the register stops
  claiming the merged work is open.
- **S4 is the highest-leverage, lowest-urgency slice.** It does not fix a false
  statement, but it removes the conflict surface that makes coordinators defer
  rollups in the first place.

**State of the rollout (2026-12-31):** S1, S2, S3, S5, and S6 are implemented in
this branch (tracked as `BL-45`), together with the Q1 process rule and a new
`check-roadmap` rule that `DONE` rows must carry a backticked merge SHA and no
`After` dependency. S4 is open and tracked as `BL-46`.

---

## 8. Decisions that need a maintainer

| # | Question | Recommendation | State |
| --- | --- | --- | --- |
| **Q1** | Keep batched rollups, or allow the merging PR to move its own row to `Delivered`? | Let an `S`/`M` row flip to `Delivered` (ID + SHA + one line) in the merging PR; keep wave release gates and `AUDIT_REPORT`/`CHANGELOG` batched | **Decided and implemented** (`AGENTS.md §6.4`, `WORKTREE_WORKFLOW.md`, `.clinerules`, PR/issue templates, roadmap rules) |
| **Q2** | Should `docs-check --strict` gate `make verify`? | Yes, once S2–S5 land; until then run errors-only so CI is not red on known drift | **Decided and implemented** — `docs-check` runs strict inside `verify`, green at 0/0 |
| **Q3** | Keep the 2 KB table cells in the registers, or split them out? | Split (S4); registers as indexes, playbooks in issues or `docs/plans/` | **Open** — deferred, no false statement depends on it |
| **Q4** | Are `implementation_plan.md` and `tools/worktree-command-generator.html` wanted? | Delete the first; adopt-or-delete the second, documenting whichever survives | **Decided and implemented** — `implementation_plan.md` removed; the generator page is documented in `WORKTREE_WORKFLOW.md §3` |

---

## 9. How this branch was verified

```text
$ node scripts/check-doc-facts.mjs --write     # before the rollup and doc fixes
Facts: 44 source files / 6,781 LOC, 43 backend unit cases, 58 integration,
       76 frontend unit, 19 E2E, 20 routes, tag 1.0.4
5 error(s), 20 warning(s)                      # the drift listed in section 3

$ node scripts/check-doc-facts.mjs --strict    # after S2, S3, S5
0 error(s), 0 warning(s)

$ node --test scripts/check-doc-facts.test.mjs
tests 5, pass 5, fail 0

$ node --test scripts/check-roadmap.test.mjs ; node scripts/check-roadmap.mjs
tests 6, pass 6, fail 0
Checked 44 backlog items, 48 findings, and 12 documents.

$ make docs-check
node --test scripts/check-doc-facts.test.mjs   # 5 passed
node scripts/check-doc-facts.mjs --strict      # 0 error(s), 0 warning(s)

$ (cd backend && npm test)         # cross-check of the static case counter
Test Suites: 5 passed, Tests: 43 passed

$ (cd frontend && npm test)
Test Files 11 passed (11), Tests 76 passed (76)
```

The counter in `check-doc-facts.mjs` reproduces both runner totals exactly, which
is why `docs/FACTS.md` can state test counts without running the suites. The
integration count (58) is static: it needs PostgreSQL, so it is verified by
`backend-integration` CI, not by the doc checker.

---

## 10. What this does not change

- **No application behavior, schema, contract, or CI permission change.** The
  only new executable code is two scripts under `scripts/` covered by the existing
  root ESLint/Prettier configuration, plus the `check-roadmap` rules.
- **Registers changed only where the merge state required it:** `Delivered` rows,
  the wave sections they emptied, the release verdict, and the bookkeeping rules.
  `AUDIT_REPORT.md` gained the resolution convention only — its 48 finding rows
  are unchanged; `CHANGELOG.md` is untouched.
- **No new dependency, no network access, no Docker.** The checker is Node
  built-ins plus `git log`.
- **Rejected alternative:** generating `README.md`, `KNOWLEDGE_MAP.md`, or the
  registers from templates. They carry judgment (invariants, rationale, evidence
  classes) that does not derive from source; generating them would trade one kind
  of staleness for a generator nobody can review. Generating only the *numbers*
  keeps the prose under human review.
