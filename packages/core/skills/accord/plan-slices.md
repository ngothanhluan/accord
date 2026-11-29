---
kind: reference
---

# Slices

Step 3 of `./plan.md` reads this file when the plan is larger than one review. The planner cuts the slices by the rules of its agent file, and `accord gate plan <id>` checks them; this file is the main session's part. It is done when the gate passes and the two slice messages below are answered.

A plan is cut into slices only past the budget `review.slice_lines` in `accord/config.yml` (default 1000 lines, added plus deleted), under every `review:` mode, `outcome` included. A slice built in another repository follows `./repos.md`.

1. Run `accord gate plan <id>` and fix what it prints as for any plan error, whether the line names `gate.slice-tasks`, `gate.slice-ac-missing`, `gate.slice-ac-uncovered`, `gate.slice-order` or `gate.repo-slices`.
2. On `gate.slice-large`, read the split it shows; it stops nothing.
3. On `gate.slice-many` (more than three slices), ask the owner as `./ask.md` says whether to make the ticket an epic of smaller stories (lane L, `/accord <request>`), saying what each choice costs; the owner decides. On a yes, stop this plan and tell the owner how to start the epic. On a no, keep the slices and write the no as a Ruling.
