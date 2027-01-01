# Keeping the docs small and true

Why these docs look the way they do, and how to keep them that way. `make docs-check` enforces the rules marked with ✓.

1. **Every fact has one home.** ✓ for versions, counts and links. Elsewhere, link to it.

   | Question | Home |
   | --- | --- |
   | What must every change respect? | [AGENTS.md](../AGENTS.md) |
   | How does the code work today? | [Knowledge map](KNOWLEDGE_MAP.md) |
   | What comes next, and when is it done? | [Roadmap](ROADMAP_BACKLOG.md) and its specs |
   | How does work reach `main`? | [Workflow](WORKTREE_WORKFLOW.md) |
   | How do I hand work over, or review it? | [Review](REVIEW.md) |
   | How do I start it, and how do I run it in a cluster? | [README](../README.md), [Kubernetes runbook](../KUBERNETES.md) |
   | What have we decided about AWS, and what does it cost? | [Flowboard on AWS](AWS.md) |
   | How many, and which version? | [Facts](FACTS.md), generated |
   | What happened before? | [Delivered](DELIVERED.md), [audit register](AUDIT_REPORT.md), [changelog](../CHANGELOG.md), Git |

2. **Describe today.** ✓ Living docs say what `main` does, not what was planned or how it got there. They do not cite delivered items.
3. **Every living doc has a size limit.** ✓ When it is reached, take something out. Raising the limit needs a reason in the pull request.
4. **Prefer a check to a rule.** If a test, a linter or a script can enforce it, write that and keep one line here or none.
5. **Leave out what the code shows.** File lists, signatures and dependency versions go stale first.
6. **History is not context.** Nobody should have to read it to make a change.

**What we learned.** The first clean-up, on 2026-12-31, had no size limit, and the docs grew by a third within a day. Most of the false statements found since then were delivered items that the text still described as future work. Rules 2 and 3 come from that. The earlier plan is in `git show v1.0.6:docs/DOC_DISTILLATION.md`.
