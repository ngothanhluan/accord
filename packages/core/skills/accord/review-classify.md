---
kind: reference
---

# Review classify routing

Step 4 of `./review.md` sends each classified finding on as follows.

- Copy every Ruling in its report, and each file outside the plan you accept, or that the fix changed with no finding of the round in it, as a Ruling naming the file and its reason, into `accord/tickets/<id>/ledger.md` under `## Rulings`; commit the ledger.
- A plan gap goes back to `./plan.md` as a re-plan, where the critic runs again; with the plan stage off, stop and ask the owner.
- An intent gap stops the run and asks the owner.
- From ruleset 0.24.0 no Nice goes to the ledger; an earlier `ruleset:` line, or none, keeps it under `## Deferred`, not fixed.
