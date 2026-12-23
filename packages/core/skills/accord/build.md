---
kind: reference
---

This stage builds the plan in waves of tasks; executors write the code. It is done when every task has a ledger line (step 8).

## Steps

1. Run `accord anchor`. On `stages off for lane <L>:` naming plan, the ticket has no `plan.md` and builds as one task: follow `./build-no-plan.md` instead of steps 2 and 3. On `Stage: plan`, or when `git status --porcelain` on `plan.md` prints anything, the plan stage has not finished: follow `./plan.md` and resume there. Otherwise it names the next task.

2. **Dispatch.** Build the tasks in `plan.md` without a line in `accord/tickets/<id>/ledger.md` in waves, as `./build-waves.md` says; each task it builds here (`Parallel: 1`), in order, one at a time: run `accord brief <id> <n> --out brief-<n>.md`, which writes the git-ignored brief in `.accord-reports/<id>/`, and dispatch a fresh executor with the path its `file:` line prints, only, never chat history. Each executor you dispatch, in any build file or for a fix, is the agent the brief's `agent:` line names, else `accord-executor`; the hook refuses any other.

3. **Record.** When it reports, run `accord task-done <id> <n>`: it reads the test report of the executor's run after its last commit, so run no tests first. The executor's claim alone records nothing.
   - It refuses because a `verify:` case failed or is missing: dispatch a fresh executor with the same brief plus the reasons it printed. If it refuses that way again after that dispatch, load `accord-debug` instead of dispatching again.
   - It refuses because no test report is loaded or the `tests.report` file was written before the last commit: run the test command its brief printed, else the test files the executor reported, and `accord task-done <id> <n>` again. `tests.affected` does not write that file: when it refuses again, tell the owner; do not loop.
   - It refuses because the executor report (its brief's `Report file`) is missing, was written before HEAD's commit, or lacks its lines: run `accord brief <id> <n> --out brief-<n>.md` again, then dispatch a fresh executor with it plus the reasons.
   - It refuses because a commit carries a forbidden line or breaks `commits.message`: reword that commit yourself if you made it, doing the fix the reason names; if an executor made it, dispatch a fresh executor with the same brief plus the reasons it printed. It exits 2 and says to run `git fetch origin`: run that. Either way, run `accord task-done <id> <n>` again.
   - It writes the `@test:` tag of each scenario a `verify:` id marks `(@ac-n)`, and refuses a scenario that already carries a different tag: ask the owner; never an executor or `accord-debug`.
   - It writes the ledger line: copy every Ruling in the executor's report into `accord/tickets/<id>/ledger.md` under `## Rulings`, then commit the ticket together with `accord/tickets/<id>/ledger.md`, then run `accord worktree push <id>`; go on even if it fails.

4. **Blocked.**
   - `BLOCKED` on a test that seems wrong: a criterion test is the owner's, so ask the owner; any other test is a plan gap and goes back to `./plan.md`. Never edit the test yourself.
   - `BLOCKED` on an architecture change: go to step 6. `BLOCKED` after three failed attempts: ask the owner, with what was tried; never dispatch a fresh executor again. A new package or refused write: ask the owner.
   - `BLOCKED: conflict`: ask the owner, as for a veto; for a rule id see `./verify-product.md`.
   - A story of an epic needs code another story of its epic builds and its `depends_on` does not name that story: follow `./epic-dependency.md`.
   - `BLOCKED` on a decision rule 1 sends to the owner: ask the owner, never answer it yourself.
   - `BLOCKED: context`: dispatch a fresh executor with the same brief plus the diff and the ledger so far.
   - `NEEDS_CONTEXT`: answer, and dispatch again.

5. **Files.** A file outside the task's `files:` line must be declared in the report with a reason. When you accept it, record a Ruling.

6. **Change of course.** When the approved approach cannot work, stop. Write a change note under the ticket's `## Approach`: what failed, which finished tasks still hold, and the proposed new approach. Ask the owner for a new yes; on yes run `accord approve <id>`, commit the ticket and run `accord worktree push <id>`; go on even if it fails. When `accord approve` exits 1, follow `./scout.md`. Then `./plan.md`'s re-plan covers only the tasks the change touches; never re-plan quietly.

7. **Plan changed.** When `accord task-done` says `plan.md` changed, never run `accord gate plan` to clear it. Show the owner the diff of `plan.md`. If the owner made the change, `./plan.md` reviews it (critic, then `accord gate plan`); otherwise restore `plan.md` with the owner's yes and dispatch again. Only `./plan.md` changes the plan. Never run `accord tests baseline` here except as `./build-no-plan.md` says; otherwise only the plan stage asks the owner.

8. When every task has a ledger line, run `accord anchor <id>` and read the file its `Stage file:` line names. For a plan with `## Slice` sections, follow `./slices.md` in its place once every task of the slice this checkout is on has a ledger line. A task of another repository is built as `./repos.md` says.

## Rules

- Every agent receives the ticket verbatim, by file path, never a summary: the executor gets it inside its brief.
- The main session orchestrates and never edits product code.
- Anything touching intent, a veto, an acceptance criterion, or a public interface stops the run and asks the owner. Every other decision is a Ruling in `accord/tickets/<id>/ledger.md` under `## Rulings`: `Ruling: <what> — <why> — <cost if wrong>`. Read `./ask.md` before any question to the owner.
- A decision whose cost if wrong loses, skips or duplicates user data or leaves a resource in a failed state asks the owner: never a Ruling.
