## Outcome and scope

- Tracking issue, Wave (`Wave 0`–`4`), Track (`WS-1`–`WS-4`), `BL-*` / `AUD-*` IDs, and lifecycle tier (`Fast-Track` or `Full 8-Stage`)
- User/integration-visible behavior, key architectural decision, affected OpenAPI/SQL/UX contracts, and non-goals
- Base and head SHAs, approved write set (matching `docs/backlog/<BL-id>.md`), and register bookkeeping: this PR moves its own `BL-*` row to `Delivered` in `docs/ROADMAP_BACKLOG.md` in numeric `BL-*` ID order with the merge SHA and a one-line outcome and deletes `docs/backlog/<BL-id>.md` (or states why not — `L` split, wave-level rollup, or no backlog row); `AUDIT_REPORT.md` and `CHANGELOG.md` are left for batched rollups

## Evidence

| Acceptance, invariant, or adverse failure case | Command, port slot, and environment | Observed result and evidence |
| --- | --- | --- |
| Baseline reproduction & failing-then-passing regression | | |
| `make check-roadmap`, `make verify` & `make merge-check` | | |
| Applicable gates (PG 19 HTTP integration, `openapi:check`, Chromium viewports/keyboard, Compose `smoke-test.sh`, Kustomize render) | | |

Clearly distinguish mocked unit tests, browser E2E with stubbed HTTP, real disposable PostgreSQL 19 integration, OpenAPI contract checks, read-only Compose container runtime, static Kustomize rendering, and live cluster execution. Explain any skipped or sandbox-blocked checks. Strip all secrets and personal data.

## Risk, compatibility & independent review

- Prior-binary / database migration rollback compatibility, data safety, known residual risks, and follow-up issue/owner
- Technical docs updated (`KNOWLEDGE_MAP.md`, `KUBERNETES.md`, `README.md`), merge order, and post-merge verification step
- Independent reviewer identity (human or separate AI session) and any required human sign-off (migrations, data loss, DnD state machine, AuthN/AuthZ/Ingress, K8s security, CI permissions)

**Reviewer verdict (`APPROVE` or `REQUEST CHANGES`):** Reviewer records a separate comment with reviewed base/head SHAs, detached worktree verification commands run, independent adverse probe tested, findings, and residual risk. Renew independent review after any code change or rebase.
