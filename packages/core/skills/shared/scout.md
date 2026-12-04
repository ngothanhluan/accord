---
kind: reference
---

# The scout's report

A reply of `accord-scout` that a lane, an answer or an approval rests on is checked by the CLI and saved in the
ticket, so no agent after it searches again.

1. **Check.** Write each new scout's reply, verbatim, to a file of its own outside the working tree, since the
   check counts a scout's repairs by that file. Below it add a `## New files`
   section, one `- <path>` line per file the change creates that you name, since the scout reports only files
   that exist. Run `accord scout check "<file>"` on that file, and use the lane numbers it prints when you
   propose a lane. Once the ticket exists, add `--ticket <id>`, for example at intent step 2 and approach
   step 5, so the search leaves out the ticket's own files and listed research records; the lane scout runs
   before any id exists, so it has none.
2. **Exit 1.** The last line the check printed names the next step, so dispatch exactly what it says. When it starts
   `retry` or `candidates:`, dispatch a fresh `accord-scout` at the model and effort it names (a line that names none
   is dispatched as configured), with the reply, everything the check printed and the same input file the first
   dispatch had, asking for the same reply corrected in the same form; a `candidates:` line also asks for the `## Wiring`
   answers it describes. Put the corrected reply in place of the old one in the file you checked, keep its `## New files`,
   and run the check again with the `--ticket <id>` of step 1, when it gave one. You count nothing: the CLI does. When the
   last line starts `ask the owner:`, show the owner what the check printed and ask whether to accept the report as it is;
   an `attempts not kept:` line before it means the count is lost, so that failure is the owner's decision too.
3. **Skipped.** Write a line `skipped: <reason>` into `scout.md` only when no scout ran, or when the owner
   accepts a failing report, the reason then quoting the owner's words (a run with no owner quotes its standing
   instruction). The report and its `## New files` stay below that line, and a report with that line is saved with
   step 4's command. Never write it to get past the check.
4. **Save.** Save a checked report with `accord scout check "<file>" --ticket <id> --save`, which copies it to
   `accord/tickets/<id>/scout.md`, commits that path and pushes the branch, and never replaces a saved report:
   the reply to another question never replaces a saved report or its `## New files`. The same commit holds the
   attempts the check counted for that file, one record each under `accord/tickets/<id>/scout-runs/`; write none
   yourself. For a new request in
   lane S or M, run it after `accord new ticket` and before you follow the `enter:` or `stop:` line it printed,
   adding `--into "<path>"` for the worktree it printed. At intent step 2, when `accord/tickets/<id>/scout.md` does not
   exist, run it there; when it exists, use the checked reply for your questions and leave `scout.md` as it is.
   When it exits 1 saying the report is saved and committed but not pushed, run `accord worktree push <id>`.
5. **Approval.** Before the owner's yes at approach step 5, run
   `accord scout check "accord/tickets/<id>/scout.md"`; when that file does not exist, dispatch `accord-scout`
   with the path of `accord/tickets/<id>.md` and the path printed by `accord related <id> --for scout --out scout-input.md`, asking for the existing files the approach touches, then check its
   reply with `--ticket <id>` as steps 1 to 3 say and save it as step 4 says, all before the owner's yes. A saved report that fails is corrected in place
   as step 2 says, then committed with the subject `accord subject scout <id>` prints and pushed with `accord worktree push <id>` before the owner's yes.
   When `accord approve <id>` exits 1 naming `scout.md`, correct the report as steps 2 and 3 say, commit it and run
   `accord approve <id>` again: the owner's yes still holds, since `scout.md` is not among the approved sections.
6. **Read.** The planner, and every agent after it that needs the ticket's files, starts from
   `accord/tickets/<id>/scout.md`.

Done when `accord/tickets/<id>/scout.md` holds a report that `accord scout check` passed (or the `skipped:` line above it), committed and pushed.
