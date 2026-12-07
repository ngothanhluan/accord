---
kind: reference
---

`/accord` follows this file with the whole text once `./route.md` reads a request as a change or as research. It proposes a lane and opens the ticket for it in its own worktree.

Read before you start: `./worktree.md` (the session check), `./lane.md`, `./scout.md`, `./similar.md`, and `./ask.md` before any question to the owner.

## New request

1. Run the session check in `./worktree.md`. A failure reported in a ticket that has reached verify follows `./failure.md`. When the request reads as another route of `./route.md` (a question, a brainstorm, a queued idea as `./queue.md` says, a review of code accord did not build, which loads `accord-review-pr`), say so and follow that route instead of proposing a lane.
2. Propose a lane as `./lane.md` says, for every new request however small it looks; the owner may override. Check and save the scout's reply as `./scout.md` says. The lanes are S (small fix: a bug, a copy change, one flag), M (feature: one story), L (epic: several related stories; its size is stated in `./lane.md`) and R (research: a question to answer, ending in a research record).
3. Open the ticket for the lane the owner accepts. With `people` in config.yml, follow `./ids.md` and run `accord new ticket --type <story|bug> --lane <S|M|R> --worktree --title "<title>"` with no id instead of the id form below. When the request names a tracker issue, give its key as the id under `ids.mode: tracker`, and otherwise add `--tracker <key>` (the issue number for GitHub Issues) to the `accord new ticket` command of lane S, M or R. Put a key on a command line only when it has the form of a tracker key (capital letters, digits or `_`, one `-`, then a number; digits only for GitHub Issues), and otherwise ask the owner for it.
   - **S.** Run `accord new ticket <id> --lane S --worktree --title "<title>"` as `./similar.md` says. Then follow `./lane-s.md` and `./review-security.md`; at its step 6, report the finish as `./finish.md` says.
   - **M.** Run `accord new ticket <id> --lane M --worktree --title "<title>"` as `./similar.md` says. It writes the ticket on its `branch` from `accord status --json`, commits it and pushes it; follow `./worktree.md`, and push it as that file says when the push fails.
   - **R.** Run `accord new ticket <id> --lane R --worktree --title "<title>"` as `./similar.md` says. Then follow `./lane-r.md`.
   - **L.** Follow `./new-epic.md`.
4. When `accord new ticket` refuses because the branch template needs a change word, propose the word that fits the request from the ones it names, as one question per `./ask.md`, then run it again with `--change <word>`.

Done when the ticket exists on its branch in its worktree (lanes S, M and R) or the epic is queued (lane L).
