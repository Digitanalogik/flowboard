# Release audits

Each report describes the commit it names, not `main`. What became of its findings is in the [roadmap](../ROADMAP_BACKLOG.md#audit-follow-up--2027-01-01). A report is input. It approves nothing, and the maintainer decides what it changes.

## How to run a pair

1. Let a local model update the last [charter](charter-2027-01-01.md), read-only. It copies figures from the repo's own scripts instead of counting, keeps history apart from today, and asks questions that do not hint at the answer. Keep it near 1,000 words, because the auditor reads the code itself.
2. Say who uses Flowboard and what has been decided already. The first charter did not, so findings went to revoking access and dividing roles on a board with one user.
3. Give the same charter and commit to two models of different families, each with read access only and in a clone of its own. Check that they can open the files, and not only their names.
4. Use one API key per audit, so that its price can be read afterwards.
5. Put both reports into one table. Check each finding against `main`, because work goes on meanwhile, and give it one home: a spec, a decision, or a reason to drop it.

## The 2027-01-02 set

Four extra reviews of `5ef80eb`, preserved with `1.0.9`: [Astra](audit-astra-2027-01-02.md), [DeepSeek V4.1 Flash](audit-deepseek-2027-01-02.md), [Opus 5.6](audit-opus-2027-01-02.md) and a [Gemini synthesis](audit-summary-gemini-2027-01-02.md). The maintainer wanted them kept in the release; their findings are not yet dispositioned in the roadmap.

## What the first pair gave

Both read `925b656` on 2027-01-01. Two hours after that commit the main findings were in the backlog. The charter was the same, apart from the name of the output file.

| | [Kimi K3.1 Pro](audit-kimi-2027-01-01.md) | [DeepSeek V4.1 Flash](audit-deepseek-2027-01-01.md) |
| --- | --- | --- |
| Price | $2.08 | $0.18 |
| Tokens | 6.1 million | 12.6 million |
| Found alone | A viewer is offered controls that fail. The capacity test measures heap growth, not memory. A server that survives a restart is not backed up | Sessions in the database would end the only way to revoke access. Renaming the CSRF cookie breaks every write. The phone header still took too much room |

Both traced in the code how other websites could write to the board, which the charter had hinted at. DeepSeek ran second and could read a branch with changes drawn from Kimi's report, so the pair was not fully blind. It shows that two families see different things. It does not rank the models.
