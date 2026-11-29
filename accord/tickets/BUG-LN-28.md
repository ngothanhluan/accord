---
id: "BUG-LN-28"                            # equals the file name: tickets/<id>.md
title: "The lane S start step reads true about how the scout report is saved"
type: "bug" # story | bug
status: draft                              # draft | open | archived | dropped. Document lifecycle only; work status stays in the tracker
lane: "S" # S: one small change, worked from this ticket alone
# Tickets that must reach done before this one can start.
# depends_on: ["OTHER-ID"]
# How the dashboard ranks this ticket: high | medium | low; absent means medium.
# priority: medium
# Ids in the tracker, a map keyed by adapter name; values are strings.
# tracker: { github-issues: "1234" }
ui: false
# Written by `gate ready`; never edit by hand.
# ac_hash:
ruleset: "0.24.0"
ac_hash: "fnv1a64:99c67cbd02d9b975"
---

## Understood
<!-- One line: the change, as the request was understood. -->
Reword the one sentence in the Start section of packages/core/skills/accord/lane-s.md that saves the scout's checked reply with `accord scout check ... --save`, so it no longer says it replaces a copy, add, commit and push that ./scout.md step 4 no longer describes, since that step now describes `--save` itself.

## Done when
<!-- One line: the observable result that ends the work. -->
The lane S Start sentence on saving the scout report matches what ./scout.md step 4 says, the rendered copies are regenerated, and the test and golden that hold the sentence pass with the new wording.

## Scope
<!-- One repository path per line, never a folder: every file the change is expected to touch, tests and new files included. -->
- packages/core/skills/accord/lane-s.md
- packages/core/test/review-rules-skill.test.ts
- packages/core/test/__golden__/rule-lines.txt
- packages/core/src/generated/skills.ts
- .claude/skills/accord/lane-s.md
