# Release audits

Each report describes the commit it names, not `main`. What became of its findings is in the [roadmap](../ROADMAP_BACKLOG.md#audit-follow-up--2027-01-01). An audit approves nothing, so every change still needs its own [review](../REVIEW.md).

## How to run a pair

1. Pick one commit. Copy the last [charter](charter-2027-01-01.md) and measure its figures again. It tells the auditor what is known, where to look and which sections to write.
2. Give the same charter and commit to two models of different families. Each works alone, reads only, and never sees the other report. Check that it can open the files, and not only their names.
3. Use one API key per audit, so that its price can be read afterwards.
4. Put both reports into one table. Check each finding against `main`, because work goes on meanwhile, and give it one home: a spec, a decision, or a reason to drop it.

## What the first pair gave

Both read `925b656` on 2027-01-01. Two hours after that commit the main findings were in the backlog. The charter was the same, apart from the name of the output file.

| | [Kimi K3.1 Pro](audit-kimi-2027-01-01.md) | [DeepSeek V4.1 Flash](audit-deepseek-2027-01-01.md) |
| --- | --- | --- |
| Price | $2.08 | $0.18 |
| Tokens | 6.1 million | 12.6 million |
| Found alone | A viewer is offered controls that fail. The capacity test measures heap growth, not memory. A server that survives a restart is not backed up | Sessions in the database would end the only way to revoke access. Renaming the CSRF cookie breaks every write. The phone header still took too much room |

Both traced in the code how other websites could write to the board, which the charter had hinted at. One pair shows that two families see different things. It does not rank the models.
