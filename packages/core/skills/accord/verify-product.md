---
kind: reference
---

# Product lines at verify

`./verify.md` step 6 reads this file once its first `accord gate done <id>` has passed, and the pull request step of `./lane-s.md` reads its steps 4 to 7. A line of the team's product files becomes binding only by the owner's yes, given once here; no other confirmer exists. Read `./ask.md` before the question.

1. **Conventions.** Write every line under the ledger's `## Conventions` into `accord/product/conventions.md`, each as a line of its own; nothing when it has none.

2. **Last slice.** On a sliced ticket below the last slice (`./slices.md`; `accord anchor` prints `Slice: <n> of <m>`), tell the owner once that proposals wait for the last slice, which asks once for the whole ticket beside its integration review, make and ask none, and go on at step 7.

3. **Collect.** Read the `Proposed:` lines of the `## Proposed` section of `accord/tickets/<id>/verification.md`, then those of the final review round of `accord/tickets/<id>/review.md` (the round headed `(final review)`). With none, go on at step 7.

4. **Ask once.** Ask the owner one question that lists every collected line whole, each with its kind, its action and, for a `candidates` line, its evidence. The owner answers each line yes or no, and a no gives its reason. A line about behaviour nobody decided is only ever a `candidates` line, never a rule. Your own judgement never stands in for the answer.

5. **Record.** Write each answer under `## Product` of `accord/tickets/<id>/ledger.md`: `- yes: <the Proposed: line>` or `- no: <the Proposed: line> — <reason>`, the line whole as it was collected, in the order the owner answered.

6. **Write.** Each yes line of kind `rules`, `glossary` or `candidates` is one action, its text after `Proposed: <kind> `. Per kind, write the actions into a file under `.accord-reports/<id>/` (git-ignored), one per line, in the order of the ledger's `- yes:` lines; for `rules` add after them one `not a rule: <text> — <reason>` line for each `- no:` line of kind `rules` or `glossary` that proposes an add or a change, in the order of the ledger's `- no:` lines, `<text>` being what follows `add: ` or `change <id>: `. A no to a retire, a candidates, a conventions or a security line writes nothing. Run `accord <rules|glossary|candidates> write <file> --ticket <id>`; any other order makes `accord gate done` refuse the file. A `change` or `retire` line answered yes is the only way a rule is corrected inside a ticket. A yes line of kind `conventions` or `security` goes in as the text after `add: `, one line, into `accord/product/conventions.md` or `accord/product/security.md` (under `## Patterns` for a pattern, `## Checklist` for a check). Write no product line any other way: when a writer refuses, show the owner its message and fix the input file.

7. **Commit and re-run.** Commit every file written with the ledger, then run `accord gate done <id>` again (with `--slice <n>` as step 6 of `./verify.md` says) and work from what it prints: a refusal that names a product file is fixed through its writer or the ledger, never by editing the file. When step 6 wrote a `security` line, the new pattern judges the recorded rounds too: run the security review right away for each round `accord gate done` names for it, as "The record" of `./review-security.md` says, and run the gate again, all before you report to the owner that the ticket is done. Tell the owner it runs because of the pattern they just accepted. Then commit the ticket's records as step 6 of `./verify.md` says.

8. **Map.** When `map.tool` is `floorplan`, refresh the map, then show each changed flow before and after, then commit the map, as `./map.md` says.

## A contradicting rule

An executor or a reviewer that finds a delivered rule contradicting the ticket's Intent stops with `BLOCKED: conflict`, naming the rule id (`./build.md` step 4). Put the rule and the ticket's Intent line to the owner. The rule is corrected only by a `change` or `retire` proposal answered yes at verify, as step 6 says, or by a ticketless `accord rules write` pull request, never by an executor, a reviewer or you.
