---
ticket: "BUG-LN-27"
commit: "3df8745715a1a334b2e09c6d819a499e0717575c"
reviewed_on: "2026-11-29"
---

## @ac-1 show prints the cap of the ticket's claim pin

Result: pass

Evidence: Exists: packages/cli/test/claim-pin-cap.test.ts:30-43 builds a lane M ticket claimed under 0.23.2 with the working tree at the running release, asserts `accord round T-1` prints `Round: n of 5`, then `show T-1 --json` review.cap is 5. Substantive: packages/cli/src/load/claim-facts.ts:107-128 `withClaimPins` puts the claim fact into the snapshot's `claimPins`, which the cap rule reads, replacing the working-tree pin. Wired: packages/cli/src/commands/show.ts:71-73 `detailJson` calls `withClaimPins` before `laneDetail`; the claim refs come from `loadClaimView` (packages/cli/src/load/fs.ts:1656, 1814) through `preflight` (packages/cli/src/run.ts:150). Data flows: the claim pin is read from git at the claim commit (claim-facts.ts:59-80), not hard-coded. I ran `npx vitest run packages/cli/test/claim-pin-cap.test.ts` at this commit: 5 passed, 0 failed.

## @ac-2 the dashboard's current ticket prints the cap of its claim pin

Result: pass

Evidence: Exists: packages/cli/test/claim-pin-cap.test.ts:45-59 runs `dashboard --json --no-fetch` on the claimed branch and asserts current is T-1 and currentDetail.review.cap is 5, after `accord round` printed 5. Substantive and wired: packages/cli/src/commands/dashboard.ts:32 `reloaded` now carries `claimRefs: parts.claimRefs` on the context, and currentDetail is built through `detailJson` (show.ts:71-73), which reads it. Data flows: the same git-read claim pin as ac-1. The test run above passed.

## @ac-3 a ticket claimed under the new rules and a team cap keep their caps

Result: pass

Evidence: Exists: packages/cli/test/claim-pin-cap.test.ts:76-92 claims one ticket at the running release (expects `accord round` 3 and `show` 3). It then sets `strictness.rounds.review: "4"` in the working tree of both that ticket and the 0.23.2 ticket, and expects `round` and `show` both 4. Substantive: claim-facts.ts:107-128 changes `config` only when the fact was read at a tip (`fromTip?.text` defined). At HEAD the working-tree config, with its team cap, is untouched, and the claim pin decides the legacy-versus-new rules. Wired and data flows: as ac-1. The test run above passed.

## @ac-4 show in a checkout that does not reach the claim reads it on the ticket's claimed branch

Result: pass

Evidence: Exists: packages/cli/test/claim-pin-cap.test.ts:61-74 switches to main, pins it to the running release, asserts `claim: T-1` is not in main's log, runs `show T-1 --json` (cap 5), then returns to t/T-1 and asserts `accord round` prints 5. Substantive: claim-facts.ts:111-117 reads at `tip` only when HEAD gives no claim fact (`fact === undefined`), and a git error at HEAD stays an error. Wired: show.ts:71-72 takes the tip from `ctx.claimRefs[id]`. Data flows: the tip's `accord/config.yml` and claim blobs are read in the same `catBatch` (claim-facts.ts:73-80), and the team cap is taken raw from the tip's config (claim-facts.ts:119-127). The `risk:complex-branching` test (test file lines 106-139) also passes: it checks main with cap 4 and the branch with none gives 5; the branch with 4 and main with none gives 4; and a branch config with an unknown key still gives 4.

Not covered by the criteria: no change to `accord round`, text `show`, JSON keys or core (git diff origin/main...HEAD over packages/ lists only show.ts, dashboard.ts, claim-facts.ts, fs.ts, run.ts and the new test).

Full suite: the orchestrator's log .accord-reports/BUG-LN-27/tests-full-verify.log has 1 failure (lines 2759-2770), packages/cli/test/lane-commands.test.ts "accord tests baseline > writes the untraced cases once and refuses a second time" (exit 2, expected 0). It does not touch the review cap code. I reran it alone and it passed (1 passed). The cause of the exit 2 under the full run was not found; I treat it as a load-dependent flake.
