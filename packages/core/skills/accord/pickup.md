---
kind: reference
---

`/accord pick-up <id>` claims one ticket, and `/accord` follows this file with that id on that typed form. Done when the claim is committed on the ticket's branch and pushed as `./worktree.md` says.

Read before you start: `./worktree.md`, and `./ask.md` before any question to the owner.

## Pick up

Run `accord worktree open <id>`: it makes its `branch` from `accord status --json` and commits the claim on it, with the subject of `commits.subjects.claim`. Follow `./worktree.md`; it says when to push it (the pushed branch is the claim). When it refuses because the branch template needs a change word, propose the word that fits the ticket from the ones it names, as one question per `./ask.md`, then run `accord worktree open <id> --change <word>`.
