---
kind: reference
---

# Resuming a file an agent was still writing

Follow this when `accord anchor` prints `Unfinished: <file>: <action>`: the planner, the verifier or the debugger stalled while writing that file, and `accord gate plan` and `accord gate done` refuse it. Do the action below. Never commit the file as finished, and never finish the agent's parts yourself.

**Plan.** When the line is `Unfinished: accord/tickets/<id>/plan.md: resume the planner`, dispatch
`accord-planner` with the inputs of step 2 plus the path of `plan.md` and the
words `resume mode`. It keeps every finished task and writes the rest. Then go
on at step 4.

**Verify.** When the line ends `: resume the verifier`, dispatch
`accord-verifier` with the path of `accord/tickets/<id>.md`, the path of
`accord/tickets/<id>/verification.md` and the words `resume mode`, and for a
`ui_repo` ticket the screen's folder that step 3 of the verify stage gives, the
clone when there is no worktree; it keeps every finished block. When it ends `: start the verifier over`, the work moved
since the blocks were written, so remove `verification.md` and dispatch the
verifier as step 3 does, with that folder and no `resume mode`.

**Debug.** When the line ends `: resume the debugger`, dispatch `accord-debugger`
with the path of the ticket file, the failing command and its output, the path
of `debug.md` and the words `resume mode`; it keeps every finished part and
goes on from the last one.

Done when `accord anchor` prints no `Unfinished:` line for the file.
