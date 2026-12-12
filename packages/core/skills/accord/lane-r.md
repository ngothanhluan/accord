---
kind: reference
---

# Lane R: a question

A lane R ticket holds a question, a timebox and a token budget, and ends in a research record under `accord/research/`
that the owner reads and decides on. It is worked from its own lane R ticket, in that ticket's worktree, never in the
main checkout. It has no approach, plan, critic, code review or verification, and its branch changes nothing outside
`accord/`. Done when the record has merged, as step 6 says.

Read before you start: `./ask.md`, `./worktree.md` and `./finish.md`.

## Start

- New request: the accord skill ran `accord new ticket <id> --lane R --worktree`. Before you follow the `enter:` or
  `stop:` line it printed as `./worktree.md` says, write step 1's question and title into
  `<path>/accord/tickets/<id>.md`. Then run `git -C "<path>" commit -m "<subject>" -- accord/tickets/<id>.md`, `<subject>` being the line `accord subject ticket_question <id>` prints,
  and `git -C "<path>" push -u origin <branch>`. After `enter:`, go on at step 2 in that worktree; after `stop:`, the
  session opened there finds the question in the ticket.
- Pick up: run `accord worktree open <id>` and follow `./worktree.md`.
- Continue: `accord anchor` prints `Lane: R`, the stage and what comes next; resume there.

## Steps

1. **Question.** When `## Question` in `accord/tickets/<id>.md` holds no line, write the owner's question there in the
   owner's words, or a faithful English translation of them. When `title:` still reads `Short title in business
   language`, replace it with a few words naming the question.
2. **Allowance.** When `## Timebox`, `## Token budget` or the owner's quoted answer under `## Decisions` is missing,
   ask the owner to set the timebox, as `<n> minutes` or `<n> hours`, and the token budget, as `<n> weighted tokens`
   (n may end in k or M). Ask in plain chat, as `./ask.md` says, but as an open question with no recommended value:
   the owner sets both, and you propose none. Write the values under `## Timebox` and `## Token budget`, and the
   answer under `## Decisions` as `- D-nn Timebox <value>, token budget <value> — "<the owner's sentence>"`, with the
   next free number and a faithful English translation of the owner's words. Commit, then run
   `accord gate ready <id>` and fix what it prints until it exits 0, and commit the ticket with the `ac_hash:` it
   wrote.
3. **Research.** Answer the question by reading code, docs and data. Run `accord budget <id>` before each new
   dispatch or script run, and at least between steps: it prints `within budget` or `stop: ask owner`, then the
   elapsed time, the tokens and the `Spent:` line. Where its tokens read `not measured`, no full transcript count
   since the claim exists, and only the time decides. A script the research writes goes under `accord/research/`;
   `accord gate done <id>` names every path outside `accord/` the branch changes, a deletion included. A script that
   should ship becomes a new lane S or M ticket.
4. **Stop.** On `stop: ask owner`, stop and do no more research until the owner answers. Ask the owner, as
   `./ask.md` says, whether to write the record now from what the research has, or to extend `## Timebox` or
   `## Token budget`. On write now, go on at step 5, and the record holds the line
   `Owner: write now — "<the owner's sentence>"`. On extend, write the new value into its section and a D-nn under
   `## Decisions` quoting the owner, run `accord gate ready <id>` again, commit the ticket, and go on at step 3; the
   record may note it as `Owner: extended to <value> — "<the owner's sentence>"`. `accord gate done <id>` refuses a
   record spent past the ticket's allowance without one of these answers.
5. **Record.** Run `accord budget <id>` once more. Write `accord/research/<YYYY-MM-DD>-<topic>.md`: its first five
   lines hold `Date: <YYYY-MM-DD>` and `Repository at <sha>`, the commit the research read; then the question, the
   answer, the evidence each claim rests on, the `Spent:` line the last `accord budget <id>` printed, and the
   `Owner:` line of step 4 when there is one. Add its path to the ticket's `research:` list, and commit both.
6. **Pull request.** Set `status: closed` in `accord/tickets/<id>.md` and commit it with the ticket's records, before `accord gate done <id>` and the push, so it travels in this ticket's own pull request; it is in no hash, so nothing goes stale. Run `accord gate done <id>` and fix what it prints. Push the branch with
   `git push -u origin <branch>`, then run `accord pr <id>`; on exit 2 show its message and stop. Write each section a
   `remaining:` line names into the body file it printed, from the record and nothing more. When `gh` is available open the
   pull request with the `title:` and `body-file:` lines it printed:
   `gh pr create --title "<title>" --body-file "<body-file>"`, otherwise
   ask the owner to open it with that title and body. It waits for the owner's merge; the ticket is done once the record merges, by a merge
   commit, a squash or a rebase. Report the finish as `./finish.md` says.

## Rules

- A correction from the owner goes verbatim under `## Corrections` in the ticket, before any other action.
