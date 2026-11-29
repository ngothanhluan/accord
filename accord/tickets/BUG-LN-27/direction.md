# Direction: BUG-LN-27

Inputs read: the ticket (Intent, ac-1..ac-4, D-01, the Correction), scout.md, discuss.md, planner-input.md (Rejected: none), and the code below at HEAD 8ec75a1c.

## Impact list

What the change must reach:
- `packages/cli/src/commands/show.ts:69-70`: `detailJson` builds the `show --json` object from `laneDetail(ctx, id)` (`:58-63`), which calls `ticketDetail(ctx.snapshot, ...)` with no claim fact. This is where the claim read goes (discuss Ruling). Must not change: text `show` (`:119-122`), which still starts no extra git process; `--approval` and `--short` (`:89-114`); every JSON key and its order.
- `packages/cli/src/commands/dashboard.ts:56-60`: `currentDetail` calls `detailJson(whole, id)`, so ac-2 follows `show` with no change of its own. `reloaded` (`:25-35`) builds a new `CommandContext`. Under Options 1 and 3 it must also carry the claim refs: it is used after a fetch moves a ref (`:77`) and for a ticket read for its frontmatter only (`:59`). Must not change: the text dashboard, and the order of `current`, `currentDetail` and `offline` (`:94-97`).
- `packages/cli/src/load/claim-facts.ts:27`: `claimCommit` hard-codes `'HEAD'` as the rev of `claimCommitOf`.
- `packages/cli/src/load/claim-facts.ts:33-36`: `commitsWritingRuleset` reads `claim..HEAD`. A read at a branch tip must use `claim..<tip>`.
- `packages/cli/src/load/claim-facts.ts:51-92`: `gitClaimFacts`, whose `{ error }` on any git failure is the fail-closed answer (discuss Ruling). Must not change: its answer for every existing caller, which reads at HEAD.
- `packages/cli/src/load/claim-facts.ts:69-72`: the `catBatch` of `gitClaimFacts`. Under Option 1 (revision 1.1) a read at a tip adds `<tip>:accord/config.yml` to this batch, so the tip's team cap costs no extra git process.
- `packages/core/src/round/next.ts:103-104`: `capRulesOf` lays `resolveStrictness(snapshot.config).rounds.review` over the rules the pin picked. `packages/core/src/config/strictness.ts:45-52`: only `strictness.rounds.<kind>` feeds a round cap; no profile preset carries one (`:31-34`). So the team review cap is `snapshot.config.strictness.rounds.review` alone, and core needs no change once `show` hands it a snapshot whose config carries the tip's value.
- `packages/core/src/load/config.ts:9-16`: `loadConfig`, exported (`packages/core/src/index.ts:111`), is how the snapshot reads the working tree's config (`packages/core/src/load/snapshot.ts:121`) and so how `accord round` in the ticket's own checkout reads it (`packages/cli/src/commands/round.ts:70`, through `ctx.snapshot`); an invalid config gives `config: undefined`, which means no team cap. `packages/cli/src/commands/worktree.ts:452` already reads `<ref>:accord/config.yml` through it. It is reused unchanged on the tip's text.
- `packages/cli/src/load/fs.ts:1680-1706`: the claim view overlays only the ticket's record files from its claim ref; `accord/config.yml` stays the checkout's. Must not change.
- `packages/cli/src/load/claim-facts.ts:99-104`: `withClaimPins`. It reads every lane ticket, S and R included (discuss Ruling), and returns early with no git process when there is no lane or no `snapshot.git` (`:101`). It has about 20 callers, listed in scout.md fact 2 (round.ts:50,52,70, gate.ts:91,103,133, hook.ts:481 and others). All of them must keep their behaviour.
- `packages/cli/src/load/claim-facts.ts:206`: `gitClaimFactsMany` is the oracle-checked batched form. It stays untouched.
- `packages/cli/src/load/research-facts.ts:53-65`: `claimCommitOf(root, id, ref, rev, config)` already takes a `rev`, and lane R uses it at a claimed branch's tip (`packages/cli/src/load/fs.ts:1794-1804`). It is reused unchanged.
- `packages/cli/src/load/fs.ts:236-330`: `gitClaims` picks each claimed ticket's ref `refs[id]`: a pushed ref over a local one, then its newest slice branch (`:315-318`), then the progress ref when that ref is ahead (`:320-327`). The claim view overlays the ticket's records from that same ref (`:1650`, `:1657`). The snapshot keeps only the short branch name `claimBranches` (`:1493`, `packages/core/src/model/snapshot.ts:33`), which does not resolve for a ref that exists only on a remote. So the full ref has to be carried out of the load.
- `packages/cli/src/load/fs.ts:1593-1596`, `:1603`, `:1655`, `:1813`: `loadClaimView` has `claimRefs` in scope (`:1603`) and two return points (`:1655`, `:1813`). The narrow load (`only`) still reads the claim list whole (doc at `:1588`), and the narrow fallback at `:1739` returns the full call's shape. The other callers ignore an extra return field: `packages/cli/src/load/audit-hygiene.ts:681`, plus `dropped-parse-oracle.test.ts:70`, `git-count.test.ts:435`, `load-shared-oracle.test.ts:37`, `narrow-oracle.test.ts:194` and `narrow-report-oracle.test.ts:35`, all in `packages/cli/test/`.
- `packages/cli/src/run.ts:71-97`, `:113`, `:148`: `CommandContext` and `preflight`. `show` runs `preflight(opts, 'claims', { only: id })` (`:722`), and `dashboard` runs `'claims'` with `picture: 'repository'` (`:682`).
- No change in core:
  - `packages/core/src/status/review.ts:58`: `cap: capRulesOf(snapshot, id, 'review').cap`.
  - `packages/core/src/round/next.ts:96-104`: the team `strictness.rounds.review` replaces the cap whatever the pin (ac-3, second half).
  - `packages/core/src/round/pin.ts:309-322`: `claimPinBefore` reads a fact's `ruleset` first, then `pin`/`basePin`, and falls back to the working-tree pin with no fact.
  - `packages/core/src/status/show.ts:76-128`: `ticketDetail` reads whatever snapshot it is given.
- Tests:
  - `packages/cli/test/pane-contract.test.ts:65-87` asserts `review r1/3`. Its claim commit holds the running pin, so 3 must stay.
  - `packages/cli/test/helpers/repo.ts:220-237`: `claimedUnder` and `makeLegacyLaneRepo` are the fixture the discuss Ruling names. The claim commit pins 0.23.2 and the working tree keeps the running pin.
  - `packages/cli/test/git-count.test.ts:86,484` count only the text forms of `show` and `dashboard`, so they stay as they are.
  - `packages/cli/test/narrow-oracle.test.ts:29,213,247` build a reference `CommandContext` by hand from a snapshot alone (see the Option 1 risk).
  - `packages/cli/test/__golden__/st-ln-63/goldens.json` has no `"cap"` or `"review"` key (scout.md).
- Config and exports: no config key changes, no core export changes under Options 1 and 3, and no JSON field changes (Intent: "no new output field").

## Options

### Option 1: HEAD, then the claimed branch, on the context (Recommended)

What it does:
- `gitClaimFacts` gains an optional rev (default `HEAD`). It is used as the rev of `claimCommitOf` and as the top of the `ruleset:` range.
- `withClaimPins` gains an optional tip. When the read at HEAD finds no claim commit (`undefined`, never `{ error }`) and a tip is given, it reads the claim at that tip, and both reads share one default-ref read.
- Revision 1.1: the read at the tip also takes `<tip>:accord/config.yml` in the same `catBatch` (no extra git process). When the tip read gives the claim fact, the snapshot `withClaimPins` returns has `config.strictness.rounds.review` set to that config's value as `loadConfig` reads it, and removed when the tip's config sets none or fails `loadConfig`; nothing else of `config` changes. A tip config that cannot be read makes the fact `{ error }`, as an unreadable claim-commit config does (`claim-facts.ts:72`). The read at HEAD keeps the checkout's config. `gitClaimFacts`'s answer to its existing callers, which pass no tip, is unchanged.
- `loadClaimView` returns the claim refs it already holds. `preflight` puts them on `CommandContext`, and `dashboard`'s `reloaded` keeps them.
- `detailJson` builds its detail from `withClaimPins(ctx.root, ctx.snapshot, id, tip of id)`.

Cost:
- Code: about 32 lines in claim-facts.ts (7 of them for the tip's team cap), about 10 in fs.ts, run.ts and dashboard.ts together, and about 3 in show.ts.
- Tests: one new CLI test file.
- Git processes per JSON command, the same at 1 and 20 tickets:
  - In the ticket's own checkout: 5, as `accord round` starts.
  - Where HEAD reaches no claim (main, or another ticket's worktree): up to 7. That is 3 for the HEAD miss and 4 for the tip read; the tip's config rides in the tip read's batch.
  - With no claim anywhere: 2 to 3.
  - Text forms: 0 more.

Risk:
- The main-checkout case costs 7 git processes, one above the "2 to 6" that the discuss git-cost Ruling estimated.
- A re-claimed ticket (an older claim already merged into main, a new claim on its branch) reads the older claim on main, because HEAD reaches it. D-01 prescribes that, but it differs from the cap the ticket's own checkout enforces.
- The tip's team cap is the committed `accord/config.yml` at the ref the claim view picked. An uncommitted `strictness.rounds.review` edit in the ticket's own worktree, or a local branch ahead of its pushed ref, is not seen from main; `accord round` there reads the working tree.
- A hand-built context (`narrow-oracle.test.ts:29`) lacks the refs. Such an oracle disagrees only when a fixture shows, from a checkout that does not reach the claim, a ticket that has a review record and an older claim pin.

Serves @ac-1, @ac-2, @ac-3, @ac-4 and D-01. The tip fallback is the only layer beyond a plain `withClaimPins` call, and @ac-4 and D-01 require it. A HEAD-only read fails ac-4. The tip's team cap (revision 1.1) is required by the Intent's success line ("in any checkout, equals the cap `accord round` enforces for it in the ticket's own checkout, team `strictness.rounds.review` included"): without it, main's team cap would replace the branch's.

### Option 2: HEAD, then the claimed branch, with the ref on the snapshot

What it does: the same reads as Option 1, but the full claim ref goes on `SnapshotInput` and `RepoSnapshot` beside `claimBranches`: `packages/core/src/model/snapshot.ts:33,523`, carried through at `packages/core/src/load/snapshot.ts:259` and set at `packages/cli/src/load/fs.ts:1493`. Every context built from a snapshot, the hand-built oracle contexts included, then carries the ref, and `reloaded` needs no change.

Cost: Option 1's reads plus a change to the core model and its exported types (about 6 more lines across core and fs.ts).

Risk:
- The snapshot input gains a field. The load oracles (`packages/cli/test/load-shared-oracle.test.ts`, `narrow-report-oracle.test.ts`) and any golden that serializes the input or snapshot may need an update. Not checked.

Climbs only for the constraint that the existing narrow-oracle regression tests keep passing (`narrow-oracle.test.ts:213,247`). Take it only if those tests fail under Option 1. It serves no criterion that Option 1 does not.

### Option 3: the claim view's own ref decides

What it does: for a ticket that the claim view overlaid from its claim ref (`fs.ts:1650`: not the checkout's own ticket, its ref not merged into HEAD, not archived or dropped), the claim is read only at that ref. Every other ticket is read at HEAD. The cap and the `review.md` that `show` prints then come from the same ref.

Cost: the same code as Option 1, with one read instead of two. It needs at most 5 git processes everywhere, which fits the discuss Ruling's 2 to 6.

Risk:
- Its trigger is not D-01's ("when the checkout's HEAD reaches no claim commit").
- An archived or dropped ticket whose HEAD reaches no claim keeps the working-tree fallback, where D-01 reads the tip.
- A re-claimed ticket reads its newest claim. That matches the Intent's success line, but not D-01's wording.
- It needs the owner's word on D-01 before it can be taken, so a plan built on it without that word would contradict D-01.

Serves @ac-1 to @ac-4, the discuss git-cost Ruling, and the Intent success line in the re-claim edge.

Recommended: Option 1. It is the lightest option that meets every criterion and follows D-01 as written, and its extra cost (one process above the Ruling's estimate, only where HEAD misses the claim) stays flat in ticket count.

## Rejected lines

The planner input's `## Rejected` lists none. No option matches a rejected line.

## Discuss Rulings and D-01, as each option keeps them

- Where the claim read goes: inside `detailJson`. All three options keep it there, so text `show` and `laneDetail` are unchanged.
- Fail closed on a git error: `{ error }` stops the read, no tip read follows it, and the new rules' cap applies. Kept by all three, with no new stderr line.
- Lane S and lane R tickets: read as `accord round` reads them, and their cap stays `LEGACY_CAP` (`pin.ts:212-213`, `next.ts:99`). Kept by all three.
- Git-process cost: Options 1 and 2 reach 7 in the main-checkout case, one above the Ruling's "2 to 6". Option 3 stays within it. The count is flat at 1 and at 20 tickets in all three.
- Test strategy: CLI tests in one new file modelled on `packages/cli/test/pane-contract.test.ts`. The fixture is `makeLegacyLaneRepo` / `claimedUnder` (claim pin 0.23.2, working tree 0.24.0, no `ruleset:` on the ticket, a `review.md` with one round).
  - ac-1, ac-3 and ac-4: `show <id> --json`.
  - ac-2: `dashboard --json --no-fetch` on `t/T-1`.
  - ac-4: the claim sits on `t/T-1` only, with the checkout on the default branch, and `accord round` runs back on `t/T-1`.
  - Each test also checks that `accord round <id>` prints a cap equal to `review.cap`.
  - ac-3's team cap of 4 is set in the working tree of a checkout whose HEAD reaches the claim, so it is the HEAD read and the checkout's config. The revision 1.1 case (main sets `strictness.rounds.review: "4"`, the claimed branch sets none: `show --json` on main prints 5, `accord round` on the branch enforces 5) maps no scenario, so it is a `risk:complex-branching` test in the same file.
- D-01: Options 1 and 2 implement it as written: HEAD first, then the tip of the ticket's claimed branch (the ref the claim view reads its records from), with `accord round` unchanged. Option 3 changes its trigger.

## Failure scenarios

Not required: the ticket touches no auth, money, migration or data deletion.

## Rulings

- Ruling: the claimed branch's tip is the full ref `gitClaims` picked (`fs.ts:311-327`: pushed over local, then the newest slice branch, then a progress ref that is ahead), the same ref the claim view reads the ticket's records from — the short `claimBranches` name does not resolve for a ref that exists only on a remote — cost if wrong: a slice or progress ref whose history lacks the claim gives the working-tree fallback.
- Ruling: the tip read runs only when the read at HEAD returns no claim fact, never after `{ error }` — fail closed as `accord round` does — cost if wrong: a git error on main shows cap 3 for a legacy ticket.
- Ruling (revision 1.1): with a tip read, only `strictness.rounds.review` is taken from the tip's committed `accord/config.yml`, parsed by `loadConfig` as the snapshot parses the working tree's; every other config key stays the checkout's — only that key feeds the review cap (`strictness.ts:45-52`, `next.ts:103-104`) and the Intent adds no other output — cost if wrong: an uncommitted team-cap edit in the ticket's worktree shows on main only once committed and pushed.
- Ruling (revision 1.1): a tip config that cannot be read makes the fact `{ error }` (new rules, checkout's team cap), as an unreadable claim-commit config does — fail closed, one rule for both blobs — cost if wrong: a blobless clone shows cap 3 for a legacy ticket on main.

## Round 1 answers

- 1.1 fixed: when the tip read gives the claim fact, the same `catBatch` reads `<tip>:accord/config.yml` and the snapshot `detailJson` reads carries that config's `strictness.rounds.review` (or none), so the finding's case prints 5 on main, as `accord round` enforces on `t/X`. Confirmed at `claim-facts.ts:69-72` (the batch), `next.ts:103-104` (the cap seam reads `snapshot.config`), `strictness.ts:45-52` (only `strictness.rounds` sets a cap), `config.ts:9-16` and `snapshot.ts:121` (the same parse). No criterion, Decision or public interface changes; core is unchanged.

Skipped and not checked: I ran no command or test. I did not read `catFileBatch`, `roundText`'s exact `Round:` line, the narrow-oracle fixtures' claim pins, or whether `statusRows`/`progressOf` read `claimPins` (the lint path does not). Risk: the Option 1 oracle mismatch above, and 7 git processes on main against the Ruling's estimate of 6.
