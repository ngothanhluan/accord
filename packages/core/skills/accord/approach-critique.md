---
kind: reference
---

# The approach critique loop

`./approach.md` step 3 runs this loop: one `accord-critic` in a fresh context argues against the option `## Approach` names, and
the main session keeps every round in `accord/tickets/<id>/approach-review.md` through `accord record round` and `accord record mark`. It is done when a round
leaves no Must or Should open, or when `accord round <id> --approach` ends the loop with `Findings still open:`.

Each round and each answer is one `accord record round` or `accord record mark` call (steps 2 and 5 below): the session writes no round, heading or mark of its
own. The owner's words on a finding go in with `accord record mark <id> <round>.<n> owner <words> --approach`, the end of a cycle with
`accord record close <id> <words> --approach`, which writes `## Closed <words>`, and the owner's acceptance of the open findings with
`accord record verdict <id> accepted-by-owner "<the owner's sentence>" --approach`. It writes by hand only a state `accord record mark` has no answer for
(`withdrawn`, `repeated as <round>.<n>`), by replacing the state segment of that finding's line in `approach-review.md` and keeping its ` — ` separators and marks. When `accord round <id> --approach` or `accord approve` prints
`Record problems:`, rewrite only how the named line is written, never a severity, state or risk. A finding stays `open` or
`unverified` until a critic lists it after `fixed:` or `withdrawn:`, or the owner drops it; the planner's word alone closes nothing.

## The ladder

Step 2 of the skill writes the ladder Ruling from the planner's report, as one line:

```text
Ruling: the approach ladder is 1. <option>: <what it does>; 2. <option>: <what it does>; 3. <option>: <what it does>; <option> is Recommended because <the planner's line> — kept so a resumed or revised round critiques the option ## Approach names and nobody picks again — a ruled-out option comes back
```

The third entry is left out when the report has two options. The last ladder Ruling of the ledger is the one that holds. No part of the ladder
Ruling names a file or a path: each option's description and the reason
after `Recommended because` are plain words, never a `path:line`, because a
Ruling that names a path stands as the reason for any fix commit to that
path; the impact list stays in `## Approach`.

Each cycle of the record ends with a `## Closed` heading carrying the
name of the option `## Approach` names, spelt as the ladder Ruling spells it:
`## Closed <option>: ruled out by <round>.<n>` here, and the two owner headings in `./approach-approval.md`.

The option under critique is always the one `## Approach` names: a resumed session or a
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

On `stop: report to owner`, report what it prints to the owner as `./ask.md` says, with the owner's choices it prints (change
course, accept the open findings, or allow more rounds), and write the owner's answer in the form it prints. Never append `## Closed`
while a stop holds. On any other `refused:`, fix what it names and run it again.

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
   with no `rests on:`, `test:`, `command:` or `risk:` line is marked `deferred` too, with
   `accord record mark <id> <round>.<n> deferred --failing-case <case> --approach`,
   which writes its line under `## Deferred` in the ledger, and goes never to the
   planner. A finding with a `risk:` mark is never deferred: it blocks in every round.
3. **Ruled out.** When a Must would break a Veto, Decision, or Correction,
   the option is out: run `accord record close <id> "<option>: ruled out by <round>.<n>" --approach`, naming that Must, show the owner the other options of
   the ladder Ruling and ask which to take, or for a Correction, as `./ask.md` says, write the option the owner picks into
   `## Approach` as step 2 of the skill says (when this session no longer holds the planner's
   report, as the ladder section above says), commit both files, with the ledger if it changed, and start
   again at round 1.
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
