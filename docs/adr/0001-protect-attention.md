# ADR 0001 · Protect attention when work is interrupted

**Proposed** · 2027-01-01 · Product workshop · Awaiting a maintainer decision

> Someone who has been away for a month should be able to pick up one useful task before tidying the board.

## Context

People open a board to remember something or to pick up where they left off. Mandatory fields slow down capture. A queue of overdue items can turn returning to work into an afternoon of sorting.

Automation makes the same problem larger. A thousand background events may leave just three decisions for a person. Mirroring every step as a card would bury those decisions.

## Proposed decision

**Capture first.** A title should be enough. Let people organise later, or never. Confirm the save and keep the draft if it fails. Support touch and keyboard. Future dictation may create a draft. It grants no permission to run a job.

**Make it easy to return.** Show where work stopped and the next useful action. Reuse a result or link before asking for another note. A deferred decision must survive a dismissed notification. Make routine mistakes easy to undo.

**Separate tasks from runs.** Flowboard owns the person's task. In a future AI Factory integration the orchestrator owns runs, steps, attempts and results. A separate monitor explains progress, costs and failures. Moving a card to Done cannot certify a run. Reuse lessons about responsive cards, focus and touch. Extract components when both products need them.

**Ask for a decision once.** Show the right person the question, why it matters and a link to the evidence. Retries must not duplicate a request. Late events must not reopen it. If the source stops responding, mark the status unknown and recheck before accepting an action.

| Example | What the person sees |
| --- | --- |
| Buy coffee | One task. No setup or follow-up form. |
| A test fails, retries and passes | The run history stays in the monitor. No interruption. |
| A change needs a choice | “The export omits archived tasks. Include them?” Show the affected result and who can decide. |

## Trade-offs and limits

A single board would be simpler to connect. Separate products require stable links and a way to reconcile stale requests. In return, a person can keep working when the monitor is down or has never been installed.

A personal inbox must be private by default. The shared board cannot promise this through a filter. Use made-up notes in trials. Never send a personal task to an agent without an explicit handoff.

Give each service a revocable identity with only the permissions it needs. The server must authorise reading, editing, issuing commands and approving separately for each item. An executor cannot approve its own work. This proposal grants no machine control or public access.

## Decision test

What can a person stop remembering or doing? What upkeep does the feature add? Can they ignore it for a month and still return? If the upkeep outweighs the work saved, simplify or drop it.

Record the decision, the evidence and the next action. See the [roadmap experiments](../ROADMAP_BACKLOG.md#product-discovery).
