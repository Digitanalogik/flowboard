**Item:** BL-

**What changes, and for whom:**

## Evidence

| What was checked | Command | Result |
| --- | --- | --- |
| It failed before and passes now | | |
| Everything else still works | `make verify`, `make merge-check` | |
| Extra checks for this kind of change (see `AGENTS.md`) | | |

Tests that used mocks or stubbed HTTP, and checks that were skipped:

## Risk

- The worst that could happen, and how to roll back:
- Needs the maintainer's sign-off (migration, data loss, drag and drop, sign-in, CORS, ingress, Kubernetes security, CI permissions): yes / no

- [ ] The docs match the code, the item's row is in `docs/DELIVERED.md`, and its spec is deleted

**Review:** someone who did not write this, a person or a fresh AI session, comments with the reviewed SHA, what they ran, and `APPROVE` or `REQUEST CHANGES`. Any later change needs a new look.
