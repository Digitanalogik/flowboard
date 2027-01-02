# Keeping the docs small and true

Why these docs look the way they do, and how to keep them that way. `make docs-check` enforces the rules marked with ✓.

1. **Every fact has one home.** ✓ for versions, counts and links. Elsewhere, link to it.

   | Question | Home |
   | --- | --- |
   | What must every change respect? | [AGENTS.md](../AGENTS.md) |
   | How does the code work today? | [Knowledge map](KNOWLEDGE_MAP.md) |
   | What comes next, and when is it done? | [Roadmap](ROADMAP_BACKLOG.md) and its specs |
   | Why is it this way, and what did we turn down? | [Decisions](adr/) |
   | How does work reach `main`? | [Workflow](WORKTREE_WORKFLOW.md) |
   | How do I hand work over, or review it? | [Review](REVIEW.md) |
   | How do I start it, and how do I run it in a cluster? | [README](../README.md), [Kubernetes runbook](../KUBERNETES.md) |
   | What have we decided about AWS, and what does it cost? | [Flowboard on AWS](AWS.md) |
   | How many, and which version? | [Facts](FACTS.md), generated |
   | What happened before? | [Delivered](DELIVERED.md), [audit register](AUDIT_REPORT.md), [release audits](audit/README.md), [changelog](../CHANGELOG.md), Git |

2. **Describe today.** ✓ Living docs say what `main` does, not what was planned or how it got there. They do not cite delivered items.
3. **Every living doc has a soft size signal.** The budgets in `docBudgets` (`scripts/check-doc-facts.mjs`) are distillation triggers, not hard merge walls: an overrun prints a `Distillation reminder` advisory and never fails `make docs-check` or `make verify`, even under `--strict`. Address overruns in periodic dedicated distillation passes, taking out detail but never a known limitation; never drop a true fact mid-PR just to fit a byte cap. Raising a budget needs a reason in the pull request.
4. **Prefer a check to a rule.** If a test, a linter or a script can enforce it, write that and keep one line here or none. Add a check only after a fault has got past the existing ones.
5. **Leave out what the code shows.** File lists, signatures and dependency versions go stale first.
6. **History is not context.** Nobody should have to read it to make a change. A spec is deleted on delivery, so move a reason that later work depends on to a [decision](adr/) first.

**What we learned.** The first clean-up, on 2026-12-31, had no size limit, and the docs grew by a third within a day. Most of the false statements found since then were delivered items that the text still described as future work. Rules 2 and 3 come from that. The earlier plan is in `git show v1.0.6:docs/DOC_DISTILLATION.md`.

On 2027-01-01 a full knowledge map lost a true sentence, that no test drives a browser against the real backend. By then the docs had outgrown the app's own source, and four reviewers from different model families advised less process and fewer duplicates. The ends of rules 3 and 4 come from that.
