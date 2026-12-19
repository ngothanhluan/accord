---
id: "BUG-LN-29"                            # equals the file name: tickets/<id>.md
title: "Screen warnings skip API data and a sibling screen is read from its own folder"
type: "bug" # story | bug. An epic uses its own template
status: closed                             # draft | open | closed | dropped (archived, an older value, is read as closed). Document lifecycle only; work status stays in the tracker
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
approved_hash: "fnv1a64:e96adcf11a4b7b81"
ac_hash: "fnv1a64:1bc2d72b817d4ac5"
verified_hash: "fnv1a64:1bc2d72b817d4ac5"
verified_commit: "8b9cf9a7704bf7af685f29c542e0ee8153773fec"
verified: [ac-1, ac-2, ac-3, ac-4, ac-5]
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

  @ac-1 @test:packages/core/test/screen-unmarked.test.ts#ac-1-data-in-an-outcome-step-raises-no-screen-warning-at-ready-or-done-while-plain-prose-still-does
  Scenario: Data in a step is not read as a claim about the screen
    Given a lane M ticket claimed at 0.36.0 or later whose scenario has no @ui tag
    And its outcome steps carry the words show, shown or display only inside an identifier such as display_name, inside a quoted or triple-quoted value, or in a data-table row
    When gate ready and gate done run
    Then neither reports gate.screen-unmarked for that scenario
    And a scenario whose outcome names, in plain prose, what a user sees on a screen still reports it

  @ac-2 @test:packages/core/test/ui-repo-evidence.test.ts#ac-2-gate-ready-refuses-a-ui_repo-that-repos-does-not-declare-naming-it-and-the-declared-names
  Scenario: A ui_repo name that repos does not declare stops at ready
    Given a ticket whose ui_repo names a repository that repos: in config.yml does not declare
    When gate ready runs
    Then it refuses with an error that names the unknown repository and the declared names
    And the same ticket no longer reaches the build before the refusal

  @ac-3 @test:packages/core/test/ui-skill-text.test.ts#ac-3-every-verifier-dispatch-gives-the-folder-of-the-ui_repo-screen-and-the-verifier-never-reads-this-repository-head-for-it
  Scenario: The verifier is handed the folder of the other repository's screen
    Given a ticket whose ui_repo names a declared repository
    When the verify stage dispatches the verifier
    Then the dispatch text gives the verifier the folder of the plan's slice in that repository when the plan has one, and otherwise the clone folder that accord repos status prints for it
    And the verifier records the commit read from that folder, never the commit of this repository

  @ac-4 @test:packages/core/test/ui-repo-evidence.test.ts#ac-4-a-malformed-ui-repository-line-is-one-load-finding-and-gate-done-adds-no-missing-line-refusal
  Scenario: A malformed UI repository line is reported once
    Given a verification record with a UI repository line that has no valid name and commit
    When accord loads it and gate done runs
    Then the problem is reported by one finding that names the line
    And gate done adds no second refusal saying the line is missing

  @ac-5 @test:packages/cli/test/ui-sibling-hint.test.ts#ac-5-the-screen-warning-fix-says-to-drop-the-test-tag-and-the-sibling-audit-gap-does-not-offer-to-leave-it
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
- Chosen: fix each defect where it lives, as a 0.36.1 patch (D-01). It meets ac-1 to ac-5 with the least change; no snapshot golden moves.
- ac-1, `packages/core/src/gate/screen.ts` only: before matching an outcome step, cut the trailing `"""..."""` doc string and the trailing `| ... |` rows of the flattened step, then strip `"..."`, backtick spans and outline `<placeholder>`s. A screen word that touches `_`, or is joined by a dot to a letter or digit, no longer counts; a hyphen, a slash and single quotes stay prose. Step strings and `ac_hash` stay byte for byte.
- ac-2: a new ready rule `gate.ui-repo-unknown`, an error no team setting lowers (LOCKED in `gate/floor.ts`, listed in `READY_RULES` only), for every lane with no claim cut-off. It reuses the done check of `gate/ui-evidence.ts` and names the unknown repository and the declared ones. Done keeps its finding inside `gate.ui-evidence-missing`.
- ac-4: the loader keeps an unreadable `UI repository:` line as an optional `uiRepoUnread` line number on the evidence block; `gate/ui-evidence.ts` then adds no "no line" refusal, so `load.ui-repository-invalid` is the only finding.
- ac-5: the fix text gains "and drop its `@test:` tag" (`screen.ts`); the audit text in `packages/cli/src/commands/audit.ts` drops "or leave it".
- ac-3 (D-03), text only: `packages/core/skills/accord/verify.md` step 3 and `skills/shared/resume.md` give the verifier a folder: the `worktree:` folder that `accord repos status <id>` prints when the plan has a slice in the `ui_repo` repository, otherwise the clone folder. `packages/core/skills/accord/verify-ui.md` gains a new item 4 directly after step 3 of `## The owner check` (step 3 stays byte for byte, it is a locked rule line): for a `ui_repo` ticket the `owner check mode` dispatch also gets the folder that step 3 of `./verify.md` gives. `agents/verifier.md` keeps "`owner check mode` keeps it", adds that this mode reads `<sha>` again in the folder its caller gives, and that with no folder given, in either mode, the block is `Result: blocked` and this repository's HEAD is never read. Then `npm run gen`, build and `skills sync` for the generated copies.
- Affected: the files above; tests `screen-unmarked`, `ui-repo-evidence`, `verification-ui-repo`, `gate`, `strictness`, `ui-skill-text`, `stage-skills`, `ui-sibling-hint`; the `rule-lines.txt` golden (the verifier line gains "never", regenerated with `vitest -u`); `CHANGELOG.md` and `packages/cli/CHANGELOG.md` (`## Unreleased`); `docs/design.md` UI tickets paragraph.
- Rejected: keep each step's prose apart from its doc string and table — it regenerates 14 snapshot goldens and changes the snapshot shape to fix a rare `|` in prose.
- Rejected: the CLI prints a `ui-dir:` line — it changes the output of a command teams script against, to print folders `accord repos status` already prints.
- Layers and ports: core gate rules and tables (`gate/screen.ts`, `gate/ui-evidence.ts`, `gate/rules.ts`, `gate/floor.ts`); the core load parser and model (`load/verification.ts`, `model/snapshot.ts`); CLI text (`commands/audit.ts`); skill and agent text with its generated copies. No port is added or changed.
- Follows: the undeclared-name check in `gate/ui-evidence.ts`, the `READY_RULES` row shape, the `unread` field of `RepoRecordSlice`, and `QUOTED` in `screen.ts`.
- New pattern: none — each change extends an existing rule, table row, model field or text.
- Risks: a step whose prose holds a `|` and also carries a table loses the prose after the pipe; the rendered `verify.md` may cross its 5975-byte bound (shorten the phrase first); critic finding 1.1 (the owner-check dispatch had no folder) is answered by the new item 4 and the verifier sentence above, but no critic has re-read it, because the approach critique ends after one round, so it stays `unverified`.
- Test strategy: ac-1, ac-2, ac-4 at the core gate and loader layer through `gateReady` and `gateDone`; ac-3 at the rendered skill and agent text, including that the owner-check section gives the folder for a `ui_repo` ticket and that the verifier says what owner check mode does with and without a folder; ac-5 at the CLI with one sandbox run of `gate ready` and `audit`.
