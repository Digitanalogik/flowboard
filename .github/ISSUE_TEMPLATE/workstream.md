---
name: Workstream
about: Reserve one reviewable slice inside Flowboard's 4 tracks (WS-1..WS-4)
title: "[WS-][BL-] "
---

## Outcome & lifecycle tier

- Wave (`Wave 0`–`4`), Track (`WS-1`–`WS-4`), Backlog ID(s), and Audit ID(s)
- Lifecycle tier: `Fast-Track (S, single-track, no schema/contract/DnD/Auth/K8s changes)` or `Full 8-Stage`
- Problem statement, user/integration impact, and baseline reproduction or metric
- Observable success criteria, adverse/failure test case, non-goals, and what would falsify the plan
- Dependencies (`After`), interface/SQL/OpenAPI design agreement, rollout, and prior-binary rollback safety

## Reservation

- Coordinator confirmation, accountable owner, and implementing person/AI session
- Independent reviewer (must differ from implementer) and any required human sign-off
- Branch (`ws/<slug>`), worktree path, base SHA, host Compose/Playwright port slot, and shared locks (e.g. migration lock)
- Exact exclusive write paths (mirroring `## Write paths` in `docs/backlog/<BL-id>.md`: source, tests, configs, and directly affected technical doc sections; moving this issue's own row to `Delivered` in `docs/ROADMAP_BACKLOG.md` in numeric `BL-*` ID order and deleting `docs/backlog/<BL-id>.md` are in scope for `S`/`M`, while `AUDIT_REPORT.md` and `CHANGELOG.md` stay for batched wave rollups)

## Handoff & status

- Status (`claimed → coding → review → merged → verified`), current stage, UTC timestamp, and next UTC check-in
- Last verified SHA, outstanding local diff, verification commands run, and linked PR
- Active blocker, owner, revisit time, and next smallest action

Follow [`docs/WORKTREE_WORKFLOW.md`](https://github.com/Digitanalogik/flowboard/blob/main/docs/WORKTREE_WORKFLOW.md) and [`AGENTS.md`](https://github.com/Digitanalogik/flowboard/blob/main/AGENTS.md). Use synthetic fixtures and redact secrets/logs.
