---
kind: reference
---

# After a fix

`/accord-resolve-pr` follows this file at the end of its step 5.

The fix then takes the path `./failure.md` gives a failure reported after
verify: one new review round and then verify again for lane M, the lane S steps
for lane S. Commit each fix on the branch of the pull request that carries its
thread, then take it into each later slice in order:
`accord worktree slice <id> <j>`, `accord worktree sync <id>`, `accord worktree push <id> --branch`; merges only.

While the ticket is still at build, that round and that verify are the fixed slice's own, on its branch and before the fix goes into a later slice. For a slice of this repository `accord anchor` there names `review.md` as the stage file; after the review round, verify the slice again as the verify stage of `/accord` says, with `accord gate done <id> --slice <k>`, then `accord worktree push <id> --branch`. A slice of another repository takes the same round and verify as the steps of `/accord` for a ticket across repositories say.
