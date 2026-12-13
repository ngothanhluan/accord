---
kind: reference
---

# Building a sliced ticket

Step 8 of `./build.md` reads this file when `plan.md` holds `## Slice` sections (`./plan-slices.md`). A sliced ticket is built, reviewed and verified one slice at a time, and each slice is its own draft pull request stacked on the one before it, so the next slice is built without waiting for a merge. It is done when the last slice's finish is reported and its pull request is waited on.

Slice 1 is built on the ticket's claim branch and slice n on `slice/<id>/<n>`. `accord anchor` prints `Slice: <n> of <m>, from <sha>` there, and it and `accord waves` name only the tasks of the slice this checkout is on. When that line says `in repository <name>`, follow `./repos.md` for the slice.

## Each slice

1. Build the slice's tasks as `./build.md` says, then review the slice with `./review.md`. Its package reads from the slice's start before round 1.
2. A slice before the last gives its review rounds no `--base`: each round reads from the last round's head, the first from the slice's start, and a version 2 review record refuses a `--base` that is not the plan's `baseline:`. The final review of step 7 of `./review.md` reads from the plan's `baseline:` as written, in every slice: it covers the whole ticket up to this checkout, so a later slice's final review reads the earlier slices again.
3. Verify the slice as `./verify.md` says. Its step 6 runs `accord gate done <id> --slice <n>`, and the last slice runs it without `--slice`. A slice before the last ticks only the criteria its `covers:` line names; the last slice ticks the rest and, in the same tick, writes `status: closed`, once, at the verify whose tick finishes the whole ticket; a slice below the last writes none.
4. Run `accord worktree push <id> --branch`.
5. Open the slice's draft pull request as step 4 of `./verify-ci.md` says: `accord pr <id> --slice <n>`, then `gh pr create --draft --title "<title>" --body-file "<body-file>" --base <base>` with the `title:` and `body-file:` lines it printed, where `<base>` is the branch of slice n-1: the claim branch for slice 2, `slice/<id>/<n-1>` after. Give no `--base` for slice 1: the default branch for slice 1. When the ticket links a GitHub issue, `accord pr` ends the last slice's body with `Fixes <repo>#<n>` and every earlier slice's, and every slice built in another repository, with `Refs <repo>#<n>`; GitHub reads `Fixes` only once that pull request targets the default branch, which `accord pr wait` arranges.
6. Before the last slice: run `accord worktree slice <id> <n+1>`, then go on at `./build.md` for that slice. Do not wait for the merge of this pull request, and show no finish report.
7. At the last slice: report the finish as `./finish.md` says, then wait as `./pr-wait.md` says. `accord pr wait <id>` follows the lowest slice pull request still open.

## A change to an earlier slice

A change to slice k after its review is committed on that slice's branch (`accord worktree slice <id> <k>` switches to it). Then take it into each later slice branch, in order: run `accord worktree slice <id> <j>` to switch to that branch (`accord worktree slice <id> 1` goes back to slice 1, the claim branch, from any slice), `accord worktree sync <id>` to merge the branch before it, and `accord worktree push <id> --branch`, then `accord pr --update <id> --slice <j>` when that slice's pull request is open, which makes only accord's block of its body current and prints a `check:` line to follow when the sentences on the pull request were not checked at this head; go back to the slice in work last. Nothing is rebased and nothing is pushed with force: a branch with commits others hold only takes merges. Slices merge in order, and `accord pr wait` moves the next slice's base to the default branch after each merge.
