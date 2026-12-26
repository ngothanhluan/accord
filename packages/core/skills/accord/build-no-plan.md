---
kind: reference
---

# Building with the plan stage off

`accord anchor` printed `stages off for lane <L>:` naming plan. There is no `plan.md`: the whole ticket is one task, task 1. It is done when task 1 has a ledger line and step 6 has read the file `accord anchor` names.

Before step 1, when `tests.report` is set and `accord/tests-baseline.txt` is absent, take the tests baseline, before any executor is dispatched, as `./plan-baseline.md` says: nothing else asks for it with the plan stage off, and without it every test case already in the suite counts as untraced. Run `tests.full` only while `git status --porcelain` (staged, unstaged and untracked paths) lists no path outside `accord/` and `git diff --stat <fork point>` (the fork point is `git merge-base HEAD <default branch>`; it covers commits and the working tree) shows none either; otherwise ask the owner. An executor leaves its work uncommitted until step 4, so a resumed run on a dirty tree has an executor's code in it. Never take the baseline after an executor has written code. There is no plan-ready commit: the baseline commit stays alone, and its Ruling goes into the ledger commit of step 4.

1. Run `accord brief <id> 1 --out brief-1.md`, which writes the brief into the git-ignored `.accord-reports/<id>/` folder, so it is never committed, and dispatch one fresh executor as step 2 of `./build.md` says, with the path its `file:` line prints, only. The brief holds the whole ticket.

2. When it reports, run no test command yourself: step 3's `accord task-done` reads the test report of its own run after its last commit. When it refuses that report as written before the last commit, run the test command the brief printed (`tests.affected`, or `tests.full` when the brief says no `tests.affected` is set; with neither, the test files the executor reports it wrote or changed), then step 3 again.

3. Read from the executor's report which test proves each scenario that is not `@ui`. Run `accord task-done <id> 1 --test ac-<n>=<test id>` once, with one `--test` pair for every such scenario; a `@ui` scenario takes no pair. The executor's claim alone records nothing.

4. When it refuses, do what its `next:` lines say, as step 3 of `./build.md`. What the command cannot know: a scenario that is not `@ui` and for which the executor's report names no test has none yet, which you see in step 3 while you read that report, so before the first call dispatch a fresh executor as step 2 of `./build.md` says, with the same brief and that scenario. The same holds for a `next:` line that sends you back to that report for the pairs: a scenario it does name was only left out or typed wrong and gets its pair, and one it names no test for goes to that executor. On success it writes the ledger line and the `@test:` tags: copy every Ruling in the executor's report into `accord/tickets/<id>/ledger.md` under `## Rulings`, commit the ticket with the ledger, then run `accord worktree push <id>`; go on even if it fails.

5. With the plan stage off there is no plan stage (`./plan.md`) to go back to: a block that steps 4 and 7 of `./build.md` send there goes to the owner, and after a change of course (step 6) the new yes is followed by `accord brief <id> 1` again.

6. Run `accord anchor <id>` and read the file its `Stage file:` line names.
