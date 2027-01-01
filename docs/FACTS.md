# Flowboard crystallized facts

Mechanically derived from the working tree by
`node scripts/check-doc-facts.mjs --write`. Running
`node scripts/check-doc-facts.mjs` fails when the first block below drifts, so
no row here is hand-edited. Source size and test counts are recorded once per
release, because nearly every slice changes them and parallel branches would
conflict. The same command prints their current values.

Backlog and audit status is deliberately absent: those are historical registers
kept in [`ROADMAP_BACKLOG.md`](ROADMAP_BACKLOG.md) and
[`AUDIT_REPORT.md`](AUDIT_REPORT.md). See
[`DOC_DISTILLATION.md`](DOC_DISTILLATION.md) for the design behind this file.

<!-- facts:start -->
| Fact | Value |
| --- | --- |
| Runtime | Node `26` (.nvmrc); engines.node `>=26.0.0` backend, `>=26.0.0` frontend |
| Package versions | `flowboard-backend` 1.0.6; `flowboard-frontend` 1.0.6 |
| Compose image tag default | `1.0.6` |
| Kustomize image tags | `1.0.6` |
| HTTP routes | 24 |
<!-- facts:end -->

## Release snapshot

Written by `node scripts/check-doc-facts.mjs --write-release` in the release PR.
The check only requires the `Release` row to match the package version. Feature
PRs leave this block alone.

<!-- release-snapshot:start -->
| Fact | Value |
| --- | --- |
| Release | 1.0.6 |
| Production source | 67 files; 11,060 LOC |
| Backend unit tests | 9 suites; 124 cases |
| Backend integration tests | 11 suites; 138 cases |
| Frontend unit tests | 17 suites; 167 cases |
| Browser E2E | 3 suites; 40 cases |
<!-- release-snapshot:end -->

## Counting rules

- **Production source:** `backend/src` and `frontend/src` files ending in
  `.ts`, `.tsx`, or `.css`, excluding `*.spec.*`, `src/test/`, and `*.d.ts`.
  This is the definition the earlier `36` files / `4,327` LOC baseline used, so
  the numbers stay comparable across snapshots.
- **Test cases:** source-level counts of `it(...)`/`test(...)` plus one case per
  item in an `it.each([...])`/`test.each([...])` literal. Cross-checked against
  the Jest and Vitest runner totals for the backend unit and frontend unit rows
  (they matched exactly at `d1887d8`); the integration row is static because it
  needs PostgreSQL.
- **HTTP routes:** `@Get`/`@Post`/`@Patch`/`@Put`/`@Delete` decorators in
  `backend/src/**/*.controller.ts`.
- **Release tag:** backend/frontend `package.json` version, `compose.yaml`
  `IMAGE_TAG` default, and every `localhost/digitanalogik/flowboard-*` image tag
  under `kubernetes/**`.

## Known not covered

The block stays silent about anything that is not cheaply derivable, so it
cannot replace review:

- Behavioural contracts (locking order, DnD projection, `ValidationPipe`
  settings) — those are invariants in `AGENTS.md` §4.
- Backlog, audit, and change status — those live in the historical registers.
- Runtime evidence (PostgreSQL integration, Compose smoke, K8s drills) — that
  stays in PR evidence tables and CI logs.
