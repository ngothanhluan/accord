---
id: "BUG-LN-27"                            # equals the file name: tickets/<id>.md
title: "Show the review round cap from the ticket's claim pin in the pane and dashboard"
type: "bug" # story | bug. An epic uses its own template
status: draft                              # draft | open | archived | dropped. Document lifecycle only; work status stays in the tracker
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
ruleset: "0.24.0"
approved_hash: "fnv1a64:9927d040d041934f"
ac_hash: "fnv1a64:461b4463607515e6"
verified_hash: "fnv1a64:461b4463607515e6"
verified_commit: "3df8745715a1a334b2e09c6d819a499e0717575c"
verified:
  - "ac-1"
  - "ac-2"
  - "ac-3"
  - "ac-4"
---

## Intent
<!-- At most five lines: why, for whom, how success is measured, and what this does not do. -->
Why: `accord show --json` and the `currentDetail` of `accord dashboard --json`, which the flightdeck pane draws as `review r<round>/<cap>`, take the review round cap from the working tree's pin, while `accord round`, `gate` and the fix-round hook take it from the ticket's claim pin; after an upgrade to 0.24.0 a lane M ticket claimed earlier shows a cap of 3 while accord enforces 5.
For whom: anyone who watches a ticket's review in the pane or the dashboard, mostly right after a release changes the cap rules.
Success: for every lane M ticket, the `review.cap` that `show --json` and `dashboard --json` print, in any checkout, equals the cap `accord round` enforces for it in the ticket's own checkout, team `strictness.rounds.review` included (D-01).
Not done here: no new output field, no approach or plan cap shown, no change to the cap rules or to `accord round`; a ticket with no claim commit on HEAD or on its claimed branch keeps today's fallback.
Expected size: 3 tasks

## Acceptance criteria
<!-- One fenced gherkin block; every scenario tagged @ac-n with a unique n; 2 to 5 scenarios.
A scenario that is not @ui also carries one @test:<id> tag naming the one test that proves it; `accord task-done` writes it from the plan's `(@ac-n)` marker, not by hand; it is outside the AC hash. -->
```gherkin
Feature: BUG-LN-27

  @ac-1 @test:packages/cli/test/claim-pin-cap.test.ts#ac-1-show-json-prints-the-review-cap-of-the-ticket-claim-pin
  Scenario: show prints the cap of the ticket's claim pin
    Given a lane M ticket whose claim commit holds accord pin 0.23.2 in accord/config.yml
    And the working tree's accord/config.yml pins 0.24.0 and sets no strictness.rounds.review
    When `accord show <id> --json` runs
    Then its review.cap is 5, the cap `accord round <id>` enforces for that ticket

  @ac-2 @test:packages/cli/test/claim-pin-cap.test.ts#ac-2-dashboard-json-prints-the-claim-pin-review-cap-as-the-current-detail
  Scenario: the dashboard's current ticket prints the cap of its claim pin
    Given the ticket of ac-1 is the ticket the checkout's branch claims
    When `accord dashboard --json` runs in that checkout
    Then its currentDetail.review.cap is 5

  @ac-3 @test:packages/cli/test/claim-pin-cap.test.ts#ac-3-a-claim-at-the-running-release-and-a-team-cap-keep-their-review-caps
  Scenario: a ticket claimed under the new rules and a team cap keep their caps
    Given a lane M ticket whose claim commit and working tree both pin 0.24.0
    When `accord show <id> --json` runs
    Then its review.cap is 3
    And with strictness.rounds.review set to "4" in the working tree it is 4 for this ticket and for the ticket of ac-1

  @ac-4 @test:packages/cli/test/claim-pin-cap.test.ts#ac-4-show-json-on-the-default-branch-reads-the-claim-at-the-claimed-branch-tip
  Scenario: show in a checkout that does not reach the claim reads it on the ticket's claimed branch
    Given the ticket of ac-1 whose claim commit is only on its claimed branch
    And a checkout of the default branch, pinned to 0.24.0, whose HEAD reaches no claim commit of that ticket
    When `accord show <id> --json` runs in that checkout
    Then its review.cap is 5, the cap `accord round <id>` enforces in the ticket's own checkout
```

## Vetoes
<!-- What the owner forbids, in the owner's own words, one item per line. -->

## Decisions
<!-- Settled answers, one per line: - D-01 <decision> — "<the owner's sentence>" -->
- D-01 When the checkout's HEAD reaches no claim commit of the ticket (the main checkout, or another ticket's worktree), `show <id> --json` reads the claim at the tip of the ticket's claimed branch, so the pane opened from main shows the cap the ticket's review runs under; `accord round` is not changed, so on main the two may differ — "B" (taken under the owner's instruction for this headless run: "take the recommended option (the first one, or the one the text recommends) and give the yes")

## Corrections
<!-- Every correction the owner makes, verbatim, appended and never edited. -->
- Discuss gray area 1 (which cap `show <id> --json`, and so the pane, prints when the checkout reaches no claim commit of the ticket): "B" — when HEAD reaches no claim commit, read the claim at the tip of the ticket's claimed branch; taken under the owner's instruction for this headless run, "take the recommended option (the first one, or the one the text recommends) and give the yes"; it changes the Intent's success line and adds ac-4

## Open questions
<!-- `- [ ]` items; Ready stays blocked while any is unchecked. -->

## Approach
<!-- About fifteen lines: the chosen option and why, rejected options and why, affected areas, risks, and which criterion is tested at which layer. -->
- Chosen: Option 1, HEAD then the claimed branch, on the context — `detailJson` (packages/cli/src/commands/show.ts) builds its detail from `withClaimPins`, which reads the claim at HEAD and, only when HEAD gives no claim fact (never after a git error), at the tip of the claim ref `loadClaimView` already picked (pushed over local, then the newest slice branch, then a progress ref that is ahead); that tip read also takes `<tip>:accord/config.yml` in the same `catBatch` and sets the snapshot's `strictness.rounds.review` from it, no other key. The claim refs ride on `CommandContext` from `preflight` and the dashboard's `reloaded`. Why: it is the lightest option that meets ac-1 to ac-4 and follows D-01 as written, its extra cost is flat in ticket count, and `accord round` is not changed.
- Rejected: Option 2, the same reads with the full claim ref on the core snapshot model — it changes the core model and its exported types for no criterion; taken only if the hand-built contexts of packages/cli/test/narrow-oracle.test.ts break under Option 1.
- Rejected: Option 3, the claim view's ref decides — reading only at the ref the view overlaid from changes D-01's trigger (an archived or dropped ticket keeps the fallback where D-01 reads the tip), so it needs the owner's word on D-01 first.
- Affected: packages/cli/src/commands/show.ts (`laneDetail` / `detailJson`), packages/cli/src/commands/dashboard.ts (`reloaded`, `currentDetail`), packages/cli/src/load/claim-facts.ts (`gitClaimFacts` at a rev, `withClaimPins` with an optional tip, the tip config in the `catBatch`), packages/cli/src/load/fs.ts (`loadClaimView` returns its claim refs, the narrow fallback the same shape), packages/cli/src/run.ts (`CommandContext`, `preflight`); `loadConfig` of packages/core/src/load/config.ts reused unchanged; no change in core, in text `show`, the text dashboard, the JSON keys and their order, `accord round`, `gitClaimFactsMany` or any other `withClaimPins` caller.
- Kept: a git error fails closed (no tip read, the new rules' cap); lanes S and R keep the legacy cap whatever the pin; with no claim on HEAD or on the claimed branch the working-tree fallback applies; a claimed-branch config that cannot be read makes the fact an error.
- Risk (approach finding 1.1, Should, unverified): the team cap could still come from the checkout where `show` runs rather than the claimed branch, so the pane on main shows main's `strictness.rounds.review` for a branch that has not merged main; the revision above reads it from the tip's config, but no critic round was left to check that fix.
- Risk: on main, `show --json` starts up to 7 git processes, one above the discuss estimate of 6; the count is the same at 1 and 20 tickets, and packages/cli/test/git-count.test.ts counts the text forms only.
- Risk: on main, a re-claimed ticket shows its older claim's cap, as D-01 prescribes; an uncommitted team-cap edit in the ticket's worktree is seen on main only once committed and pushed.
- Risk: packages/cli/src/run.ts is listed under `sensitive: interface:` in accord/config.yml; `CommandContext` gains an internal field the bin does not export, and no command's arguments or output keys change.
- Risk: hand-built contexts in packages/cli/test/narrow-oracle.test.ts lack the claim refs; Option 2 is the fallback if they break.
- Tests: one new CLI test file modelled on packages/cli/test/pane-contract.test.ts, on `makeLegacyLaneRepo` / `claimedUnder` (claim pin 0.23.2, working tree 0.24.0, no `ruleset:` on the ticket, a review.md with one round), each also checking the cap `accord round <id>` prints; ac-1 `show --json` expects 5; ac-2 `dashboard --json --no-fetch` on the claimed branch expects `currentDetail.review.cap` 5; ac-3 expects 3 for a claim at 0.24.0 and 4 for both tickets with `strictness.rounds.review: "4"`; ac-4 puts the claim only on the claimed branch, runs `show --json` on the default branch and expects 5; a `risk:complex-branching` test covers finding 1.1 (main sets "4", the claimed branch sets none, `show --json` on main prints 5).
