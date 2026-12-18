---
id: "BUG-LN-29"                            # equals the file name: tickets/<id>.md
title: "Screen warnings skip API data and a sibling screen is read from its own folder"
type: "bug" # story | bug. An epic uses its own template
status: draft                              # draft | open | closed | dropped (archived, an older value, is read as closed). Document lifecycle only; work status stays in the tracker
lane: "M" # M: one feature, also a story of an epic | L: an epic | P: part of a whole project
# Tickets that must reach done before this one can start.
# depends_on: ["OTHER-ID"]
# How the dashboard ranks this ticket: high | medium | low; absent means medium.
# priority: medium
# The epic this ticket belongs to.
# parent: "EPIC-ID"
# Ids in the tracker, a map keyed by adapter name; values are strings.
# tracker: { github-issues: "1234" }
ui: false
# The repos: name in accord/config.yml of the repository that holds this ticket's screen, when it is not this one.
# ui_repo: "repo-name"
# Optional design reference URL.
# design: "https://example.com/design/..."
# Written by `accord approve` after the owner says yes; never edit by hand.
# approved_hash:
# Written by `gate ready`; never edit by hand.
# ac_hash:
# Self-test ticks, e.g. [ac-1, ac-2]. Always the last key.
# verified: []
# The AC hash and the commit the ticks were made against.
# verified_hash:
# verified_commit:
ruleset: "0.36.0"
---

## Intent
Why: the review of accord 0.36.0 found that the new screen warning fires on API data and a ticket can name a screen repository that does not exist until the build is over.
For whom: teams that pin 0.36.0 and keep backend tickets next to a screen in another repository.
Success: an API-only ticket gets no screen warning, a wrong `ui_repo` name stops at ready, and the verifier is told which folder holds the other repository's screen; shipped as 0.36.1.
Not in scope: a new rule that proves which repository a recorded commit came from, and the cut-off version of the warning, which stays 0.36.0.
Expected size: 6 tasks

## Acceptance criteria
```gherkin
Feature: BUG-LN-29

  @ac-1
  Scenario: Data in a step is not read as a claim about the screen
    Given a lane M ticket claimed at 0.36.0 or later whose scenario has no @ui tag
    And its outcome steps carry the words show, shown or display only inside an identifier such as display_name, inside a quoted or triple-quoted value, or in a data-table row
    When gate ready and gate done run
    Then neither reports gate.screen-unmarked for that scenario
    And a scenario whose outcome names, in plain prose, what a user sees on a screen still reports it

  @ac-2
  Scenario: A ui_repo name that repos does not declare stops at ready
    Given a ticket whose ui_repo names a repository that repos: in config.yml does not declare
    When gate ready runs
    Then it refuses with an error that names the unknown repository and the declared names
    And the same ticket no longer reaches the build before the refusal

  @ac-3
  Scenario: The verifier is handed the folder of the other repository's screen
    Given a ticket whose ui_repo names a declared repository
    When the verify stage dispatches the verifier
    Then the dispatch text gives the verifier the folder of the plan's slice in that repository when the plan has one, and otherwise the clone folder that accord repos status prints for it
    And the verifier records the commit read from that folder, never the commit of this repository

  @ac-4
  Scenario: A malformed UI repository line is reported once
    Given a verification record with a UI repository line that has no valid name and commit
    When accord loads it and gate done runs
    Then the problem is reported by one finding that names the line
    And gate done adds no second refusal saying the line is missing

  @ac-5
  Scenario: The warning texts say what to do and nothing false
    Given the gate.screen-unmarked fix text and the ui-screenshots-sibling audit text
    When a person reads them
    Then the fix text says that tagging a scenario @ui means dropping its @test tag
    And the audit text does not offer to leave the gap while a command is unset
```

## Vetoes
<!-- None stated. -->

## Decisions
- D-01 Fix the three warnings and the three info items of the 0.36.0 review now, as a patch release 0.36.1, and do not queue them in the backlog — "Follow the proposal" (the proposal: fix them now in 0.36.1)
- D-02 This is a lane M ticket — "A and M" (answering the lane proposal, M)
- D-03 When the plan has a slice in the ui_repo repository, the verifier is handed that slice's worktree; otherwise the clone — "A" (option A: the slice's worktree when a slice exists, else the clone, with criterion ac-3 reworded to say so)

## Corrections
<!-- Every correction the owner makes, verbatim, appended and never edited. -->
- "A" (answer to the question which folder the verifier is handed when the plan has a slice in the ui_repo repository; A = that slice's worktree when one exists, otherwise the clone; it rewords ac-3)

## Open questions
<!-- `- [ ]` items; Ready stays blocked while any is unchecked. -->

## Approach
<!-- About fifteen lines: the chosen option and why, rejected options and why, affected areas, risks, and which criterion is tested at which layer.
Design first, three labelled lines, each a value or `none — <reason>`:
- Layers and ports: the layers and ports the change touches.
- Follows: the existing file or class whose pattern it follows.
- New pattern: each new pattern or abstraction, with the criterion, constraint or defect that needs it. -->
