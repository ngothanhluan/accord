---
kind: reference
---

# The tests baseline

Step 7 of `./plan.md` reads this file to decide whether `accord/tests-baseline.txt` is created. When `accord/config.yml` has no `tests.report`, skip this file: ask nothing. It is done when the file is committed alone with its Ruling in the ledger, or the owner has chosen not to create it.

1. When `accord/tests-baseline.txt` is absent, and only after the owner has decided every failing case at the baseline, as step 7 of `./plan.md` says (with the plan stage off, `./build-no-plan.md` replaces it), ask the owner before running `accord tests baseline`. The baseline then lists the failing cases too. Show the number of test cases no scenario names, and up to five of them, read from the lines `accord lint` prints for them, never a hand count. The owner chooses one of: create it, do not create it, or stop. Not creating it is allowed: `accord gate plan` keeps asking on every run and nothing records the choice.

2. When `tests.full` wrote no report, stop and tell the owner; never write a report, and never run `accord tests baseline` against an old one. When `accord tests baseline` refuses because the report is older than the last commit: if `git diff --stat <baseline> HEAD` shows no change outside `accord/`, run `tests.full` once more and retry once; otherwise stop and tell the owner.

3. On a yes, run `accord tests baseline` and commit `accord/tests-baseline.txt` in a commit of its own, never with the plan-ready commit of step 8 of `./plan.md`, so it can be picked onto its own pull request. Then write into `accord/tickets/<id>/ledger.md`, under `## Rulings`:

   `Ruling: accord/tests-baseline.txt created at the plan baseline on the owner's yes — no task's files: line names it, so review would otherwise list it as undeclared — cost if wrong: review reports it as Extra`

   The ledger goes in the plan-ready commit. A resumed run that finds the file written but not committed does both at step 8 of `./plan.md`: commit the file alone, then add the Ruling when the ledger lacks it, before the plan-ready commit.

4. On a team, the file reaches the main branch in its own small pull request, before other tickets plan. On a merge conflict in it, keep only the lines both sides hold, never the union: a dropped case then fails loudly at the gate instead of being exempted silently.

Never create the file in any other step, stage, or agent, except `./build.md` with the plan stage off, as `./build-no-plan.md` says.
