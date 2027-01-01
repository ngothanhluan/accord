---
kind: reference
---

# Replying: the re-check, `accord pr reply` and the owner's yes

`/accord-resolve-pr` follows this file for step 6, for the questions of its step 3 and for drafts an earlier session left. Every reply to the pull request goes through `accord pr reply`, never another way: it reads `review.post` and posts the reply or holds it.

1. **Re-check.** Before a reply says a comment was fixed in a commit, dispatch a fresh `accord-judge` to re-check that comment against the new code, as `./judge.md` says, given `accord related <id> --for judge --out judge-input.md` run again. This holds at every level of `review.post` and is never skipped. A comment that fails the re-check gets no fixed reply and goes back to step 5. A fixed comment's reply quotes the `recorded` line of `accord pr thread-fix <id> --pr <n> --thread <the comment's link> --commit <sha>`, run after the re-check, its ledger line committed; on `refused:` the fix goes back to step 5 on that branch.
2. **Body files.** Once every comment is fixed, declined or answered, draft one reply per comment: the commit that fixed it, the reason it was not changed, or the answer it took, the comments without a thread sharing one. A declined reply carries the judge's evidence. Write each reply to its own file outside the working tree. A fixed reply must name its commit by at least 7 digits of the sha.
3. **Send.** Run `accord pr reply <id> --pr <n> --item <key> --kind <kind> --body <file>`, where `<kind>` is `fixed`, `declined`, `question` or `answer`, and `<key>` is the whole value of its `key:` line in the feedback file, never the ref alone. `fixed`, and only `fixed`, also takes `--commit <sha>`. One call answers one thread. Comments without a thread are answered together: one call for each kind and commit, with their keys after one `--item`.
4. **What it printed.** Report each line to the owner.
   - `posted:` or `already posted:`: the reply is on the pull request.
   - `held:`: nothing is posted; the text waits for the owner's yes, for the reason in brackets.
   - `refused:`: nothing is sent. Fix only what the line names; for a comment that is newer or was changed, read it again as step 1 of the command says and judge it anew before any reply.
   - `unavailable:`: GitHub did not answer; a `held:` line after it means the text is kept.
   - `resolved:`: the command closed the thread. `left open:`: it stays open, for the reason the line gives. Resolve no thread yourself.
   - `note:`: show it. A `next:` line is done before the turn ends.
5. **The owner's yes.** `accord pr reply <id> --pr <n> --held` lists the held replies with their text, or prints `held: none`. Show every `held:` draft to the owner together, apply the owner's changes to any of them, and send them only after the owner's yes. For a changed text, run the command of step 3 again with the new body, which takes the place of the held one, then list them again. After the yes, `accord pr reply <id> --pr <n> --held --owner-yes` sends every listed draft in order; one held after the list was last shown is not sent, so list and show it first. When the yes covers some of the drafts and not all, never use `--held --owner-yes`: send each approved one with the command of step 3 and `--owner-yes`; the others stay held. Pass `--owner-yes` only after the owner answered yes in the chat to that very text, never before. Post no reply, comment or review that the command answered with `held:` before that yes.
6. **The end.** Say what was posted, what waits for the owner's yes and what stayed open; the fix commits reach the pull request when verify pushes the branch again. A pull request of another repository: give `accord pr feedback` its link, never its number, and run no `accord pr reply`, which reaches only pull requests of the repository origin names; show the owner the drafts, say that they post them by hand, and post nothing.
