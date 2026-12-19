---
kind: reference
---

# Verify report

Step 4 of `./verify.md` builds the owner's report in chat from these lines.

- one line per criterion: pass or fail, with its evidence (the test and its output; `@ui`: tier, `./verify-ui.md`);
- each `Gap:` line of `## Intent`;
- CI: each check's result, or CI not checked and why;
- three to five two-minute "try this" steps;
- the five Rulings of `## Rulings` with the highest cost if wrong, and the count of the rest;
- the Must and Should items `accord deferred <id>` prints, then follow `./verify-deferred.md` after the owner's step-5 answer;
- every `accepted:` and `warn:` line `accord round <id>` prints;
- what was not checked, including every criterion the verifier recorded as `blocked`, every check CI did not check, and every test `accord tests skipped` printed, by name, with the operating system it names;
- slow tests: the slowest cases, with times.
