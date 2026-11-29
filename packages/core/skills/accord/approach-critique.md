---
kind: reference
---

# The approach critique loop

The main session keeps every critic finding in
`accord/tickets/<id>/approach-review.md`, in the format of
`plan-review.md`: the line `Round record: 1` above every heading, one
`## Round <n> (whole)` or `## Round <n> (diff)` section per round, and
each finding on one line as `<n>. <Must|Should|Nice> — <finding> — <state>`.
The state is `open`, `fixed`, `deferred` for a Nice, `unverified: <reason>`,
`withdrawn`, `repeated as <round>.<n>`, and `owner: "<the owner's words>"`
for one the owner dropped. After the state the session copies the critic's
marks, each as ` — <mark>`: `rests on: <the ticket line>`, `risk: data-loss`
or `risk: security`, `test: <id>`, `command: <command>`. The separator is
always ` — `, an em dash with a space on each side, never a hyphen: a hyphen
in a state, a reason, a test or a command is part of its text. A state that
closes a finding (`fixed`, `withdrawn`, `repeated as <round>.<n>`,
`owner: "<words>"`) is the whole segment: `fixed by a patch` leaves it open.
A risk goes in the mark slot only: written exactly ` — risk: security` or
` — risk: data-loss` after the finding's text, in any letter case.
The critic's `rests on: risk: security` is written that way, and the critic's
own block, with `rests on: risk: security` on its own line under the finding,
is read too. The critic's other `rests on:` lines (`ac-<n>`, `D-<nn>`, a quote,
`test:`, `command:`) are read as grounds the same way. A risk named in the
finding's words, a note, a reason or the owner's words is prose: accord reads
no risk there and it blocks nothing, so write it in the mark slot. A mark slot
whose value does not parse (`risks: security`, `risk: data_loss`,
`risk: security` in backticks or quotes) is a record problem:
`accord round <id> --approach` and `accord approve` refuse until it is
rewritten in the exact form. A value that is no kind (`risk: none`, `risk: low`)
is prose and refuses nothing; a `rests on: risk: security` line directly under
the finding, not indented, is refused: indent it as the critic prints it.
A finding stays `open` or `unverified` until a
critic lists it after `fixed:` or `withdrawn:`, or the owner drops it; the
planner's word alone closes nothing. A round with no findings says
`No findings`. Only the sections after the last `## Closed` line count.
At most one last line, `verdict: accepted-by-owner "<the owner's sentence>"`,
ends the file.

## The ladder

Step 2 of the skill writes the ladder Ruling from the planner's report, as one line:

```text
Ruling: the approach ladder is 1. <option>: <what it does>; 2. <option>: <what it does>; 3. <option>: <what it does>; <option> is Recommended because <the planner's line> — kept so a resumed or revised round critiques the option ## Approach names and nobody picks again — a ruled-out option comes back
```

The third entry is left out when the report has two options. The last
ladder Ruling of the ledger is the one that holds. No part of the ladder
Ruling names a file or a path: each option's description and the reason
after `Recommended because` are plain words, never a `path:line`, because a
Ruling that names a path stands as the reason for any fix commit to that
path; the impact list stays in `## Approach`.

Each cycle of the record ends with one of three headings, each carrying the
name of the option `## Approach` names, spelt as the ladder Ruling spells it:

- `## Closed <option>: ruled out by <round>.<n>`
- `## Closed <option>: the owner picked <other option>`
- `## Closed <option>: the owner's no`

An option is ruled out when a `## Closed <option>: ruled out by <round>.<n>`
heading after the last `: the owner's no` heading names it. The option under
critique is always the one `## Approach` names: a resumed session or a
revision keeps it, and only step 3 below or the owner moves to another. When
another option of the ladder Ruling takes the place of the one `## Approach`
names and this session no longer holds the planner's report, dispatch
`accord-planner` in its `direction` mode with the ticket path, the `planner-input.md` path, that option's
name and its entry of the ladder Ruling, and write the draft it returns into
`## Approach` as step 2 of the skill says.

## The count

Before each round and before appending `## Closed`, run
`accord round <id> --approach`. Exit 0 gives the round's number and the cap
(`Round: <n> of <cap>`). It counts only the rounds after the last `## Closed`
line. Start each round on exit 0, follow the cap it prints and state no count of
rounds of your own; never read the ticket's pin yourself.

Round 1 reads the whole `## Approach` against the ticket, the Decisions discuss
wrote included. A scoped re-check runs only when `accord round <id> --approach`
also prints `Re-check: <round>.<n>, ...`: its critic checks only the fixes it
lists (step 1). When `accord round <id> --approach` answers `refused:` with
`Findings still open:`, the loop is over: write those findings into
`## Approach` as risks (step 4 of the skill) and go to the owner's yes. No
Ruling allows a round past that `refused:`. The owner's choices are the yes with the risks
shown, or a no with a Correction. When the refusal also prints
`Blocking findings:` (an open `risk: data-loss` or `risk: security` finding),
the owner cannot say yes to this approach: ask for the no and its Correction.

A ticket claimed under an older accord keeps the cap of five: `accord round <id>
--approach` prints `of 5` for it, and the claim commit's pin, which the command
reads, decides that. For such a ticket it prints `stop: report to owner` from
round 3 on a round that still reports a Should or a Must, and on a fifth round
that reports any finding. On a stop, report what it prints to the owner as
`./ask.md` says, and ask whether to change course to another option, accept the
open findings, or allow more rounds. The answer is written as the last line
`verdict: accepted-by-owner "<the owner's sentence>"` of
`approach-review.md`, or as the owner allowance below, with r and k as the
stop printed them:

```text
Ruling: the owner allows <n> more approach critique rounds after round <r> of cycle <k> — "<the owner's sentence>" — <cost if wrong>
```

Another option at a stop takes that same allowance, with n the rounds the
owner gives it, and is then written into `## Approach` as step 2 of the
skill says, because `## Closed` is refused while a stop holds. Never append
`## Closed` while a stop holds. On a `refused:` that says the loop has ended,
go to step 4 of the skill; on any other `refused:`, fix what it names and
run it again.

## The rounds

1. **Read.** Before each round run `accord related <id> --for critic --out critic-input.md`; every critic of the round,
   a `diff` one included, gets the path its `file:` line printed. Round 1 is `whole`: dispatch one `accord-critic` in a
   fresh context, mode `approach`, with the path of the ticket file, whose `## Approach` holds
   only the draft of step 2, and the `critic-input.md` path, so it can check
   the approach against the related tickets' Vetoes and Decisions and the epic's. When the ticket touches auth, money, migration,
   or data deletion, ask it for three concrete failure scenarios as well.
   From round 2, even after a Must, the round is `diff`: write
   `git diff <the previous round's commit> -- accord/tickets/<id>.md`, which
   holds the amended `## Approach`, into a file outside the working tree, and
   dispatch one `accord-critic` in a fresh context, mode `approach`, with the
   paths of the ticket, that file, `approach-review.md` and the `critic-input.md` path, never the
   planner's report. When `accord round <id> --approach` printed
   `Re-check: <round>.<n>, ...`, tell that critic to re-check only the fixes of
   those findings and to raise a new finding only on them. The planner's
   `accord/tickets/<id>/direction.md` holds its reasons: it is committed with
   the ticket and never given to the critic.
2. **Record.** Save the critic's reply as it came to a file outside the working
   tree and run `accord record round <id> <that file> --approach`: it appends
   the round's section with each new finding `open`, and on a reply the record
   grammar rejects it prints the line and writes nothing, so fix the reply and
   run it again. Mark `fixed` each finding the critic lists after `fixed:`
   with `accord record mark <id> <round>.<n> fixed --approach`. A finding it
   lists after `withdrawn:` is written `withdrawn` in the record, and a new
   finding that starts `repeats <round>.<n>:` marks that earlier finding
   `repeated as <this round>.<n>`; the verb has no answer for either. A Nice
   (only a ticket with an earlier `ruleset:` line, or none, gets one:
   `accord record round` leaves it out from ruleset 0.24.0), a `defer to plan`
   one included, is marked `deferred`, goes to the ledger under `## Deferred`,
   and never to the planner. From round 2 (accord 0.4.1 and later) a new Must or Should
   with none of the marks above is marked `deferred` too, with
   `accord record mark <id> <round>.<n> deferred --failing-case <case> --approach`,
   which writes its line under `## Deferred` in the ledger, and goes never to the
   planner. A finding with a `risk:` mark is never deferred: it blocks in every round.
3. **Ruled out.** When a Must would break a Veto, Decision, or Correction,
   the option is out: append `## Closed <option>: ruled out by <round>.<n>`,
   naming that Must, to `approach-review.md`, take the first option of the
   ladder Ruling that is not yet ruled out, write it into `## Approach` as
   step 2 of the skill says (when this session no longer holds the planner's
   report, as the ladder section above says), commit both files, with the ledger if it changed, and start
   again at round 1. When no option is left, ask the owner.
4. **Converged.** The loop ends only on a round that reports no Must and no
   Should and leaves no Must or Should open or unverified, or on the owner's
   acceptance after a stop: go to step 4 of the skill.
5. **Fix.** Otherwise commit `accord/tickets/<id>.md` and
   `approach-review.md`, with the ledger if it changed, with the subject
   that `accord subject approach_round <id> round <n>, <m> Must, <s> Should` prints, `<m>` and `<s>` counting
   the Musts and the Shoulds after the last `## Closed` line that are `open`
   or `unverified`; the next `diff` round reads from that commit. Dispatch
   `accord-planner` in its `direction` mode with the ticket path, the `planner-input.md` path, the name of
   the option `## Approach` names, the path of `approach-review.md`, and every
   Must and Should that is `open` or `unverified`, never a Nice, each
   labelled `<round>.<n>`. Write the revised option, which keeps its name,
   and the impact list it returns into `## Approach`, still without its
   reasons, and write each answer it replies with
   `accord record mark <id> <round>.<n> <answer> --approach`: `unverified <reason>`,
   `does-not-hold <path>:<line>` when that line shows the case cannot happen, or
   `accepted-risk <why>` for a case that can happen but is rare. The planner never
   gives either of the last two for a finding marked `risk: data-loss` or
   `risk: security`, and `accord record mark` refuses them for one. When
   `accord record mark` refuses an answer with `refused: <answer> is read from accord
   <version>; <id> was claimed before it`, give the answer that refusal names: fix the
   finding, or mark it `unverified <reason>`. Then go back to step 1.
