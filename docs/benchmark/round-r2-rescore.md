# Round r2-scout re-scored with path expansion and the candidate list

The saved scout replies of round r2-scout, and the saved scout replies of round r3, scored again by script with part B (path expansion, Phase 8) and part A (the wiring candidate list, Phase 9), against each ticket's true file list read from git.

## What was re-scored, and from where

- r2-scout replies: read from `C:/Work/accord-data/st-ln-46-transcripts`, the owner's copy of 2026-11-27 of the round's transcripts; a reply is the run's last hand-back. 108 replies found.

| sample | first replies found | first replies expected | repairs found | repairs expected |
| --- | ---: | ---: | ---: | ---: |
| 1 (ST-LN-26) | 18 | 18 | 9 | 9 |
| 2 (ST-LN-31) | 18 | 18 | 9 | 9 |
| 4 (ST-LN-30) | 18 | 18 | 9 | 9 |
| 5 (ST-LN-8) | 18 | 18 | 9 | 9 |

- Repairs: arms with a repair run: haiku low, haiku medium, haiku high; arms with first replies and no repair run: sonnet low, sonnet medium, sonnet high (round-r2-scout.md lists the missing ones as "no counted repair run").
- Round r3: 29 replies of `docs/benchmark/round-r3.json` (`parts.scout.runs`), scored at their sample's base from scripts/benchmark-samples-r3.json.

## Cost

weighted cost: 0

No model was run. The replies were paid for in their own rounds; this report reads them back, runs `accord scout check`'s rules and the candidate builder over them at each sample's base commit, and reads the true file lists from git. Nothing was dispatched.

## Ground truth per sample

The report's truth is core's rule (R9): the files modified or deleted by the first-parent commits of `refs/remotes/origin/HEAD` (at `994c18f208a1`) that touch `accord/tickets/<id>/` and add a file there (the ticket's own pull requests), kept where the sample's base tree holds them, the ticket's own file and folder left out. truthOf's list (`scripts/benchmark.mjs`: each `t/<id>` merge, merge base to branch tip, kept where the base holds them) is shown beside it. Every path that differs is named below with its reason.

| sample | base | core's rule | truthOf | scored against |
| --- | --- | ---: | ---: | --- |
| 1 (ST-LN-26) | `159b018a3d5c` | 36 | 36 | core's rule |
| 2 (ST-LN-31) | `26051211dcee` | 68 | 69 | core's rule |
| 4 (ST-LN-30) | `a5506c0a3b16` | 13 | 14 | core's rule |
| 5 (ST-LN-8) | `e087a10bfdee` | 33 | 34 | core's rule |
| r3-1 (ST-LN-21) | `382a1251b477` | 6 | 6 | core's rule |
| r3-2 (BUG-LN-27) | `056cf2f0d673` | 5 | 5 | core's rule |
| r3-3 (BUG-LN-3) | `6cd75c8f8972` | 3 | 3 | core's rule |
| r3-4 (ST-LN-20) | `d102e1632e4b` | 3 | 3 | core's rule |
| r3-5 (ST-LN-55) | `95decec32dad` | 19 | 20 | core's rule |
| r3-6 (ST-LN-17) | `1454153d6f90` | 27 | 28 | core's rule |
| r3-7 (ST-LN-7) | `2604afad1ed0` | 17 | 17 | core's rule |
| r3-8 (ST-LN-19) | `6eff52b03daf` | 14 | 14 | core's rule |

Commits that touch a ticket's folder without adding a file to it are not the ticket's own work (they edit its records, as a repository-wide edit of every ticket does) and are left out of core's list:

| sample | commit | subject | files it changed |
| --- | --- | --- | ---: |
| 2 (ST-LN-31) | `3343f16` | Merge pull request #124 from ngothanhluan/t/ST-LN-58 | 39 |
| 5 (ST-LN-8) | `d146fa0` | Merge pull request #84 from ngothanhluan/t/ST-LN-48 | 237 |
| r3-1 (ST-LN-21) | `d146fa0` | Merge pull request #84 from ngothanhluan/t/ST-LN-48 | 237 |
| r3-3 (BUG-LN-3) | `d146fa0` | Merge pull request #84 from ngothanhluan/t/ST-LN-48 | 237 |
| r3-4 (ST-LN-20) | `d146fa0` | Merge pull request #84 from ngothanhluan/t/ST-LN-48 | 237 |
| r3-7 (ST-LN-7) | `d146fa0` | Merge pull request #84 from ngothanhluan/t/ST-LN-48 | 237 |
| r3-8 (ST-LN-19) | `d146fa0` | Merge pull request #84 from ngothanhluan/t/ST-LN-48 | 237 |

Paths that differ:

| sample | path | only in | reason |
| --- | --- | --- | --- |
| 1 (ST-LN-26) | `accord/product/conventions.md` | neither | not tracked at the base; changed by the ticket's commits, left out of both lists, which keep only files the base tree holds |
| 2 (ST-LN-31) | `accord/tickets/ST-LN-31.md` | truthOf | the ticket's own file, which core's rule leaves out |
| 4 (ST-LN-30) | `.claude/skills/accord-debug/worktree.md` | neither | not tracked at the base; changed by the ticket's commits, left out of both lists, which keep only files the base tree holds |
| 4 (ST-LN-30) | `.claude/skills/accord-verify/worktree.md` | neither | not tracked at the base; changed by the ticket's commits, left out of both lists, which keep only files the base tree holds |
| 4 (ST-LN-30) | `accord/product/conventions.md` | neither | not tracked at the base; changed by the ticket's commits, left out of both lists, which keep only files the base tree holds |
| 4 (ST-LN-30) | `accord/tickets/ST-LN-30.md` | truthOf | the ticket's own file, which core's rule leaves out |
| 5 (ST-LN-8) | `accord/tickets/ST-LN-8.md` | truthOf | the ticket's own file, which core's rule leaves out |
| r3-5 (ST-LN-55) | `accord/tickets/ST-LN-55.md` | truthOf | the ticket's own file, which core's rule leaves out |
| r3-6 (ST-LN-17) | `accord/tickets/ST-LN-17.md` | truthOf | the ticket's own file, which core's rule leaves out |

## B: path expansion, per sample and arm

A shortened path that ends exactly one tracked file reads as that file (Phase 8). "passes now" is a pass of the check with B; "passes without B" is a pass with no failure line removed by expansion; "lines removed" counts the `## Files` entries and the citations whose path expansion resolved. First replies and repairs are apart.

| sample | arm | kind | replies | pass now (with B) | pass without B | failure lines removed by B |
| --- | --- | --- | ---: | ---: | ---: | ---: |
| 1 (ST-LN-26) | haiku low | first | 3 | 0 | 0 | 91 |
| 1 (ST-LN-26) | haiku medium | first | 3 | 0 | 0 | 57 |
| 1 (ST-LN-26) | haiku high | first | 3 | 0 | 0 | 64 |
| 1 (ST-LN-26) | sonnet low | first | 3 | 0 | 0 | 56 |
| 1 (ST-LN-26) | sonnet medium | first | 3 | 0 | 0 | 54 |
| 1 (ST-LN-26) | sonnet high | first | 3 | 0 | 0 | 66 |
| 1 (ST-LN-26) | haiku low | repair | 3 | 0 | 0 | 10 |
| 1 (ST-LN-26) | haiku medium | repair | 3 | 0 | 0 | 1 |
| 1 (ST-LN-26) | haiku high | repair | 3 | 0 | 0 | 0 |
| 2 (ST-LN-31) | haiku low | first | 3 | 0 | 0 | 76 |
| 2 (ST-LN-31) | haiku medium | first | 3 | 0 | 0 | 68 |
| 2 (ST-LN-31) | haiku high | first | 3 | 0 | 0 | 44 |
| 2 (ST-LN-31) | sonnet low | first | 3 | 0 | 0 | 20 |
| 2 (ST-LN-31) | sonnet medium | first | 3 | 0 | 0 | 11 |
| 2 (ST-LN-31) | sonnet high | first | 3 | 0 | 0 | 98 |
| 2 (ST-LN-31) | haiku low | repair | 3 | 0 | 0 | 0 |
| 2 (ST-LN-31) | haiku medium | repair | 3 | 0 | 0 | 6 |
| 2 (ST-LN-31) | haiku high | repair | 3 | 0 | 0 | 3 |
| 4 (ST-LN-30) | haiku low | first | 3 | 0 | 0 | 24 |
| 4 (ST-LN-30) | haiku medium | first | 3 | 0 | 0 | 25 |
| 4 (ST-LN-30) | haiku high | first | 3 | 0 | 0 | 30 |
| 4 (ST-LN-30) | sonnet low | first | 3 | 0 | 0 | 29 |
| 4 (ST-LN-30) | sonnet medium | first | 3 | 0 | 0 | 21 |
| 4 (ST-LN-30) | sonnet high | first | 3 | 0 | 0 | 31 |
| 4 (ST-LN-30) | haiku low | repair | 3 | 1 | 1 | 4 |
| 4 (ST-LN-30) | haiku medium | repair | 3 | 0 | 0 | 5 |
| 4 (ST-LN-30) | haiku high | repair | 3 | 0 | 0 | 2 |
| 5 (ST-LN-8) | haiku low | first | 3 | 0 | 0 | 39 |
| 5 (ST-LN-8) | haiku medium | first | 3 | 0 | 0 | 30 |
| 5 (ST-LN-8) | haiku high | first | 3 | 0 | 0 | 38 |
| 5 (ST-LN-8) | sonnet low | first | 3 | 0 | 0 | 45 |
| 5 (ST-LN-8) | sonnet medium | first | 3 | 0 | 0 | 22 |
| 5 (ST-LN-8) | sonnet high | first | 3 | 0 | 0 | 90 |
| 5 (ST-LN-8) | haiku low | repair | 3 | 0 | 0 | 0 |
| 5 (ST-LN-8) | haiku medium | repair | 3 | 0 | 0 | 3 |
| 5 (ST-LN-8) | haiku high | repair | 3 | 1 | 1 | 0 |
| all | all arms | first | 72 | 0 | 0 | 1129 |
| all | all arms | repair | 36 | 2 | 2 | 34 |

## A: the candidate list, per sample

The list is built at the sample's base from the reply's own-repository `## Files` entries as the check expands them (tests that import a seed, files that import a seed, files that use a name a seed exports), at most 12 listed, and counted against the files the reply missed, whatever its other failures. The candidate dispatch needs a model and was not run, so every "upper bound" assumes the scout would confirm each missed file the list shows.

### `## Files` scope (D-10)

| sample | kind | replies | truth files | missed | shown by A (cap 12) | shown by A (uncapped) | recall now | upper bound (cap) | upper bound (uncapped) | candidates listed (mean) | left out by the cap |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 (ST-LN-26) | first | 18 | 648 | 601 | 16 | 38 | 0.073 | 0.097 | 0.131 | 5.333 | 161 |
| 1 (ST-LN-26) | repair | 9 | 324 | 324 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| 2 (ST-LN-31) | first | 18 | 1224 | 1177 | 23 | 70 | 0.038 | 0.057 | 0.096 | 6.056 | 284 |
| 2 (ST-LN-31) | repair | 9 | 612 | 605 | 5 | 10 | 0.011 | 0.02 | 0.028 | 2.667 | 35 |
| 4 (ST-LN-30) | first | 18 | 234 | 181 | 7 | 27 | 0.226 | 0.256 | 0.342 | 7.833 | 300 |
| 4 (ST-LN-30) | repair | 9 | 117 | 101 | 3 | 10 | 0.137 | 0.162 | 0.222 | 5 | 54 |
| 5 (ST-LN-8) | first | 18 | 594 | 531 | 76 | 124 | 0.106 | 0.234 | 0.315 | 9.833 | 93 |
| 5 (ST-LN-8) | repair | 9 | 297 | 273 | 30 | 45 | 0.081 | 0.182 | 0.232 | 7.667 | 25 |
| all | first | 72 | 2700 | 2490 | 122 | 259 | 0.111 | 0.161 | 0.221 | 7.264 | 838 |
| all | repair | 36 | 1350 | 1303 | 38 | 65 | 0.057 | 0.091 | 0.121 | 3.833 | 114 |

### Whole-reply scope (the published r2 definition)

| sample | kind | replies | missed | shown by A (cap 12) | recall now | upper bound (cap) |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| 1 (ST-LN-26) | first | 18 | 481 | 15 | 0.258 | 0.281 |
| 1 (ST-LN-26) | repair | 9 | 207 | 0 | 0.361 | 0.361 |
| 2 (ST-LN-31) | first | 18 | 964 | 17 | 0.212 | 0.226 |
| 2 (ST-LN-31) | repair | 9 | 410 | 2 | 0.33 | 0.333 |
| 4 (ST-LN-30) | first | 18 | 138 | 5 | 0.41 | 0.432 |
| 4 (ST-LN-30) | repair | 9 | 68 | 2 | 0.419 | 0.436 |
| 5 (ST-LN-8) | first | 18 | 384 | 54 | 0.354 | 0.444 |
| 5 (ST-LN-8) | repair | 9 | 177 | 19 | 0.404 | 0.468 |
| all | first | 72 | 1967 | 91 | 0.308 | 0.346 |
| all | repair | 36 | 862 | 23 | 0.379 | 0.4 |

### Code graph list (CG-05)

A code-graph tool (1.6.7) was run once per base commit, indexing a temporary worktree of it, and asked for the files that directly import or call into each of the reply's own-repository `## Files` entries (one `affected` call per entry, depth 1, recorded in docs/benchmark/round-r2-rescore-graph-spike.md). The list is counted against the same missed files as D-05's capped list: "shown by D-05" is that list, "shown by graph" the graph's, "shown by both" the files either shows. "graph adds to D-05" is shown by both minus shown by D-05, "D-05 adds to graph" is shown by both minus shown by graph. No model ran: the graph list, like D-05's, is a list of files to look at, so every count is an upper bound on what a scout would then confirm.

| sample | kind | replies | truth files | missed | shown by D-05 | shown by graph | shown by both | graph adds to D-05 | D-05 adds to graph | D-05 list size (mean) | graph list size (mean) |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 (ST-LN-26) | first | 18 | 648 | 601 | 16 | 26 | 26 | 10 | 0 | 5.333 | 6.5 |
| 1 (ST-LN-26) | repair | 9 | 324 | 324 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| 2 (ST-LN-31) | first | 18 | 1224 | 1177 | 23 | 19 | 39 | 16 | 20 | 6.056 | 3.444 |
| 2 (ST-LN-31) | repair | 9 | 612 | 605 | 5 | 2 | 6 | 1 | 4 | 2.667 | 0.778 |
| 4 (ST-LN-30) | first | 18 | 234 | 181 | 7 | 20 | 20 | 13 | 0 | 7.833 | 14.722 |
| 4 (ST-LN-30) | repair | 9 | 117 | 101 | 3 | 8 | 8 | 5 | 0 | 5 | 7.889 |
| 5 (ST-LN-8) | first | 18 | 594 | 531 | 76 | 35 | 90 | 14 | 55 | 9.833 | 5.056 |
| 5 (ST-LN-8) | repair | 9 | 297 | 273 | 30 | 10 | 35 | 5 | 25 | 7.667 | 2.889 |
| all | first | 72 | 2700 | 2490 | 122 | 100 | 175 | 53 | 75 | 7.264 | 7.431 |
| all | repair | 36 | 1350 | 1303 | 38 | 20 | 49 | 11 | 29 | 3.833 | 2.889 |
| r3-1 (ST-LN-21) | reply | 4 | 24 | 0 | 0 | 0 | 0 | 0 | 0 | 12 | 1 |
| r3-2 (BUG-LN-27) | reply | 4 | 20 | 0 | 0 | 0 | 0 | 0 | 0 | 12 | 105.75 |
| r3-3 (BUG-LN-3) | reply | 4 | 12 | 0 | 0 | 0 | 0 | 0 | 0 | 1 | 1 |
| r3-4 (ST-LN-20) | reply | 3 | 9 | 0 | 0 | 0 | 0 | 0 | 0 | 12 | 4 |
| r3-5 (ST-LN-55) | reply | 3 | 57 | 42 | 1 | 1 | 1 | 0 | 0 | 12 | 13 |
| r3-6 (ST-LN-17) | reply | 4 | 108 | 71 | 3 | 23 | 23 | 20 | 0 | 12 | 81.25 |
| r3-7 (ST-LN-7) | reply | 4 | 68 | 16 | 0 | 1 | 1 | 1 | 0 | 12 | 69.25 |
| r3-8 (ST-LN-19) | reply | 3 | 42 | 0 | 0 | 0 | 0 | 0 | 0 | 12 | 73.333 |
| all r3 | reply | 29 | 340 | 129 | 4 | 25 | 25 | 21 | 0 | 10.483 | 44.966 |

The two lists are not the same size: D-05's is capped at 12 files, the graph's is not capped (every direct importer of every seed), so "graph list size" is the number of files a scout would have to look at.

## Sample 4 (ST-LN-30), its saved replies on their own

27 replies: 18 first and 9 repairs.

| reply | kind | arm | passes now | passes without B | lines removed by B | recall (`## Files`) | recall (whole reply) | missed (`## Files`) | shown by A | shown by graph | shown by both | upper bound (`## Files`) |
| --- | --- | --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `scout-4-haiku-low-1` | first | haiku low | no | no | 14 | 0 | 0.385 | 13 | 0 | 0 | 0 | 0 |
| `scout-4-haiku-low-2` | first | haiku low | no | no | 4 | 0.231 | 0.385 | 10 | 0 | 1 | 1 | 0.231 |
| `scout-4-haiku-low-3` | first | haiku low | no | no | 6 | 0.308 | 0.308 | 9 | 0 | 2 | 2 | 0.308 |
| `scout-4-haiku-medium-1` | first | haiku medium | no | no | 6 | 0 | 0.308 | 13 | 0 | 0 | 0 | 0 |
| `scout-4-haiku-medium-2` | first | haiku medium | no | no | 10 | 0 | 0.385 | 13 | 0 | 0 | 0 | 0 |
| `scout-4-haiku-medium-3` | first | haiku medium | no | no | 9 | 0 | 0.231 | 13 | 0 | 0 | 0 | 0 |
| `scout-4-haiku-high-1` | first | haiku high | no | no | 10 | 0.231 | 0.385 | 10 | 2 | 2 | 2 | 0.385 |
| `scout-4-haiku-high-2` | first | haiku high | no | no | 9 | 0 | 0.462 | 13 | 0 | 0 | 0 | 0 |
| `scout-4-haiku-high-3` | first | haiku high | no | no | 11 | 0.308 | 0.538 | 9 | 1 | 1 | 1 | 0.385 |
| `scout-4-sonnet-low-1` | first | sonnet low | no | no | 9 | 0.231 | 0.308 | 10 | 0 | 2 | 2 | 0.231 |
| `scout-4-sonnet-low-2` | first | sonnet low | no | no | 11 | 0.231 | 0.462 | 10 | 1 | 2 | 2 | 0.308 |
| `scout-4-sonnet-low-3` | first | sonnet low | no | no | 9 | 0.231 | 0.308 | 10 | 0 | 2 | 2 | 0.231 |
| `scout-4-sonnet-medium-1` | first | sonnet medium | no | no | 9 | 0.462 | 0.462 | 7 | 0 | 1 | 1 | 0.462 |
| `scout-4-sonnet-medium-2` | first | sonnet medium | no | no | 8 | 0.308 | 0.385 | 9 | 0 | 2 | 2 | 0.308 |
| `scout-4-sonnet-medium-3` | first | sonnet medium | no | no | 4 | 0.308 | 0.462 | 9 | 0 | 1 | 1 | 0.308 |
| `scout-4-sonnet-high-1` | first | sonnet high | no | no | 7 | 0.538 | 0.615 | 6 | 1 | 1 | 1 | 0.615 |
| `scout-4-sonnet-high-2` | first | sonnet high | no | no | 8 | 0.385 | 0.615 | 8 | 1 | 1 | 1 | 0.462 |
| `scout-4-sonnet-high-3` | first | sonnet high | no | no | 16 | 0.308 | 0.385 | 9 | 1 | 2 | 2 | 0.385 |
| `scout-4-haiku-low-1-fix` | repair | haiku low | no | no | 0 | 0.154 | 0.462 | 11 | 0 | 2 | 2 | 0.154 |
| `scout-4-haiku-low-2-fix` | repair | haiku low | no | no | 4 | 0.231 | 0.385 | 10 | 0 | 1 | 1 | 0.231 |
| `scout-4-haiku-low-3-fix` | repair | haiku low | yes | yes | 0 | 0.308 | 0.385 | 9 | 0 | 2 | 2 | 0.308 |
| `scout-4-haiku-medium-1-fix` | repair | haiku medium | no | no | 3 | 0 | 0.308 | 13 | 0 | 0 | 0 | 0 |
| `scout-4-haiku-medium-2-fix` | repair | haiku medium | no | no | 0 | 0 | 0.385 | 13 | 0 | 0 | 0 | 0 |
| `scout-4-haiku-medium-3-fix` | repair | haiku medium | no | no | 2 | 0 | 0.308 | 13 | 0 | 0 | 0 | 0 |
| `scout-4-haiku-high-1-fix` | repair | haiku high | no | no | 0 | 0.231 | 0.385 | 10 | 2 | 2 | 2 | 0.385 |
| `scout-4-haiku-high-2-fix` | repair | haiku high | no | no | 0 | 0 | 0.538 | 13 | 0 | 0 | 0 | 0 |
| `scout-4-haiku-high-3-fix` | repair | haiku high | no | no | 2 | 0.308 | 0.615 | 9 | 1 | 1 | 1 | 0.385 |

## Round r3 replies

29 replies of round r3 were produced after Phase 8's path expansion, so they show A's candidate gain with B already in.

| reply | kind | arm | passes now | passes without B | lines removed by B | recall (`## Files`) | recall (whole reply) | missed (`## Files`) | shown by A | shown by graph | shown by both | upper bound (`## Files`) |
| --- | --- | --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `scout-1-haiku-high-1` | arm | haiku high | yes | yes | 0 | 1 | 1 | 0 | 0 | 0 | 0 | 1 |
| `scout-1-haiku-low-1` | arm | haiku low | yes | yes | 0 | 1 | 1 | 0 | 0 | 0 | 0 | 1 |
| `scout-1-opus-medium-1` | step-up | opus medium | no | no | 0 | 1 | 1 | 0 | 0 | 0 | 0 | 1 |
| `scout-1-sonnet-medium-1` | arm | sonnet medium | no | no | 0 | 1 | 1 | 0 | 0 | 0 | 0 | 1 |
| `scout-2-haiku-high-1` | arm | haiku high | yes | yes | 0 | 1 | 1 | 0 | 0 | 0 | 0 | 1 |
| `scout-2-haiku-low-1` | arm | haiku low | yes | yes | 0 | 1 | 1 | 0 | 0 | 0 | 0 | 1 |
| `scout-2-opus-medium-1` | step-up | opus medium | yes | yes | 0 | 1 | 1 | 0 | 0 | 0 | 0 | 1 |
| `scout-2-sonnet-medium-1` | arm | sonnet medium | no | no | 0 | 1 | 1 | 0 | 0 | 0 | 0 | 1 |
| `scout-3-haiku-high-1` | arm | haiku high | yes | yes | 0 | 1 | 1 | 0 | 0 | 0 | 0 | 1 |
| `scout-3-haiku-low-1` | arm | haiku low | no | no | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 1 |
| `scout-3-opus-medium-1` | step-up | opus medium | no | no | 0 | 1 | 1 | 0 | 0 | 0 | 0 | 1 |
| `scout-3-sonnet-medium-1` | arm | sonnet medium | no | no | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 1 |
| `scout-4-haiku-high-1` | arm | haiku high | yes | yes | 0 | 1 | 1 | 0 | 0 | 0 | 0 | 1 |
| `scout-4-haiku-low-1` | arm | haiku low | yes | yes | 0 | 1 | 1 | 0 | 0 | 0 | 0 | 1 |
| `scout-4-sonnet-medium-1` | arm | sonnet medium | yes | yes | 0 | 1 | 1 | 0 | 0 | 0 | 0 | 1 |
| `scout-5-haiku-high-1` | arm | haiku high | yes | yes | 0 | 0.316 | 0.316 | 13 | 0 | 0 | 0 | 0.316 |
| `scout-5-haiku-low-1` | arm | haiku low | yes | yes | 0 | 0.158 | 0.263 | 16 | 1 | 1 | 1 | 0.211 |
| `scout-5-sonnet-medium-1` | arm | sonnet medium | yes | yes | 0 | 0.316 | 0.368 | 13 | 0 | 0 | 0 | 0.316 |
| `scout-6-haiku-high-1` | arm | haiku high | yes | yes | 0 | 0.407 | 0.444 | 16 | 0 | 5 | 5 | 0.407 |
| `scout-6-haiku-low-1` | arm | haiku low | yes | yes | 0 | 0.185 | 0.259 | 22 | 1 | 8 | 8 | 0.222 |
| `scout-6-opus-medium-1` | step-up | opus medium | yes | yes | 0 | 0.407 | 0.407 | 16 | 1 | 5 | 5 | 0.444 |
| `scout-6-sonnet-medium-1` | arm | sonnet medium | no | no | 2 | 0.37 | 0.407 | 17 | 1 | 5 | 5 | 0.407 |
| `scout-7-haiku-high-1` | arm | haiku high | yes | no | 1 | 0.824 | 0.824 | 3 | 0 | 0 | 0 | 0.824 |
| `scout-7-haiku-low-1` | arm | haiku low | no | no | 1 | 0.706 | 0.706 | 5 | 0 | 0 | 0 | 0.706 |
| `scout-7-opus-medium-1` | step-up | opus medium | yes | no | 1 | 0.765 | 0.824 | 4 | 0 | 0 | 0 | 0.765 |
| `scout-7-sonnet-medium-1` | arm | sonnet medium | no | no | 1 | 0.765 | 0.765 | 4 | 0 | 1 | 1 | 0.765 |
| `scout-8-haiku-high-1` | arm | haiku high | yes | yes | 0 | 1 | 1 | 0 | 0 | 0 | 0 | 1 |
| `scout-8-haiku-low-1` | arm | haiku low | yes | yes | 0 | 1 | 1 | 0 | 0 | 0 | 0 | 1 |
| `scout-8-sonnet-medium-1` | arm | sonnet medium | yes | yes | 0 | 1 | 1 | 0 | 0 | 0 | 0 | 1 |

Of those 29: 20 pass now, 18 would pass without B, 8 failure lines are removed by B; `## Files` recall is 0.801 now and 0.806 with the candidate list shown (4 of 129 missed files).

Check of the re-score: the round stored `accord scout check` for 29 of these replies, run on its replay; this re-score agrees with it for 29 of them.

## Done tickets in this repository

done tickets on origin/main: 68; with a saved scout.md: 4; scored: 4; done with no saved scout.md (not scorable by D-10): 64

The done tickets are the ones core's own `isDone` calls done over `origin/main`'s `accord/` files that hold a saved `accord/tickets/<id>/scout.md`. Each is scored like a saved reply: the saved `scout.md` is the reply, its base is the commit that added it, its truth is core's rule (the files modified or deleted by the ticket's own first-parent commits that the base's parent held), and its D-05 list and graph list are built in a worktree of that base. A ticket this section cannot score is listed below with its reason, never scored against an empty list.

| ticket | base | truth files | missed | shown by D-05 | shown by graph | shown by both | graph adds to D-05 | D-05 adds to graph | D-05 list size (mean) | graph list size (mean) |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| BUG-LN-24 | `6424b7429302` | 3 | 0 | 0 | 0 | 0 | 0 | 0 | 3 | 3 |
| BUG-LN-25 | `df86b37872b1` | 10 | 4 | 0 | 3 | 3 | 3 | 0 | 12 | 209 |
| BUG-LN-27 | `b676d109e225` | 5 | 2 | 0 | 1 | 1 | 1 | 0 | 12 | 25 |
| BUG-LN-28 | `750fc1240996` | 5 | 0 | 0 | 0 | 0 | 0 | 0 | 3 | 13 |
| all |  | 23 | 6 | 0 | 4 | 4 | 4 | 0 | 7.5 | 62.5 |

The files the scouts missed:

| ticket | missed file | kind | shown by D-05 | shown by graph |
| --- | --- | --- | --- | --- |
| BUG-LN-25 | `packages/cli/src/commands/diff-package.ts` | other | no | yes |
| BUG-LN-25 | `packages/cli/src/commands/gate.ts` | other | no | yes |
| BUG-LN-25 | `packages/cli/src/commands/round.ts` | other | no | yes |
| BUG-LN-25 | `packages/core/src/generated/templates.ts` | generated copy | no | no |
| BUG-LN-27 | `packages/cli/src/load/fs.ts` | other | no | no |
| BUG-LN-27 | `packages/cli/src/run.ts` | other | no | yes |

## Limits

- A is an upper bound: the candidate dispatch needs a model and was not run, so which candidates a scout would confirm is not known. A missed file the list shows counts as found.
- The candidate list is computed at the sample's base from the tracked files there, capped at 12 (`CANDIDATE_CAP`) and uncapped; the saved replies hold no `## Wiring` section, because they predate it.
- "passes without B" counts a reply that passes with no failure line removed by expansion; every other failure is the same with or without B.
- The true file list is a signal, not exact truth: it is the existing files the ticket's commits changed (D-10), and a file the ticket created never counts against a scout.
- A commit that touches a ticket's folder without adding a file there is left out of the true file list, so a follow-up pull request of the ticket that only edits files already in its folder is left out too.
- Round r3 replies are scored on the sample's base tree with the replay's own changes (the sample's `apply` files and the claim commit's pin of the config's `accord:` line and the ticket's `ruleset:` line, from `scripts/r3-replay.mjs`); the check of the re-score above compares the result with what the round stored.
- Recall is given in two scopes: `## Files` (D-10, the entries as the check expands them) and the whole reply (the definition round-r2-replica.md published).
- The graph list is the direct importers (depth 1) of each `## Files` entry, as the spike recorded; the tool also traces importers transitively (its default depth is 5), which is not measured here because it is far wider than D-05's list and would show more by size alone.
- Both lists are computed from the files at the base commit; a file the graph tool did not index (not code, or a language it does not parse) cannot appear in its list.
- A done ticket is scored only when it holds a saved `scout.md`; the others are counted in one line and cannot be scored by D-10.
