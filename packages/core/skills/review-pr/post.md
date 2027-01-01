---
kind: reference
---

# Posting: the floor, the judge split, the head and `gh api`

`/accord-review-pr` follows this file for step 6 (which findings are judged) and step 8 (posting). Nothing here posts without the owner's explicit yes.

**Before the yes.** For a pull request, the posting question names who approved, who asked for changes and how many threads are open, from the `reviews:` and `threads:` lines of `./existing.md`, or says that they were not read and that repeats were not checked. A finding on that file's list `Already on the pull request` (`already raised`, `resolved`, `deferred` or `answered`) is never in the posted body; a security or data-loss finding that file keeps among the findings is not on the list. An `extends` finding is posted only when the owner names its number at the yes.

1. **The floor.** Read it with `accord config get review.post_floor`: `must`, `should` or `nice`; `unset` means `should`. The owner may name another floor in chat; it holds for this run only and is never written to the config.
2. **The split.** Only findings at or above the floor go to an `accord-judge`. A finding below it is listed once, labelled `not judged`, and never posted unless the owner asks to post it; it is then judged first, like any other, before the yes. A team lens's finding keeps its lens name and goes through the same split.
3. **A manual check.** A finding the judge marked needs a manual check is shown to the owner and is not posted by default. The owner opts one in at the yes: it is posted only when the owner names its number at the yes, labelled needs a manual check.
4. **The head.** Before posting, read `gh pr view <n> --json headRefOid` again. When it differs from the head that was reviewed, post nothing: tell the owner `the pull request moved to <new>, reviewed at <old>` and offer two choices, a closing round on `<old>..<new>` (follow `./closing.md` with the base `<old>`; when nothing was posted yet, `accord review-rounds` knows no round, so fetch the new head as `./pr-source.md` says, run it again with `--head <new>`, post with the `marker:` line it prints, and give the `threads` reviewer the unposted findings, written to a file, as its threads file) or posting the findings labelled `reviewed at <old>`. Wait for the answer.
5. **The body.** Write it to a file outside the working tree, its first line the `marker:` line that `accord review-rounds` printed (`./closing.md` step 1). In a closing round the ADDRESSED and NOT ADDRESSED list comes next. Then each finding to post, with its severity, its lens, `file:line` and the judge's evidence, and a `reviewed at <old>` label when the owner chose that in step 4. The findings stay in the body: they are no per-line review comments, and nothing replies on a thread or resolves one.
6. **Send.** From the pull request's `url`: `gh api -X POST repos/<owner>/<repo>/pulls/<n>/reviews -f commit_id=<reviewed head> -f event=COMMENT -F "body=@<file>"`. `<reviewed head>` is the head the findings were judged against, never the one just read. The review is a comment only: never approve and never request changes. On a `gh api` error, show it and stop.
