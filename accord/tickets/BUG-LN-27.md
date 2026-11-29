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

  @ac-1
  Scenario: show prints the cap of the ticket's claim pin
    Given a lane M ticket whose claim commit holds accord pin 0.23.2 in accord/config.yml
    And the working tree's accord/config.yml pins 0.24.0 and sets no strictness.rounds.review
    When `accord show <id> --json` runs
    Then its review.cap is 5, the cap `accord round <id>` enforces for that ticket

  @ac-2
  Scenario: the dashboard's current ticket prints the cap of its claim pin
    Given the ticket of ac-1 is the ticket the checkout's branch claims
    When `accord dashboard --json` runs in that checkout
    Then its currentDetail.review.cap is 5

  @ac-3
  Scenario: a ticket claimed under the new rules and a team cap keep their caps
    Given a lane M ticket whose claim commit and working tree both pin 0.24.0
    When `accord show <id> --json` runs
    Then its review.cap is 3
    And with strictness.rounds.review set to "4" in the working tree it is 4 for this ticket and for the ticket of ac-1

  @ac-4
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
Option 1: HEAD, then the claimed branch, on the context. `gitClaimFacts` takes an optional rev, default `HEAD`, used for `claimCommitOf` and as the top of the `ruleset:` range. `withClaimPins` takes an optional tip and, when the HEAD read returns no fact (never after `{ error }`), reads at that tip, both reads sharing one default-ref read. The tip read also adds `<tip>:accord/config.yml` to the same `catBatch`, so it starts no extra git process. When the tip read gives the fact, the returned snapshot's `config.strictness.rounds.review` is set to that config's value as `loadConfig` reads it, or removed when the tip sets none or fails `loadConfig`. No other config key changes. A tip config that cannot be read makes the fact `{ error }`, as an unreadable claim-commit config does. The HEAD read keeps the checkout's config. The tip is the claim ref `loadClaimView` already picked (pushed over local, then the newest slice branch, then a progress ref that is ahead). `loadClaimView` returns its claim refs, `preflight` puts them on `CommandContext`, and the dashboard's `reloaded` keeps them. `detailJson` builds its detail from the snapshot `withClaimPins` returns, so `show --json` and the dashboard's `currentDetail` both read the claim pin and the claimed branch's team cap.
Impact:
- packages/cli/src/commands/show.ts:58-70 — `laneDetail` / `detailJson`: the claim read goes here; text `show`, `--approval`, `--short` and the JSON keys and order unchanged
- packages/cli/src/commands/dashboard.ts:25-35, 56-60, 94-97 — `reloaded` keeps the claim refs; `currentDetail` follows `detailJson`; text dashboard and key order unchanged
- packages/cli/src/load/claim-facts.ts:27, 33-36, 51-92, 69-72, 99-104 — `claimCommit` read at a given rev, the `ruleset:` range top, `gitClaimFacts`, the `catBatch` taking `<tip>:accord/config.yml` on a tip read, `withClaimPins` with an optional tip setting the tip's `strictness.rounds.review`; its answer to existing callers and `gitClaimFactsMany` (:206) unchanged
- packages/cli/src/load/research-facts.ts:53-65 — `claimCommitOf` already takes a rev
- packages/cli/src/load/fs.ts:236-330, 1593-1603, 1655, 1739, 1813 — `gitClaims` picks the claim ref; `loadClaimView` returns its claim refs (the narrow fallback the same shape); the claim view's overlay of record files only (:1680-1706) unchanged
- packages/cli/src/run.ts:71-97, 113, 148 — `CommandContext` and `preflight` carry the claim refs
- packages/core/src/load/config.ts:9-16 — `loadConfig` (exported at packages/core/src/index.ts:111, the parse at packages/core/src/load/snapshot.ts:121) reused unchanged on the tip's config text
- no change in core (packages/core/src/status/review.ts:58, packages/core/src/round/next.ts:96-104, packages/core/src/config/strictness.ts:45-52, packages/core/src/round/pin.ts:309-322, packages/core/src/status/show.ts:76-128)
- tests: packages/cli/test/pane-contract.test.ts:65-87 stays 3; packages/cli/test/helpers/repo.ts:220-237 (`claimedUnder`, `makeLegacyLaneRepo`); packages/cli/test/git-count.test.ts:86,484 count text forms only; packages/cli/test/narrow-oracle.test.ts:29,213,247 build contexts by hand
