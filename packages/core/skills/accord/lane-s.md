---
kind: reference
---

# Lane S

A lane S change is worked from its own lane S ticket, in that ticket's worktree, never in the main checkout. It has
no intent interview, approval, approach, plan, executor or verify: you make the change yourself. Done when `accord gate done <id>` passes and the pull request is open.

Read before you start: `./lane.md` (the scope and the lift conditions), `./review-security.md`, `./similar.md` and `./ask.md`.

## Start

- New request: the accord skill ran `accord new ticket <id> --lane S --worktree --title "<title>"`. Before you follow the `enter:` or
  `stop:` line it printed as `./worktree.md` says, write the title, the two lines of step 1 and the `## Scope` lines `./lane.md` describes into
  `<path>/accord/tickets/<id>.md`, asking step 1's question first when it needs one. Then run
  `git -C "<path>" commit -m "<subject>" -- accord/tickets/<id>.md`, `<subject>` being the line `accord subject ticket_understood <id>` prints, and
  `git -C "<path>" push -u origin <branch>`. Save the scout's checked reply with `accord scout check "<file>" --ticket <id> --save --into "<path>"`, which copies, commits and pushes it, as `./scout.md` step 4 says. After `enter:`, go on at step 1 in that worktree; after `stop:`, the
  session opened there finds the two lines in the ticket.
- Pick up: run `accord worktree open <id>` and follow `./worktree.md`.
- Continue: `accord anchor` prints `Lane: S`, the stage and what comes next; resume there.

## Steps

1. **Understood.** When `## Understood` and `## Done when` in `accord/tickets/<id>.md` each hold a line, keep them.
   Otherwise write one line under `## Understood`: the change as you understood it, and one line under
   `## Done when`: the observable result that ends the work. Go on without waiting only when the request has a concrete anchor (file, symbol,
   error message, or expected behaviour) and one plausible reading; otherwise ask exactly one question, as
   `./ask.md` says, and wait. When `title:` still reads `Short title in business language`, replace it with the title `./similar.md` makes. When `## Scope` holds no path, run step 1 of `./lane.md` and write its files there as its `## Scope` says. Run `accord gate ready <id>` and fix what it prints until it exits
   0, then commit the ticket. When it says a `depends_on` ticket is not done on the default branch, never remove that entry
   from `depends_on`: tell the owner this ticket waits for that ticket's merge, then after the merge run `git fetch` and
   `accord gate ready <id>` again. Make no other change before that. Never run `accord approve`.
2. **Change.** Make the change in this worktree. For a bug, first write a test that reproduces it and see it fail,
   then fix it. A file outside `## Scope` that the change only rewords, in at most 3 lines, neither new nor deleted, needs the line
   `Wording-only: <path> — <reason>` under `## Rulings` in `accord/tickets/<id>/ledger.md` before the review. Any other file beyond `## Scope`, a listed
   sensitive area, or a sign of a new interface lifts the ticket to lane M. At build and review `accord anchor` prints the team's conventions under `## Conventions`;
   follow every line of it in every file and commit you write, and treat a line it shows as withheld as unknown, never guessed.
3. **Tests.** Run the `tests.affected` command from `accord/config.yml` over the changed files, or `tests.full` when
   `tests.affected` is not configured or finds no test file. Fix what fails, then commit the change.
4. **Review rounds.** Before each round, and before appending step 5's verdict, run `accord round <id>`: exit 0 prints the round's number and the cap, counting the `## Round <n>` sections after the last `## Return from verify` line. On a `refused:` that ends `write the verdict`, the loop ended well: append step 5's verdict. On any other `refused:`, fix what it names and run it again.
   - **Package.** Round <n> runs `accord review-package <id> --out package-<n>.md`, which prints `Head: <sha>` and `file:`, and
     dispatches one fresh `accord-reviewer`, lens `both`, with the paths of the ticket file, the `file:` path, and
     `accord/tickets/<id>/ledger.md` when it exists. Beside it, when the round's package lists a security trigger, add a security reviewer, and in every round write the round's `Security:` line (`Security: no pattern matched` when the package lists none), as `./review-security.md` says.
   - **Record.** Keep its reply as `.accord-reports/<id>/review-<n>-both.md` (git-ignored) and write the round from it with `accord record round <id> <that file>` (the security reviewer's reply after it, with `--lens security --append`). The call takes HEAD as the round's head unless you give `--head <sha>`: when a commit that only marks a finding came after the package, give the package's `Head: <sha>` line, or `accord round` refuses the head. It writes the heading `## Round <n> head <sha>` (` (added code round 1)` when `accord round` printed `Added code:`), each finding as
     `Must|Should <n>: <finding> — <path>[:<line>] | none — open`, then its marks, or
     `No findings`, the round's `Security:` line and each
     `Confirmed wording-only: <path>` line it reports, and each `Proposed: <kind> <action line>` line of the round that reports no Must or Should, which `accord record round` writes into the round before the verdict. From ruleset 0.24.0 it writes no Nice; a ticket with an earlier `ruleset:` line, or none, has each Nice it reports written as a `Nice <n>` finding `deferred`, as before. Then commit
     `review.md` alone at once; when you stop after this round with no Must open, first append step 5's verdict, so
     the round and its verdict are one commit.
   - **Fix.** When the round reports a Must, fix every Must and Should yourself, run
     step 3 again, commit, and start the next round with a new reviewer; a finding for a file outside `## Scope`
     with no `Wording-only` line, or for a sign of a new interface, is not fixed here: it starts the lift below.
     When it reports no Must open, either stop
     there, leaving its Shoulds open in the record, or fix them the same way and run another round: a fix no reviewer
     has seen never ships. There is no final reviewer and no model tier-up.
   - **Re-review.** When `accord round` prints `Re-review:`, run that re-review round, given the fixes it names, before the verdict; at the cap `accord round` stops instead, naming them, and that round needs the owner's Ruling allowing one more round (`verdict: accepted-by-owner` answers no fix). Ask its reviewer for one line each, `<r>.<n>: ADDRESSED <path>:<line>` or `<r>.<n>: NOT ADDRESSED <path>:<line>`. Record each fix with `accord record mark <id> <r>.<n> fixed <sha> --checked "<path>[:<line>], …"`, the places you checked yourself, and the answer with `accord record mark <id> <r>.<n> addressed <path>:<line>` or `not-addressed <path>:<line>`, which write `checked: <path>[:<line>], …` and `addressed: <path>:<line>` or `not addressed: <path>:<line>` on the finding: a finding closes on its `addressed:` answer, never on `fixed in <sha>` alone. A NOT ADDRESSED finding is written open again: in a round up to its re-review, `carried from <r>.<n>`; across a `## Return from verify`, in that round 1, in the same file, at least as severe, not carried. When `accord round` or `accord gate done` refuses a fix for a missing mark or answer, or an outside-diff finding left open, write what it names: an outside-diff finding (in a file that fix did not change; not a carried finding, nor one in an `(added code round 1)` round) is written `deferred` with the line it prints under `## Deferred`, and a `risk:` finding is never deferred. When it prints `Added code:`, run that round first, headed `(added code round 1)`, before the verdict.
   - **Cap.** At most five rounds, counted from the
     `## Round <n>` sections of `review.md`: when the fifth still reports a Must, commit its record, stop and report
     the open findings to the owner; never report the work finished. `accord round` prints `stop: report to owner` from round 3 on a round that still reports a Should or a Must, and at the cap: commit the round's record, stop and report the open findings to the owner with what it prints, and write the owner's answer with `accord record verdict <id> accepted-by-owner "<the owner's words>"`, as the ledger Ruling `Ruling: the owner allows <n> more review rounds after round <r> of cycle <k> — "<the owner's words>" — <cost if wrong>`, or as the lift to lane M below, which is the change of course in lane S. Resumed at `review`, the next round is one after
     the last `## Round <n>` in `review.md`; when that round reported a Must whose fix is not yet committed, make and
     commit the fix first. Resumed at `review` with `review.md` ending in a verdict and a commit made after it, first run `git log -1 --format=%H -- accord/tickets/<id>/review.md` and append `## Return from verify <sha>` with the sha it prints; the rounds after it count from 1.
   - **Grammar.** `review.md` starts with the line `Round record: 2`, above every heading. A `review.md` whose first round was committed while `accord/config.yml` pinned accord 0.3.0 or earlier keeps its `Round record: 1`, its `## Round <n>` headings and its finding lines, without heads or marks, and keeps that form after a merge of the default branch. The marks, evidence, grounds, `## Deferred` line and fix-file rules below bind a `Round record: 2` record only; a version 1 record keeps its old rules. A finding line starts with its severity word, `Must`, `Should` or `Nice`, never two of them or a question mark, and carries its marks after ` — `: `carried from <r>.<n>`, `risk: data-loss` or `risk: security`, `test: <test id>` or `command: <command>`, `rests on: rule <id>` (a business rule the review package delivered), `rests on: Rejected "<quote>"` (a line under Rejected), `rests on: Understood "<quote>"` or `rests on: Done when "<quote>"`, a quote of at least three words. From ruleset 0.30.0 a Must or Should of a ticket claimed at 0.30.0 or later also carries ` — kind: <id>`, the reviewer's kind, and `accord record round` refuses one without it. Rounds are counted within the cycle. From round 3 a Must or Should not carried from an earlier round, whose location is not a file your previous fix changed, blocks only with `test:`, `command:` or a `risk:` mark (from accord 0.6.0, from round 2, only with a `risk:` mark, as the re-review rule above says); otherwise write it `deferred` with the ledger line `accord round` prints under `## Deferred` in `accord/tickets/<id>/ledger.md`, and it leaves the stop. For a finding in a file that a merge's own changes touched, reviewed in the round headed `(added code round 1)`, the count restarts at that round, per finding file. The grounds rule applies from round 2 (accord 0.4.1 and later; round 3 and Shoulds only before it): a new Must or Should also needs `rests on:`, `test:`, `command:` or a `risk:` mark, and without one is written `deferred` as above (before accord 0.4.1 a Should is written as a Nice). Each file a commit after a round changes, up to the next round, but a merge of the default branch and a commit that changes only the ticket's records, is the location of a finding of that round, or a Ruling in the ledger names its path with a reason.
5. **Verdict.** The last line of `review.md`, written with `accord record verdict <id> converged` or `accord record verdict <id> accepted-by-owner "<the owner's words>"`, is `verdict: converged` when the last round reported no Must open (a Must deferred under the evidence rule, with its `## Deferred` line, is not open), or
   `verdict: accepted-by-owner "<the owner's words>"` when the owner accepts the open findings at the cap or at a stop from round 3; that one
   is committed alone, right after that round's record. A change after the verdict needs another round and a new verdict.
6. **Pull request.** First write every line under the ledger's `## Conventions` into `accord/product/conventions.md`
   (nothing when it has none) and commit it with the ticket's records. Set `status: closed` in `accord/tickets/<id>.md` and commit it with the ticket's records, before `accord gate done <id>` and the push, so it travels in this ticket's own pull request; it is in no hash, so the converged review stays current. When `tests.report` is set in `accord/config.yml` and
   `tests.affected` does not write it, run
   `tests.full` first so the gate finds a fresh report. Run `accord gate done <id>` and fix what it prints. Then ask the owner once about the `Proposed:` lines of the converged round, as `./verify-product.md` steps 4 to 7 say: record the answers under `## Product` of `accord/tickets/<id>/ledger.md`, a file you create with that heading when the ticket has no ledger yet, write each yes with `accord <rules|glossary|candidates> write <file> --ticket <id>`, commit what was written with the ledger and run `accord gate done <id>` again.
   When `map.tool` is `floorplan`, refresh and commit the map as `./map.md` says.
   Push the branch with
   `git push -u origin <branch>`, then run `accord pr <id>`; on exit 2 show its message and stop. Write each section a
   `remaining:` line names into the body file it printed, from what the ticket did and nothing more. When `accord pr` prints a `check:` line in place of `title:` and `body-file:`, follow `./judge.md` (pull request body check) before the pull request is opened: it prints those two lines once every sentence you wrote holds, and `accord pr <id>` is not run again, since that writes the body file anew. When `gh` is available open the
   pull request with its `create:` line (none printed: step 4 of
   `./verify-ci.md`, no `--draft`), otherwise
   ask the owner to open it with that title and body. It waits for the owner's merge. Report the finish as `./finish.md` says.

## Lift to lane M

When the work meets a lift condition in `./lane.md`, a reviewer finds a file outside `## Scope` with no `Wording-only` line or a sign of a new interface, or `accord gate done <id>` names a file outside `## Scope`, a sensitive area or a sign of a new interface, or says `## Scope` held no path, stop and say which one. On the owner's yes, in this same
ticket, branch and worktree:

1. In `accord/tickets/<id>.md`, change `lane: S` to `lane: M` and add the lane M sections, each empty, after the
   existing ones: `## Intent`, `## Acceptance criteria`, `## Vetoes`, `## Decisions`, `## Corrections` when absent,
   then the open questions and approach sections the lane M template has.
2. Remove `accord/tickets/<id>/review.md` with `git rm` when it exists.
3. Run `git merge-base HEAD <origin's default branch>` and write into `accord/tickets/<id>/ledger.md`, under
   `## Rulings`: `Ruling: lifted from lane S; the plan baseline is the fork point <sha> — the review then reads the lane S code too — cost if wrong: that code goes unreviewed`.
4. Commit, then follow the intent stage of `/accord` and start the intent interview. Code already committed stays on the branch.

## Rules

- A correction from the owner goes verbatim under `## Corrections` in the ticket, added with the first one, before
  any other action.
