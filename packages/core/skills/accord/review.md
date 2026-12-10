---
kind: reference
---

This stage reviews the built work against the ticket until it converges.
You run it in the main session and orchestrate: reviewers find, executors
fix.

## Steps

1. Run `accord anchor`. When it prints `stages off for lane <L>:` naming review, do not run this stage: tell the owner so in one line and read the file its `Stage file:` line names.

2. **Package.** Run `accord review-package <id> --out package-<n>.md`; it prints `Head: <sha>` (the round's head), `file: <path>`, the reviewers' package and a `reviewer:` line (`final reviewer:` in step 7): dispatch each reviewer with the model and effort its line names. After a round with a head in `review.md`, it holds the commits, stat and diff after that head; before round 1, from the plan's `baseline:` (plan stage off: the default branch). It lists every changed file no task's `files:` line names under `## Undeclared files`, and each new-interface sign the branch adds under `## Interface signs`. Another repository: `./repos.md`.

3. **Reviewers.** Choose by the unit's diff size and risk:
   - up to about 500 changed lines: one `accord-reviewer`, lens `both`;
   - about 500 to 1500: an `intent` and a `quality` reviewer, in parallel;
   - over about 1500: split by area times lens, plus one `integration` reviewer reading only the interfaces and links between areas;
   - a `## Security triggers` or `## Team lenses` entry: add that reviewer (`./review-security.md`, `./review-lenses.md`).

   Name the lens in each dispatch. Every reviewer gets the paths of the ticket file, the review package, and `accord/tickets/<id>/ledger.md`.

4. **Classify.** De-duplicate the findings, then mark each one `patch`, `plan-gap`, or `intent-gap`.
   - Keep each reply under `.accord-reports/<id>/` (git-ignored), write the round with `accord record round`, run `accord round <id>`: a fresh `accord-judge` checks each finding it says needs a verdict before any fix executor. Every answer goes in with `accord record mark`, as `./review-record.md` says.
   - Fix every Must and Should marked `patch` through `./build.md`'s executor path. Write the findings to fix, each numbered `<r>.<n>`, in the reviewers' words, to a findings file outside the working tree, then run `accord brief <id> --fix <findings file> --out fix-brief-<r>.md`, which prints `file: <path>`; its brief and report contract ask for one `places checked: <n>: <path>[:<line>], …` line per finding. Dispatch a fresh `accord-executor` with its path and step 6's `model`, and route its stops as `./build.md` does.
   - When it reports, run the `tests.affected` command over the files the fix touched, or `tests.full` when `tests.affected` is not configured or finds no test file. If it fails, add the failing command and its output to the findings file (output too long for the line checks is saved whole to its own file outside the working tree, which the findings name), run `accord brief <id> --fix <findings file>` again, and dispatch a fresh executor with it, in the same round.
   - Copy every Ruling in its report, and each file outside the plan you accept, or that the fix changed with no finding of the round in it, as a Ruling naming the file and its reason, into `accord/tickets/<id>/ledger.md` under `## Rulings`; commit the ledger.
   - After every fix round, a Should-only one included, re-review only the fix diff: `accord review-package <id> --out package-<n>.md`, one reviewer, lens `both`, given the findings it re-checks and asked for one line each, `<r>.<n>: ADDRESSED <path>:<line>` or `<r>.<n>: NOT ADDRESSED <path>:<line>`; record its answers with `accord record mark`.
   - A plan gap goes back to `./plan.md` as a re-plan, where the critic runs again; with the plan stage off, stop and ask the owner.
   - An intent gap stops the run and asks the owner.
   - From ruleset 0.24.0 no Nice goes to the ledger; an earlier `ruleset:` line, or none, keeps it under `## Deferred`, not fixed.

5. **Converged** means no Must or Should is open, every fixed finding is answered `addressed:` (a NOT ADDRESSED one is reopened), and that command passes; a deferred finding does not block it.

6. **Cap.** Run `accord round <id>` before each round and the verdict, and follow what it prints: the round, the model lines, the final review's own round, `Re-review:` first. On `stop: report to owner` or `refused:`, act as `./review-record.md` says and read out its `Intent:` line with the open findings; never report the work finished. Past the cap a round needs the owner's Ruling. State no round count.

7. **Final review.** After convergence, one fresh `accord-final-reviewer` reads the whole ticket once, from `accord review-package <id> --base <the plan's baseline:> --out final-package.md` (plan stage off: `--base <the default branch>`), its round headed `(final review)` (over about 1500 changed lines, dispatch it with lens `integration`) beside the lenses its package prints (`./review-lenses.md`). If it finds a Must or a Should: one fix and one scoped re-review, as in step 4, in the rounds `accord round` prints. Its brief: `accord brief <id> --fix`. If a Must or a Should is still open after that (a NOT ADDRESSED one is), stop and ask the owner.

8. **Record.** Write each round and the verdict with `accord record round` and `verdict`; commit it.

9. Read the file `accord anchor` names as `Stage file:`.

## Rules

- Every agent receives the ticket verbatim, by file path, never a summary: an executor gets it inside its brief.
- The main session orchestrates and never edits product code.
- Anything touching intent, a veto, an acceptance criterion, or a public interface stops the run and asks the owner. Every other decision is a Ruling in `accord/tickets/<id>/ledger.md` under `## Rulings`: `Ruling: <what> — <why> — <cost if wrong>`. Read `./ask.md` before any question to the owner.
- A decision whose cost if wrong loses, skips or duplicates user data or leaves a resource in a failed state asks the owner: never a Ruling.
