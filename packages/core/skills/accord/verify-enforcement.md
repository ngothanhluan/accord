---
kind: reference
---

# A rule that outlives its ticket

`./verify.md` step 6 reads this file when a Correction or Ruling holds across tickets or across its epic. A rule held by prose alone is read by an agent and forgotten, so before any prose propose the strongest enforcement that works, and let the owner choose. Ask one question at a time, as `./ask.md` says.

## The order

Offer the first of these that fits the rule:

1. Remove the cause: an ignore line, a removed option, or a type or schema that cannot hold the bad value.
2. A gate or CI check that fails the build or the pull request.
3. A lint rule the repository's linter already offers.
4. A test that scans the source.
5. Only then a prose line.

## The line

A line backed by a check that exists is written `- <convention> — enforced by: <rule id or path>`: the rule id as the linter config names it, or the path of the test or script. When the check does not exist yet, write the line with `— enforced by: prose` and offer to queue a draft ticket through `/accord queue <idea>` that builds the check and rewrites the line. Queue it only on the owner's yes.

## Never at verify

Never build a check, change a linter config or turn a rule on at verify: the owner has not seen what the old code does under it, and a check that fails the next ticket is a change of its own. The line goes into the ledger's `## Conventions` as `./verify.md` says.
