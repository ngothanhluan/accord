skipped: the second scout reply still failed accord scout check on 3 ambiguous bare-name citations (gate.ts, record.ts, show.ts); in this headless live check the owner's standing instruction is "take the recommended option ... and give the yes", taken as accepting the report as it is

## Files
- `packages/cli/src/commands/show.ts` — `detailJson` builds the JSON from `ctx.snapshot` with no claim facts, `packages/cli/src/commands/show.ts:69`
- `packages/cli/src/commands/dashboard.ts` — `currentDetail` calls `detailJson`, `packages/cli/src/commands/dashboard.ts:60`
- `packages/core/src/status/review.ts` — `reviewSummary` computes `cap`, `packages/core/src/status/review.ts:58`
- `packages/cli/src/load/claim-facts.ts` — defines `withClaimPins` and `gitClaimFacts`, `packages/cli/src/load/claim-facts.ts:99`
- `packages/core/test/review-summary.test.ts` — observes the cap
- `packages/cli/test/pane-contract.test.ts` — observes the cap
- `packages/cli/test/git-count.test.ts` — observes the git count

## Absent
| Claim | Pattern | Folders | Allowed hits |
|---|---|---|---|
| show.ts, dashboard.ts and run.ts never mention withClaimPins | `withClaimPins` | `packages/cli/src/commands/show.ts`, `packages/cli/src/commands/dashboard.ts`, `packages/cli/src/run.ts` | none |
| show.ts and render/ never call capRulesOf | `capRulesOf` | `packages/cli/src/commands/show.ts`, `packages/cli/src/render/` | none |
| goldens.json has no `"cap"` or `"review"` key | `"cap"\|"review"` | `packages/cli/test/__golden__/st-ln-63/` | none |

## Facts
1. Where show and dashboard compute the cap
   - `reviewSummary` sets `cap: capRulesOf(snapshot, id, 'review').cap`, `packages/core/src/status/review.ts:58`. `ticketDetail` spreads it into the `review` key, `packages/core/src/status/show.ts:105,124`.
   - `detailJson` serves `show --json` (`packages/cli/src/commands/show.ts:116`) and the `currentDetail` of `dashboard --json` (`packages/cli/src/commands/dashboard.ts:60`).
   - The `## Absent` search found no `withClaimPins` in show.ts, dashboard.ts or run.ts, so `snapshot.claimPins` is unset there. `claimPinBefore` then uses the working-tree pin, `packages/core/src/round/pin.ts:320-321`. A finished ticket with `verified_commit` and `verified_hash` uses its own frontmatter `ruleset:`, `packages/core/src/round/pin.ts:316-319`.
2. Where the claim pin is used
   - `capRulesOf` is at `packages/core/src/round/next.ts:96`. Its approach and plan branches are at `packages/core/src/round/next.ts:101-102` and use `APPROACH_CAP_FROM` and `PLAN_CAP_FROM` (`packages/core/src/round/pin.ts:52,66`) and `CRITIC_ONCE_FROM` (`packages/core/src/round/pin.ts:207`). Show and dashboard do not print these caps.
   - `withClaimPins` is called from `packages/cli/src/commands/approval-blockers.ts:17`, `brief.ts:257,315`, `gate.ts:91,103,133`, `hook.ts:481`, `record.ts:140,423,484,501`, `review-package.ts:305`, `round.ts:50,52,70`, `task-done.ts:207` and `task-tree.ts:257`, all under `packages/cli/src/commands/`.
   - The comment at `packages/cli/src/commands/hook.ts:480` says a ticket claimed before 0.24.0 keeps its five rounds.
3. Rules that differ by pin
   - Review: `REVIEW_BUDGET_FROM = '0.24.0'`, `packages/core/src/round/pin.ts:216`. `REVIEW_BUDGET` is at `packages/core/src/round/next.ts:86` and `LEGACY_CAP` at `:56`. A team `strictness.rounds.review` overrides the cap, `packages/core/src/round/next.ts:103-104`. Lanes S and R keep `LEGACY_CAP`, `packages/core/src/round/pin.ts:212-213`.
   - Mismatch case: a lane M ticket claimed under 0.23.x with the working tree at 0.24.0. `accord round` reads the claim pin and gets cap 5. `show --json` and `dashboard --json` use the working-tree pin and get cap 3.
4. Tests and goldens
   - `packages/core/test/review-summary.test.ts:12-38` asserts `cap` equals `capRulesOf(...).cap`, and 3 under a team cap of "3".
   - `packages/cli/test/pane-contract.test.ts:65-87` runs `show --json` and asserts the heading `review r1/3`.
   - `packages/core/test/review-budget.test.ts:47-59` tests `capRulesOf` per claim pin.
   - `packages/cli/test/__golden__/st-ln-63/goldens.json` has no `"cap"` or `"review"` key, because the search logged in `## Absent` found none. The word `cap` appears 6 times and `"review` as a string prefix 18 times at lines 9–179. I did not read those lines.
5. Cost of one `withClaimPins` call
   - It returns early with no git process when the ticket has no lane or the snapshot has no git, `packages/cli/src/load/claim-facts.ts:101`.
   - `defaultRefOf` (`packages/cli/src/load/fs.ts:735`) runs one `git for-each-ref` through `defaultRefs`, `packages/cli/src/load/fs.ts:758`.
   - `claimCommitOf` (`packages/cli/src/load/research-facts.ts:53`) runs `claimsOf`, one `git log` (`:31`), at `:61`. It skips it when `ref === rev`; `rev` is `'HEAD'`, so that needs a default ref named HEAD. It runs a second `claimsOf` at `:63` only when the first finds no claim and a ref exists.
   - `git merge-base` runs once when a ref exists, `packages/cli/src/load/claim-facts.ts:60`. One `git log -G^ruleset:` runs at `:36`. One `catBatch` runs at `:71`; I did not read `catFileBatch`, but its doc says `git cat-file --batch`, `packages/cli/src/load/fs.ts:1863`.
   - With a claim and a ref, that is 5 git processes (6 when the first `claimsOf` finds no claim and a second runs). With no ref it is 3: `for-each-ref`, one `claimsOf`, `log -G`, plus one `catBatch`, so 4. With no claim commit it stops at `packages/cli/src/load/claim-facts.ts:55` after 2 processes (3 if a second `claimsOf` runs).
   - `packages/cli/test/git-count.test.ts:461-499` asserts `show` and `dashboard` start no more git processes with 20 tickets than with 1, listing them at `:86` and `:484`.
   - `gitClaimFactsMany`, `packages/cli/src/load/claim-facts.ts:206`, is the batched form.

Not checked: the body of `catFileBatch`, the 6 `cap` hits and 18 `"review` hits in goldens.json, `packages/core/src/generated/panel.ts`, and the `show.ts:17-46` and `ReviewSummary` line numbers I carried over from the earlier reply. No tests run.

## New files
