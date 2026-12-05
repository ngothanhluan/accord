# Pull request review replay (Phase 10.1.1, D-21)

## Method

- The pull requests are #132 (ST-LN-60, under 500 changed lines), #29 (BUG-LN-3, 500 to 1500) and #55 (ST-LN-26, over 1500, reviewed per area): merged ticket pull requests of this repository whose ticket `review.md` records the in-ticket review rounds. This repository has no posted pull request review comments, so those rounds are the multi-round history.
- Each pull request is replayed in a leak-free replay repository: one commit for the base and one for each reviewed head, with the ticket's own records removed from every commit and the pin set to the running CLI; the description is the ticket's title and intent (the pull request body only when it is prose: a ticket pull request's body lists the branch's commit subjects, the fixes among them). No original finding reaches a reviewer through the tree, the diff or the description, and a scan of each package proves it.
- Each round dispatches the five core lenses (per area, with `integration`, over about 1500 changed lines), `security` on a trigger and, from round 2, the `threads` reviewer given the replay's own earlier findings. Every reply is read through `accord coverage check`; a first miss gets one retry and a second is shown as `did not read`. Nothing is posted and no pull request is touched.
- The measure is the path-unchanged proxy: the share of findings of round 2 and later on paths not changed between the earlier reviewed head and the round's head, for the replay and for the original `review.md` rounds. It is by path, not by line, because the old records give a path and often no line.
- The baseline is #463: 70 of 102 later-round findings were on lines unchanged since an earlier reviewed commit.

## Per pull request

### #132 ST-LN-60

| round | replay Must/Should/Nice | deferred | ADDRESSED | NOT ADDRESSED | coverage misses | retries | did not read | tokens | minutes | original Must/Should/Nice |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | 0/7/3 | 0 | 0 | 0 | 1 | 1 | 1 | 600244 | 2.2 | 0/1/1 |
| 2 | 0/2/2 | 0 | 0 | 0 | 1 | 1 | 1 | 654058 | 2.3 | 0/0/1 |
| 3 | 0/0/0 | 1 | 0 | 14 | 1 | 1 | 0 | 562612 | 1.8 | 0/1/1 |
| 4 | 0/6/2 | 3 | 0 | 0 | 0 | 0 | 0 | 517104 | 2 | 0/1/1 |
| 5 | 0/5/0 | 1 | 0 | 0 | 2 | 2 | 1 | 782621 | 3.2 | 0/1/0 |

unchanged-path share: replay 5/17, original 0/6
yield proxy (a path-level proxy, not a match of findings): 5 of 6 original later-round findings sit on a path the replay's round 1 also reported

## Against #463

#463 baseline: 70 of 102 later-round findings on lines unchanged since an earlier reviewed commit
- #132 unchanged-path share: replay 5/17, original 0/6
- total unchanged-path share: replay 5/17, original 0/6

The shares are by path, a proxy for #463's share by line; the original rounds were reviewed under older rules.

## What the replay exercised

- D-01 (one reviewer per lens at every size, yield): observed: 5 of 6 original later-round findings sit on a path the replay's round 1 also reported (a path-level proxy)
- D-03 (coverage of every file): observed: 30 replies checked by accord coverage check, 5 missed a file on the first try
- D-04 (one retry, then did not read): observed: 5 retry rows, 3 kept as did not read
- D-12 (closing round and the threads reviewer): observed: 4 closing rounds, 0 ADDRESSED, 14 NOT ADDRESSED, 5 deferred items
- failure-paths reach rule: observed: 7 cases left unreported because nothing reaches them
- smell-in-design Ruling: not observed: no design finding named a smell

## Owner decisions

- Scope of the paid replay: the owner's standing instruction for the phase (translated from Vietnamese: merge and publish yourself, take the recommended option, put what cannot be decided in the backlog, work until the phase closes) was taken as the approval for the replay, and the session chose to run #132 alone first. #132 cost about 3.1M tokens by the runner's count, three times the 1M estimate printed before the run, so #29 and #55 were not run. They are queued in the backlog with this cost, and the live half of D-21 is measured on one pull request only (under 500 changed lines). The totals above are therefore not a measure of the 500 to 1500 and over 1500 line cases.
- D-01 Ruling (the `failure-paths` lens with the reach rule): not contradicted. The replay's round 1 produced three `failure-paths` findings with failing cases, one of them a security finding, and left 7 cases unreported because nothing reaches them. Kept.
- D-18 Ruling (smell items inside `design`): not contradicted and not exercised. No `design` reply reported a smell, and the replayed change adds no code. Kept.
- Deferred sweep ("what did they miss"): not started. The files the lenses did not read were `packages/core/src/generated/skills.ts` (a one-line-per-skill generated file) and `packages/core/test/stage-skills.test.ts`, a large test file read by its changed hunk; a sweep over the same files would meet the same limit.
- No question was put to the owner: no Ruling was contradicted by the numbers.
