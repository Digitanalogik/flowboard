# Handing over and reviewing

Every change is approved by someone who did not write it: a person, or a fresh AI session, preferably of another model family. This page is for both sides.

## Handing over

Before first review, commit, fetch and bring the branch up to date with `origin/main`. Rebase only before the first push. On a published branch, merge `origin/main` when needed. If unsure whether a branch has been published, preserve its history. Pass the [checks for this change](../AGENTS.md#commands). Then ask yourself:

> **Has someone who did not write it approved exactly this commit?**

- **Yes:** say who, and name the commit. The maintainer can merge it.
- **No, or you cannot tell:** write a review request with the headings of the [PR template](../.github/pull_request_template.md). If there is no PR yet, put it in your last message.

Passing tests are not an approval, and neither is an approval of an earlier commit. A stranger should be able to start from your request in five minutes:

- **Start here:** the one or two places where a mistake would do the most harm.
- **Least sure about:** what you assumed or guessed, and the simpler design you turned down.
- **Try to break it:** exact commands or clicks for the attacks most likely to work.
- **Not checked:** what you skipped, and what you tried only with mocks or stubbed HTTP.

## Reviewing

```bash
make ws-review SLUG=bl56-four-columns SHA=<commit>
```

1. Read the item's latest spec on the target branch before the diff. If the PR deletes the spec, compare it with the version the author started from. Explicitly account for every acceptance change that arrived during the work. For a release, verify behavior on the named images and record rollback evidence.
2. Work through the request. Then look where it does not point, because its author cannot see their own blind spots.
3. Try to break the change in at least one way that the author did not suggest. Earlier reviews found these faults:

   | Ask | What had gone wrong |
   | --- | --- |
   | Can "failed", "offline" or "still loading" pass for zero or empty? | A column with archived tasks was called empty |
   | What if the user cancels, clicks twice or opens another row while a request runs? | Focus went to the wrong row, and the confirm button stayed disabled |
   | Does the test fail when you break the code? | A test looked for secrets in a list that was already empty |
   | Does the version that gets deployed know the new setting? | The pinned image was older and ignored the sign-in setting |
   | Do the docs promise more than the code does? | They said that roles keep strangers out. Roles only limit writing |
   | Did it open something it did not mean to? | The LAN backend gained access to the internet |
   | Can the plan work at all? | A network policy was supposed to name a host. It can only name addresses, pods and namespaces |

4. Answer on the PR: the commit, `APPROVE` or `REQUEST CHANGES`, what you ran, how you tried to break it, what you found and whether it blocks, and what you did not check.

A new head needs independent approval; the sync exception is below. For a merge, inspect `git show --remerge-diff <merge>` for conflict resolutions. Compare the PR against its new base and test how the changes work together. For a rebase use `git range-diff <old-base>..<old-head> <new-base>..<new-head>` and check delivery references.

When only main advanced, the approval survives if the changes are unrelated, the trial merge is clean and checks pass on the combined result. A conflict resolution, or a change to auth, data, drag and drop, ingress or Kubernetes security, needs a fresh review.

The maintainer also signs off on migrations, possible data loss, drag-and-drop architecture, sign-in, CORS, ingress, Kubernetes security and CI permissions. An AI review does not replace that.
