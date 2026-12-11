---
kind: reference
---

# The owner's yes

The owner approves once, here, from the short view of the ticket. The view
shortens what the yes covers; it never narrows it. This step is done when
`accord approve <id>` has run on the owner's yes and `accord gate ready <id>` has been read.

1. Run `accord scout check "accord/tickets/<id>/scout.md"`, and follow `./scout.md` when
   it does not exit 0 and when `accord approve` exits 1 below.

2. Run `accord show <id> --approval --short`; if it fails, stop and tell the
   owner. Paste its output unchanged, as Markdown, not inside a code block.
   Below it put a horizontal rule, a heading "In plain words" written in the
   chat language, and one line per scenario that begins with its ac-n and says
   in plain words what it means, and ask for an explicit yes. The risks the
   view lists are the Must and Should approach findings still open, never a
   Nice, and the risk findings the owner dropped and, on a ticket claimed before 0.4.1,
   every open risk-marked finding, a Nice included; the owner accepts them
   with the yes. When the view has an `## Owner accept needed` part, put each
   finding listed there to the owner in plain words before the yes, one question
   per finding as `./ask.md` says. For each yes, write the line the view prints,
   with the owner's own words, under `## Owner decisions` in
   `accord/tickets/<id>/ledger.md` (add the heading when it is absent) and commit
   it before `accord approve` runs; it is never a Ruling and never goes into the
   ticket's `## Decisions`. A no to a finding is a no to the approval: go to
   step 5 with the owner's words as the Correction.
   When the view has a `## Blocking findings` part, an open
   `risk: data-loss` or `risk: security` finding, the owner cannot say yes:
   `accord approve` refuses while one is open. Show the part, say so, and ask
   for the no and its Correction (step 5) instead of the yes. A `record problem:`
   item in that part is a line of `approach-review.md` that accord cannot read,
   or a mark slot whose value does not parse: the owner cannot say yes until it
   is fixed (step 4). A risk named only in prose is not read and does not block;
   an open Must or Should that names one is listed under the risks, and an open
   Nice is not listed.
   When `map.tool` is `floorplan`, show the flows the ticket will change before the yes is asked, as `./map.md` says.

3. The question names the text above it and `accord/tickets/<id>.md`, and
   says that the yes approves the ticket's Intent, acceptance criteria, Vetoes,
   Decisions, Corrections and Approach as written there, which the view
   shortens and the file holds in full.

4. On yes, run `accord approve <id>`. When it exits 1 and prints `Owner accept needed:`,
   write the lines it lists as step 2 says, from the owner's words, and run it again.
   When it exits 1 and prints `Blocking findings:`,
   the approval is refused: never edit the findings or the ticket to get past it;
   go to step 5 as for a no. When it prints `Record problems:`, correct only how a line is
   written, as `accord record round` writes it: rewrite a mark accord cannot read
   in the exact form it was meant to have, keeping the kind it names
   (`risks: security` becomes `risk: security`), and never change a finding's
   severity, state or the risk it names. When you cannot tell what the mark was meant to
   say, ask the owner, or have the critic restate that one mark; do not guess.
   Commit `approach-review.md`, and run `accord show <id> --approval --short` again.
   Otherwise run `accord gate ready <id>` and work
   from what it prints. When it says a `depends_on` ticket is not done on the
   default branch, never remove that entry from `depends_on`: tell the owner
   this ticket waits for that ticket's merge, then after the merge run
   `git fetch` and `accord gate ready <id>` again. Then commit the ticket, with
   `approved_hash:` and `ac_hash:` in it, and the ledger if it changed. Then run
   `accord worktree push <id>`; go on even if it fails.

5. If the owner picks another option, append
   `## Closed <option>: the owner picked <other option>` to
   `accord/tickets/<id>/approach-review.md`, write that option into
   `## Approach` as step 2 of the skill says, go back to step 3 with that
   option, and ask again. On any other no, write the owner's words under
   `## Corrections` first, append `## Closed <option>: the owner's no` to
   `approach-review.md`, empty `## Approach` below its heading, go back to
   `./intent.md` step 7, and restart this stage at step 2. When `accord anchor` names approach off, there is no option
   and no `approach-review.md`: on a no, write the owner's words under `## Corrections`, go back to `./intent.md`
   step 7, and run only this approval again, not step 2.

`accord approve` runs only on a yes to the sections as shown, given in this conversation.
