---
kind: reference
---

# The review record

`accord/tickets/<id>/review.md` holds one section per review round, in
order, and ends with the verdict. Each round, answer and verdict is written with `accord record round`, `accord record mark` or `accord record verdict`, then committed; the grammar below is what those verbs write and what `accord round` reads.

Its first line is `Round record: 2`, above every heading, and its only headings are `## Round <n> head <sha>` and `## Return from verify <sha>`. A record whose first round was committed while `accord/config.yml` pinned accord 0.3.0 or earlier keeps its `Round record: 1` and its `## Round <n>` headings, without heads or marks, and its old packages: after committing a round, note the HEAD sha, and re-review a round with a Must with `accord review-package <id> --base <the noted sha>`; when `accord anchor` prints `Review base: <sha>`, build the package with `accord review-package <id> --base <sha>`. The marks, evidence, grounds, `## Deferred` line and fix-file rules below bind a `Round record: 2` record only; a version 1 record keeps its old rules.

```
## Round <n> head <sha>

Must|Should|Nice <n> [patch|plan-gap|intent-gap]: <finding> — <path>[:<line>] | none — fixed in <sha> | deferred | open[ — <mark>]…
```

- One `## Round <n> head <sha>` section per round, the final review included, each
  listing that round's findings after merging and de-duplication, numbered
  within the round.
- `<sha>` is the `Head: <sha>` line `accord review-package` printed for that round, the last commit it
  reviewed; accord checks in git that it lies between the previous round's head and the round's record. The
  heading ends ` (added code round 1)` when `accord round` printed `Added code:` before the round, and
  ` (final review)` on the final review, which is the last round or the one before it, until an owner allowance
  gives more rounds.
- Each finding carries its severity, its class, what it is, where it is (one repository path, with `:<line>` when known, or
  `none`), and what became of it: `fixed in <sha>` with the fix commit, `deferred`
  for a Nice finding, or for a Must or Should only as the evidence rule below allows, written to the ledger under
  `## Deferred`, or `open`.
- A finding line starts with its severity word, `Must`, `Should` or `Nice`, never two of them or a question mark: accord refuses a round record whose severity it cannot read.
- After its state a finding line carries its marks, each after ` — `: `carried from <r>.<n>` when round `<r>` of
  this cycle reported it as finding `<n>`; `risk: data-loss` or `risk: security`; `test: <test id>` or
  `command: <command>` when a failing test or a command reproduces it; `rests on: ac-<n>`, `rests on: D-<nn>`,
  `rests on: Veto "<quote>"`, `rests on: Correction "<quote>"` (from accord 0.4.1) or `rests on: Intent "<quote>"`, a quote
  of at least three words from that section.
- From accord 0.6.0 a finding `fixed in <sha>` also carries `checked: <path>[:<line>], …`, the places the executor's
  `places checked: <n>: …` line for that finding lists, copied (at least one real place: `none`, `n/a`, `-`, `TBD` or a
  `<…>` slot is refused). A fix's re-review is the next round of its cycle not headed `(added code round 1)`, or, for
  the last round of a cycle that `## Return from verify` closed, round 1 of the next cycle. Give that round's reviewer the
  fixed findings it re-checks; it answers each, `<r>.<n>: ADDRESSED <path>:<line>` or `<r>.<n>: NOT ADDRESSED <path>:<line> — <what still fails>`;
  write that answer on the finding it answers, in round `<r>`, as `addressed: <path>:<line>` or `not addressed: <path>:<line>`
  (an added-code round's reviewer may answer too, but is not asked to). `fixed in <sha>` records the fix only: a finding
  closes on its `addressed:` answer, never on `fixed in` alone. A NOT ADDRESSED finding is written again as an open
  finding, then fixed and re-reviewed like any other: within a cycle marked `carried from <r>.<n>`, in a round up to its
  re-review; across a cycle in round 1 of the next cycle, with no `carried from`, located in the same file (the finding's
  or the answer's) and at least as severe. A ticket claimed before 0.6.0 and a version 1 record keep their rules.
- Rounds are counted within the cycle. From round 2 (accord 0.4.1 and later; round 3 before it) a Must or Should not
  carried from an earlier round, whose location is not a file the previous round's fix changed, blocks only with
  `test:`, `command:` or a `risk:` mark (from accord 0.6.0 only with a `risk:` mark, as the outside-diff rule below says). Otherwise write it `deferred` and add the line
  `- review <r>.<n> cycle <k>: <finding> — failing case: <case>` under `## Deferred` in the ledger (` cycle <k>` from
  cycle 2 on; before accord 0.4.1 the line ends at `<finding>`); it then leaves the stop from round 3.
- The final review's own findings are asked no `test:`, `command:` or ticket line, though `accord round` still
  counts it as a round.
- For a finding in a file that code reviewed in an `(added code round 1)` round changed, the count restarts at
  that round, per finding file; every other finding keeps the ticket's count.
- The grounds rule uses the same count: from round 2 (accord 0.4.1 and later; round 3 and Shoulds only before it) a
  new Must or Should also needs `rests on:`, `test:`, `command:` or a `risk:` mark; without one, write it `deferred`
  with the ledger line above ending ` — failing case: <case>` (before accord 0.4.1 a Should is written as a Nice). A
  `risk:` finding is never deferred: it blocks in every round.
- From accord 0.6.0 a Must or Should the re-review reports outside the fix diff (in a file the fix it re-reviews did not
  change, an `(added code round 1)` round in between not replacing that fix, or located `none`; not carried, not in an
  `(added code round 1)` or `(final review)` round, no `risk:` mark) is
  written `deferred` with the line `- review <r>.<n>[ cycle <k>]: <finding> — failing case: <case>` under `## Deferred`, and
  starts no round. A `risk: data-loss` or `risk: security` finding is never deferred, in any round: it stays an open numbered finding.
- From accord 0.6.0 `accord round` and `accord gate done` refuse a fixed finding with no `checked:` mark, a fix with no
  answer once its re-review round exists, a NOT ADDRESSED finding not written again as above, and an outside-diff finding
  left open. A fix whose re-review round has not run yet is listed on `accord round`'s `Re-review:` line, and
  `accord gate done` refuses it: run that round before the verdict.
- From accord 0.13.0, for a ticket claimed at or after it and outside lane S, `accord round` also refuses a fixed finding
  whose `checked:` places no executor fix report lists (the report file `accord brief <id> --fix` names, on the machine that
  ran the fix); a fix made on another machine is run again. `accord gate done` and CI never read the report.
- A round's fix is every commit after its head, up to the next round's head or, after the last round, to the
  last commit, but merges of the default branch, a debug episode's commits and commits that change only the
  ticket's records. Each file a fix changes is the location of a finding of that round, or a Ruling under
  `## Rulings` in the ledger names its path with a reason; a copy `accord skills sync` writes and a path under
  `generated:` in `accord/config.yml` need neither.
- Each round is written as it ends, the final review included, with `accord record round <id> <reply file>` (`--final`, `--lens <name>`, `--append`, `--head <sha>`; the reply file is the reviewer's reply kept under `.accord-reports/<id>/review-<round>-<lens>.md`, git-ignored), every finding `open`, and committed before any fix executor is dispatched; each state then becomes `fixed in <sha>` or `deferred` through `accord record mark`.
- Each class, verdict, fix and answer is written with `accord record mark <id> <r>.<n> <answer>`, never by hand. After a round is written run `accord round <id>`: for each `refused: <r>.<n> needs a verdict` it prints, dispatch a fresh `accord-judge` before any fix executor, giving it the reply file, `<r>.<n>` and the word that no test is run, and record its verdict with `judge holds`, `judge unclear` or `judge drop <path>:<line> <evidence>` (the `path:line` its `does not hold` named), which writes the state `dropped by judge`. A dropped finding gets no executor, and a dropped `risk:` finding goes to the owner, whose words go in with `owner <words>`. A ticket with an earlier `ruleset:` line, or with `review.judge: off`, prints no such refusal and sends its findings to their fix as before. The other answers are `class patch|plan-gap|intent-gap`; `fixed`, which takes the commit and `checked:` from the fix report `accord brief <id> --fix` wrote (or `fixed <sha> --checked <places>`); `addressed <path>:<line>` and `not-addressed <path>:<line>`, which answer a re-review; `deferred --failing-case <case>`; `accepted-risk <why>`, the state `accepted risk`, for a reachable but rare case, never for a `risk:` finding; and `ambiguous ac-<n> <reading>`, the state `ambiguous`, for a finding the reviewer reported as `ambiguous ac-<n>, built: <reading>`, which opens no fix round and which verify lists as a `warn:` line. For a ticket claimed before 0.24.0 `accord record mark` refuses the judge, `accepted-risk` and `ambiguous` answers and names the answers it has: give one of those.
- A round with no findings says `No findings`.
- Every `Confirmed wording-only: <path>`, `Not an interface: <path> — <reason>` and `slop:<kind> <path>:<line> — <reason>` line a reviewer reports is copied verbatim, one per line, into that round's section. Only the last `## Round` is read for them, so the last round, the final review, carries every one that still holds. From accord 0.9.0 `accord gate done` refuses a slop hit of `accord review-package` that is neither fixed nor named by one of these lines.
- Each round section but a final review that follows a round of its stretch carries one line outside any finding, `Security: no pattern matched` or `Security: lens security ran`, as `./review-security.md` says. From accord 0.7.0 `accord round` and `accord gate done` refuse a round section with no `Security:` line, and a round whose package had triggers needs the second.
- A round whose package printed team lenses (round 1 and each `(final review)`) carries one `Lens: <name> ran` line per lens beside its `Security:` line, as `./review-lenses.md` says. A finding a team lens made ends ` — lens: <name>`: `accord round` honours the mark only for a lens that round's package printed, never for a `risk:` finding, and a finding without it blocks like any. From accord 0.23.0 `accord round` and `accord gate done` refuse a round with no `Lens: <name> ran` for a lens its package printed, and a mark naming a built-in lens, a lens with no file or a lens the round did not print. A ticket claimed before 0.23.0 keeps its earlier rules.

`accord round <id>` reads this record. A round at or after `escalation.fix_round_tier_up` in `accord/config.yml` (default 4) dispatches a fresh executor one model tier above the executor's configured model, passed as `model` on the dispatch itself: `haiku`, then `sonnet`, then `opus`; `opus` stays `opus`. `accord round` prints that model as `Fix executor model: <model>`; pass it on every fix executor dispatch of the round. On `refused:`, fix what it names and run `accord round <id>` again.

On `stop: report to owner`, printed from round 3 for a round that still reports a Should or a Must, and at the cap, show the owner what it prints: the open findings and the Approach. Say whether the open findings trace to the ticket or the plan, and ask whether to change course, accept the open findings, or allow more rounds; never report the work finished. Write the owner's answer in one of three forms:

- accepting the open findings: `accord record verdict <id> accepted-by-owner "<the owner's sentence>"`, which writes the last line `verdict: accepted-by-owner "<the owner's sentence>"`;
- allowing more rounds: under `## Rulings` in the ledger, `Ruling: the owner allows <n> more review rounds after round <r> of cycle <k> — "<the owner's sentence>" — <cost if wrong>`, with r and k as the stop printed them;
- changing course: that same Ruling, with n the number of review rounds the owner names for the reworked code, written before a re-plan through `./plan.md`; after the rework the review goes on in the same cycle.

After a stop, `verdict: converged` needs a round after it, allowed by the owner, that reports no findings.

Before writing the verdict, run `accord round <id>`. Exit 0, or a stop whose only `Reason:` is that the cap is reached and no owner Ruling allows more, lets the verdict be written; any other stop goes to the owner as above first. When exit 0 also prints `Added code:` (after a `(final review)` round, only code added after that round counts), run that round first, headed `(added code round 1)`, before the verdict. When it prints `Re-review:`, run that re-review round, given the fixes it names, before the verdict; at the cap `accord round` stops instead, naming them, and that round needs the owner's Ruling allowing one more round (`verdict: accepted-by-owner` answers no fix).

The single last line of the file is the verdict, written with `accord record verdict <id> converged|accepted-by-owner "<the owner's sentence>"`:

- `verdict: converged` when, after the final review, no Must or Should is open, every fixed finding is answered `addressed:`, and the test command passes
  (a ticket claimed before 0.6.0: every Should is fixed, no answer needed): `tests.affected` over
  the files the fix touched, or `tests.full` when `tests.affected` is not
  configured or finds no test file; a Must or Should deferred under the
  evidence rule, with its `## Deferred` line, does not block it;
- `verdict: accepted-by-owner "<the owner's sentence>"` when the run
  stopped with findings still open, at the cap or after the final
  re-review, and the owner accepted them, quoting what the owner said.

Nothing follows the verdict line until a return from verify.

Back from verify, or back at review for any change made after the verdict, `accord anchor` prints `Review base: <sha>` while `review.md` ends with its verdict. Then, before the next round, run `git log -1 --format=%H -- accord/tickets/<id>/review.md` and append `## Return from verify <sha>` with the sha it prints; accord confirms from git that `review.md` ended with its verdict at that commit. The rounds after it are a new cycle counted from 1; a model tier once raised stays raised.
