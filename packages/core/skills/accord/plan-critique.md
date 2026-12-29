---
kind: reference
---

# The critique loop

`./plan.md` step 5 runs this loop: an `accord-critic` in a fresh context checks `plan.md` against the ticket, and the main session keeps every round in
`accord/tickets/<id>/plan-review.md` through `accord record round` and `accord record mark`. It is done when a round leaves no Must or Should open, when `accord round <id> --plan` says the loop has ended, or when the owner accepts what is open after a stop.

Each round and each answer is one `accord record round` or `accord record mark` call (steps 2 and 5 below): the session writes no round, heading, mark or separator of its own.
The owner's words that close a finding go in with `accord record mark <id> <round>.<n> owner <words> --plan`, and the owner's acceptance of the open findings with
`accord record verdict <id> accepted-by-owner "<the owner's sentence>" --plan`. Every state goes in with `accord record mark`. Only on a usage error
from an older accord write `withdrawn`, `repeated as <round>.<n>` or `open, owner: "<words>"` by hand, over the state.
When `accord round <id> --plan` refuses a line of `plan-review.md`, rewrite only how that line is written, never a severity, state or risk.
A finding stays `open` or `unverified` until a critic lists it after `fixed:` or `withdrawn:`, or the owner drops it; the planner's word alone closes
nothing. A round with no findings is `No findings`. Only the sections after the last `## Closed` line count; step 8 of the skill closes the record with `accord record close`.

## The count

Before each round, and before step 8 of the skill closes the record, run `accord round <id> --plan`. Start each round on exit 0, follow the cap it prints and state no count of rounds of your own;
it counts only the rounds after the last `## Closed` line. A scoped re-check runs only when it also prints `Re-check: <round>.<n>, ...`, and its critic then checks only the fixes it lists.
It prints `stop: report to owner` when no round may follow. On `stop: report to owner`, report what it prints to the owner as `./ask.md` says, with the choices it prints
(change course, accept the open findings, or allow more rounds), and write the owner's answer in the form it prints. A round the owner allows after the stop that reports no findings clears it. Never close the record while a stop holds.
On a `refused:` that says the loop has ended, the loop is over: go to step 7 of the skill, or at step 8 close the record. On any other `refused:`, fix what it names and run it again.

## The rounds

1. **Read.** Before each round run `accord related <id> --for critic --out critic-input.md`: every critic of the round, the plan checker, the security critic and a `diff` one included, gets the path its `file:` line printed.
   Round 1 reads the output of `accord round <id> --plan` run above: when it holds
   `Critics: plan checker`, dispatch as below; when it holds no `Critics:`
   line, the ticket was claimed under an older accord: dispatch round 1 as
   `./plan-legacy-round1.md` says, and every later round as below. Round 1 is
   `whole`. Dispatch in parallel, each in a fresh context, mode `plan`, with the
   paths of the ticket and `plan.md`:
   - one `accord-critic`, no lens, the plan checker, which runs every
     check of its fixed checklist, for a plan of any size;
   - one more `accord-critic`, lens `security`, when the ticket touches
     auth, money, migration, data deletion, or a path under `sensitive:` in
     `accord/config.yml`, or the plan touches a path listed there.

   The security critic runs in round 1 only; later rounds, whole or diff,
   verify its fixes, and a finding marked `risk: data-loss` or
   `risk: security` blocks in every round.

   Merge and de-duplicate their findings into one round, numbered within
   it, before the planner gets them. From round 2, dispatch the kind that
   `accord round <id> --plan` printed on its `Kind:` line; without that line
   (an older accord) a round after a Must, or with one still open or
   unverified, is `whole`, any other `diff`. `whole`: one `accord-critic` in
   a fresh context, no lens, mode `plan`, with the paths of the ticket,
   `plan.md`, and `plan-review.md`. `diff`: write
   `git diff <that round's commit> -- accord/tickets/<id>/plan.md`, which
   holds the planner's fix, into a file outside the working tree, and
   dispatch one `accord-critic` in a fresh context, mode `diff`, with the
   paths of the ticket, `plan.md`, that file, and `plan-review.md`. A
   `diff` critic never reads the whole plan. When `accord round <id> --plan`
   printed `Re-check: <round>.<n>, ...`, tell that round's critic to re-check
   only the fixes of those findings and to raise a new finding only on them.
2. **Record.** Save the plan checker's reply as it came to a file outside the
   working tree and run `accord record round <id> <that file> --plan`: it
   appends the round's section with each new finding `open`, and on a reply
   the record grammar rejects it prints the line and writes nothing, so fix the
   reply and run it again. Write the security critic's reply, after removing
   from its file a finding the plan checker's already holds, with
   `accord record round <id> <that file> --plan --append`: the verb numbers it
   after the round's own. Mark `fixed` each finding a critic lists after
   `fixed:` with `accord record mark <id> <round>.<n> fixed --plan`. Run
   `accord record mark <id> <round>.<n> withdrawn --plan` for each one after `withdrawn:`, and
   `accord record mark <id> <round>.<n> repeated-as <this round>.<new n> --plan`
   for each one a new finding `repeats`. A Nice
   goes to the ledger under `## Deferred`, marked `deferred`, and never to the
   planner (only a ticket with an earlier `ruleset:` line, or none, gets one:
   `accord record round` leaves it out from ruleset 0.24.0).
   From round 2 (accord 0.4.1 and later), and from round 1 under the plan
   checker or the security critic when `accord round <id> --plan` refuses round 2 naming such a
   finding, a new Must or Should with no `rests on:`, `test:`, `command:` or `risk:` line is marked `deferred` too, with
   `accord record mark <id> <round>.<n> deferred --failing-case <case> --plan`,
   which writes its line under `## Deferred` in the ledger, and goes never to
   the planner. A finding with a
   `risk:` mark is never deferred: it blocks in every round. A finding of
   the security critic with none of the marks is never deferred silently:
   ask that critic once for its `rests on:` line (`risk: security` for a
   security finding), and name any finding it still leaves unmarked to the
   owner with its deferral.
3. **Owner.** A finding whose proposed fix relies on an API cited only
   by a URL outside the repository goes to the owner at once, as
   `./ask.md` says: show the finding, the fix, and the URL, and ask
   whether to apply or drop it. On apply run
   `accord record mark <id> <round>.<n> open <the owner's words> --plan`: it
   goes to the planner with those words, which confirm the API, and closes only
   when a critic lists it after `fixed:`. On drop, `owner <words>` closes it.
4. **Converged.** The loop ends only on a round that reports no Must
   and no Should and leaves no Must or Should open or unverified, on a `refused:` that says the loop has ended, or on
   the owner's acceptance after a stop, and only when the last `accord gate plan <id>`
   passed (after an acceptance, run it once more): go to step 7 of the
   skill.
5. **Fix.** Otherwise commit `plan.md` and `plan-review.md` with the
   subject that `accord subject plan_round <id> round <n>, <m> Must, <s> Should` prints, where `<m>` and
   `<s>` count the Musts and the Shoulds after the last `## Closed` line
   that are `open` or `unverified` once this round is recorded; the next
   `diff` round reads from that commit. Dispatch `accord-planner` with the
   ticket path, the baseline, the mode, the path of `plan-review.md`, the path printed by
   `accord related <id> --for planner --out planner-input.md`, and
   every Must and Should that is `open` or `unverified`, never a Nice,
   each labelled `<round>.<n>` and listed with the owner's words it holds.
   The planner fixes every one and replies by that label. Write each
   answer it replies with `accord record mark <id> <round>.<n> <answer> --plan`:
   `unverified <reason>`, `does-not-hold <path>:<line>` or `accepted-risk <why>`,
   never the last two for a finding marked `risk: data-loss` or `risk: security`.
   When `accord record mark` refuses an answer with `refused: <answer> is read from
   accord <version>; <id> was claimed before it`, give the answer that refusal names:
   fix the finding, or mark it `unverified <reason>`. A finding it reports fixed
   stays `open` until a critic lists it after `fixed:`. Tell the planner to change only the lines a finding
   needs, inside the tasks it names (`Task <n>` or `the preamble`). On the refusal
   `<where> changes plan.md outside the tasks its open findings name`, narrow the fix, or ask the owner, as `./ask.md`
   says, and write the Ruling that refusal prints; a re-plan after a change of course needs it with
   `the whole plan`. Then go back to step 4 of the skill.
