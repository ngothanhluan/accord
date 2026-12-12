---
kind: reference
---

This stage checks the built work against the ticket and hands it to the
owner. It starts when the ticket's `review.md` ends with a verdict, or its review stage is off.
You orchestrate: the verifier judges, the owner decides.

## Steps

1. Run `accord anchor`.

2. **Sync and suite.** First commit everything, `verification.md` included, `review.md` included when there is one, so the tree is clean. Then run `accord worktree sync <id>`. It fetches, and when the ticket branch lacks commits of the remote's default branch it takes them as `git.merge` in `accord/config.yml` sets: a merge commit when the key is absent, a rebase under `rebase`, or the team's `git.sync` command, which runs instead. Show its `synced:`, `pushed:`, `rebased:`, `rebound:` and `verify again:` lines verbatim; on `verify again:` verify again below, the earlier verification no longer holds. After `rebased:` pairs, retype in `review.md` every round head that is the left side of a pair to its right side, show the owner a `plan.md` `baseline:` that is one, commit the retyped heads, and run `accord worktree push <id> --branch`. A line starting `push of` is shown verbatim and stops here: the owner decides whether to run the command it prints. Show a line starting `fetch from origin failed` verbatim and go on. When it exits 2 (a conflict it aborted, a failed sync, or a refusal), show the message and stop. The owner resolves a conflict, or you do when told so; then this stage starts again. Start `accord ci <id>` as `./verify-ci.md` says, then run the `tests.full` command from `accord/config.yml` at the commit checked out, so the report `tests.report` names is fresh: that commit is the one verified. Right after it run `accord tests skipped` and keep what it prints. The suite of another repository and a held slice follow `./repos.md`; `@ui`: `./verify-ui.md`; architecture: `./verify-architecture.md`.

3. **Verifier.** Run `accord anchor` again, as step 2 may move HEAD; on `Unfinished:` follow `./resume.md`, else dispatch `accord-verifier` in a fresh context with the path of `accord/tickets/<id>.md`. It writes `accord/tickets/<id>/verification.md`, which nothing else writes (`./verify-writer.md`).

4. **Report.** Read `accord ci`'s last line as `./verify-ci.md` says first; a failed check goes to `./failure.md` instead of this report. When `./failure.md` runs `accord worktree open`, follow `./worktree.md`. Build the owner's report in chat from `verification.md`, the report `tests.report` names, and `accord/tickets/<id>/ledger.md`:
   - one line per criterion: pass or fail, with its evidence (the test and its output; `@ui`: tier, `./verify-ui.md`);
   - each `Gap:` line of `## Intent`;
   - CI: each check's result, or CI not checked and why;
   - three to five "try this" steps of about two minutes;
   - the five Rulings of `## Rulings` with the highest cost if wrong, and the count of the rest;
   - the Must and Should items `accord deferred <id>` prints, then follow `./verify-deferred.md` after the owner's step-5 answer;
   - every `accepted:` and `warn:` line `accord round <id>` prints;
   - what was not checked, including every criterion the verifier recorded as `blocked`, every check CI did not check, and every test `accord tests skipped` printed, by name, with the operating system it names;
   - slow tests: the slowest cases in the report, with times.

5. **Owner.** Read `review.mode` in `accord/config.yml` (absent counts as `human`).
   - Under `review: outcome`, after the report, ask the owner one question with two choices, approve or not yet. The question names the criteria to tick, the commit verified, and the four values you will write. Only on an explicit approve, write `verified:` with those criteria, `verified_hash:` set to the current `ac_hash:`, `verified_commit:` to the commit verified, and `status: closed`, which marks the ticket finished once this pull request merges; it is in no hash, so nothing goes stale. Silence, an unclear answer, or a yes given before the report is not an approve: ask again. `## Verification notes` is not required.
   - Under `review: human` the 0.1.0 human layer stays: a person ticks `verified:` by hand, with the same two values and `status: closed`,
     and writes `## Verification notes`. You never write any of them.
   - On a sliced ticket `status: closed` is written once, at the verify whose tick finishes the whole ticket, the last slice's; a slice below the last writes none.
   - A `blocked` criterion: show the owner, who decides (`@ui`: owner check, `./verify-ui.md`). A `fail` criterion, or a failure the owner names in answer, goes to `./failure.md`, never to `./build.md` directly; it is never ticked past. An answer at step 5 that changes the ticket's type follows `./ids.md`.

6. Run `accord gate done <id>` and work from what it prints; on a sliced ticket below the last slice add `--slice <n>`, as `./slices.md` says. Leave `verification.md` and the tick uncommitted until it passes; the review file's no-author notice is expected. When it passes, offer each Correction or Ruling that holds across tickets or across its epic, as `./verify-enforcement.md` says, then follow `./verify-product.md` for the proposed product lines; it ends with `accord gate done <id>` again. Then commit only `accord/tickets/<id>.md`, `accord/tickets/<id>/verification.md`, `accord/tickets/<id>/evidence/` and, when a line, a lesson or a mark was written, the files it wrote and the ledger; under `review: outcome` the commit message quotes the owner's answer. That commit carries `status: closed` with the ticks, in the same commit and before the ticket's own branch is pushed, so it travels in the ticket's own pull request; nothing is written after the merge. When both files are already committed and no line or mark was written, commit nothing. Then finish CI as `./verify-ci.md` says.

7. Report the finish as `./finish.md` says.

## Rules

- Every agent receives the ticket verbatim, by file path, never a summary.
- The main session orchestrates and never edits product code.
- Anything touching intent, a veto, an acceptance criterion, or a public interface stops the run and asks the owner. Every other decision is a Ruling in `accord/tickets/<id>/ledger.md` under `## Rulings`: `Ruling: <what> — <why> — <cost if wrong>`, unless rule 1 makes it an owner question. Read `./ask.md` before any question to the owner.
