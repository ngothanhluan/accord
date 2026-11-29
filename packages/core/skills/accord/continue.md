---
kind: reference
---

`/accord continue <id>` resumes one ticket, and `/accord` follows this file with that id on that typed form. Continue on a ticket nobody has claimed says so, offers in plain words to pick it up, with no command for the owner to type, and never claims it before the owner's yes; on that yes it follows `./pickup.md` with that id. Done when the ticket's own stage file runs at the step the anchor names.

Read before you start: `./worktree.md`, then the file the anchor's `Stage file:` line names.

## Steps

1. Run `accord worktree open <id> --continue` unless it just ran; follow
   `./worktree.md`. The active ticket is its `branch` from
   `accord status --json`, read from git, never from memory.
2. Run `accord anchor`.
3. If `accord/tickets/<id>/debug.md` exists and no `## Resolved` follows its last `## Episode` heading,
   load `accord-debug` and resume there.
4. Otherwise, when it prints `Lane: S`, follow `./lane-s.md` (a title it still needs is made as `./similar.md` says); when it prints `Lane: R`, follow `./lane-r.md`. Else, at any stage
   but `intent`, first run `accord gate ready <id>`; when it fails, show the
   owner what it prints and stop; when it changes the ticket, commit the ticket.
   Then read the file the anchor's `Stage file:` line names, from the anchor and never from memory, and resume at the step its `Stage:` line names. Never re-run a task
   the ledger records.

## Rules

- A failure reported in a ticket that has reached verify follows `./failure.md`. `./ids.md` says how a ticket is named, moved to lane S or dropped; a lane S ticket is finished as `./finish.md` says and checked with `./review-security.md`.
