---
id: "TICKET-ID"                            # equals the file name: tickets/<id>.md
title: "Short title in business language"
type: story                                # epic | story | bug. story and bug touch code and need at least one tagged scenario
status: draft                              # draft | open | closed | dropped (archived, an older value, is read as closed). Document lifecycle only; work status stays in the tracker. draft blocks Ready
# The epic this ticket belongs to. Grouping is by parent; there is no per-epic folder.
# parent: "EPIC-ID"
# Ids in the tracker, a map keyed by adapter name; values are strings.
# tracker: { github-issues: "1234" }
# When true, Ready requires a design reference; the Intent note below says which one this profile expects.
ui: false
# Optional design reference URL. Allowed on epics too.
# design: "https://example.com/design/..."
# Unconfirmed assumptions block Ready.
# assumptions:
#   - { text: "...", confirmed: false }
# Written by `gate ready`; never edit by hand.
# ac_hash:
# Self-test ticks, e.g. [ac-1, ac-2]. Written at build, not at intent.
# Always the last key so build edits stay far from intent edits.
# verified: []
# The AC hash the ticks above were made against, copied from ac_hash at the moment of ticking.
# verified_hash:
# The commit sha those ticks were made against. Done fails unless both still equal the current values; a human writes both by hand.
# verified_commit:
---

## Intent
<!-- Why, for whom, how success is measured, and explicit non-goals. About five lines.
Describe observable behaviour in business language; never name tables, endpoints, libraries, or screens.
Terms go in product/glossary.md. A rule this ticket decides is proposed at verify (lane S: at the pull request step) and written with `accord rules write`; a rule already decided stays in product/business-rules.md and the ticket cites its id.
If the story has a screen, set ui: true in the frontmatter. Ready then requires a prototype at assets/<id>/prototype.html derived from the project's existing styles.
A design link in design: is optional in maintain; the prototype is the primary reference. -->

## Requirements
<!-- One EARS line per requirement: WHEN <trigger> the system SHALL <response>, and its siblings. 5 to 15 lines. -->

## Acceptance criteria
<!-- One fenced gherkin block; every scenario tagged @ac-n with a unique n; 2 to 5 scenarios.
A bug is written as Given the situation, When the action, Then the correct result. A bug fix still needs at least one scenario.
A scenario that is not @ui also carries one @test:<id> tag, where <id> is the case id from the test report (classname#name, spaces as -); add it after Ready, it is outside the AC hash. -->
```gherkin
Feature: TICKET-ID

  @ac-1
  Scenario: <observable outcome>
    Given ...
    When ...
    Then ...
```

## Open questions
<!-- `- [ ]` items; Ready stays blocked while any is unchecked. -->

## Plan
<!-- Filled in at build. Leave it empty at intent.
A short plan only. Evidence goes to tickets/<id>/verification.md, written by the fresh review context, not by the agent that wrote the code. -->

## Verification notes
<!-- Filled in at done; leave it empty before. One "### @ac-n <scenario name>" block per ticked scenario, a few lines each: what was run and what was seen. This section stays last; evidence with a result lives in tickets/<id>/verification.md. -->
