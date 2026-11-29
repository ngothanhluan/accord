---
baseline: 800e826900e749e94f17933c4f8617de3e0384c0
plan_hash: "fnv1a64:5202570717568cd8"
---

Review mode `outcome`: one branch, no slices (about 60 lines of code and 250 of tests, under `review.slice_lines`).
Every task below can be finished from its own section, this preamble, the ticket (its `## Approach`, D-01 and the
Correction) and its ledger. The approach is Option 1: HEAD, then the claimed branch, on the context.

Order. Task 1 writes the failing reproduction: `show --json` and `dashboard --json` print a review cap of 3 for a
lane M ticket claimed under 0.23.2, where `accord round` enforces 5 (@ac-1, @ac-2, @ac-4). Task 2 is the wiring:
the claim read at HEAD, then at the tip of the ticket's claim ref, carried on the command context into
`detailJson`, and the ac-3 test that the new rules and a team cap keep their caps. Task 3 takes the team cap
`strictness.rounds.review` from the claimed branch's committed config when the claim is read at its tip
(approach finding 1.1).

Rules for every task:
- Test ids. Every test this plan adds is a top-level `it(...)` with no `describe` around it, in
  `packages/cli/test/claim-pin-cap.test.ts`. A report id is the file path from the repository root, `#`, then the
  title with each whitespace run turned into `-`. No title holds `@`, a comma or an apostrophe. Each test passes
  `120_000` as the third argument of `it`, as `packages/cli/test/pane-contract.test.ts` does.
- Fixtures. Every sandbox is built with `reviewed(<pin>, [{ lines: [should(1)] }])` of
  `packages/cli/test/helpers/review-budget.ts:76`: a base commit on `main` pinned `<pin>`, the branch `t/T-1` with
  an empty `claim: T-1` commit, then the running release's `CONFIG` committed back, one code commit and a version 2
  `review.md` of one round; the ticket (`laneTicket('T-1')`) has no `ruleset:` line, and the checkout is left on
  `t/T-1`. This is the shape the Approach's Tests line names (claim pin 0.23.2, working tree at the running release,
  no `ruleset:`, a review record of one round). `claimedUnder` is not used on a branch: `pinBefore`
  (`packages/core/src/round/pin.ts:288-291`) gives the new rules to a claim pin below its merge base's pin, so the
  merge base on `main` must pin 0.23.2 too, as `claimedRepo` (`review-budget.ts:21-37`) makes it.
- "The cap `accord round` enforces" is read from `accord round T-1` run in the `t/T-1` checkout: it exits 0 and
  its first line is `Round: <n> of <cap>` (`packages/core/src/round/next.ts:870`). If that one-round record does
  not get a `Round:` line, the round is written `No findings` instead (`reviewed(<pin>, [{ lines: [] }])`); the
  test then reads the cap from the same line.
- A test that needs `main` at the running release with a claim it cannot reach switches to `main`, writes
  `accord/config.yml` (the `CONFIG` of `test/helpers/lane.ts`, with any `strictness:` block the test names) and
  commits it with `commitMsg` (`packages/cli/test/helpers/repo.ts:163`), so the pin check passes on `main` and
  `main` holds no `claim: T-1` commit. A team cap is written `strictness:\n  rounds:\n    review: "4"\n` after
  `CONFIG`, as `packages/cli/test/helpers/narrow-fixture.ts:77` writes one.
- Commits in tests use `commitMsg`, never `-m` (`accord/product/conventions.md:6`); the sandbox's identity and
  signing come from `claimedRepo`. Every git read the code adds passes `-c log.showSignature=false
  --no-show-signature` for `git log` and a 64 MiB `maxBuffer` (`accord/product/conventions.md:8`); pathspecs carry
  `:(literal)`.
- Run `npm run build` before the CLI tests; on Windows set `ACCORD_BASH` to Git Bash
  (`accord/product/conventions.md:16`). End every task with `npm run lint` and `npm run typecheck`, then the test
  command the brief prints. `packages/cli/test/git-count.test.ts`, `packages/cli/test/narrow-oracle.test.ts` and
  `packages/cli/test/pane-contract.test.ts` run at wave end and in CI, never on a task's `verify:` line.
- Nothing changes in `packages/core/`, in text `show`, `show --approval`, `show --approval --short`, the text
  dashboard, any JSON key or its order, `accord round`, or `gitClaimFactsMany`.

## Task 1: Failing tests for the claim pin review cap in show and dashboard json

covers: @ac-1, @ac-2, @ac-4, D-01
files: packages/cli/test/claim-pin-cap.test.ts (new, like packages/cli/test/pane-contract.test.ts)
verify: packages/cli/test/claim-pin-cap.test.ts#ac-1-show-json-prints-the-review-cap-of-the-ticket-claim-pin (@ac-1), packages/cli/test/claim-pin-cap.test.ts#ac-2-dashboard-json-prints-the-claim-pin-review-cap-as-the-current-detail (@ac-2), packages/cli/test/claim-pin-cap.test.ts#ac-4-show-json-on-the-default-branch-reads-the-claim-at-the-claimed-branch-tip (@ac-4)
after: none

manual: @ac-3 — ac-3 already holds at the baseline: `show --json` reads the working-tree pin and the working-tree team cap, so a claim at the running release prints 3 and a team cap of "4" prints 4 for both tickets, and no ac-3 test can fail first; Task 2 writes and maps it

The bug's reproduction. This task writes tests only and changes no source file; each mapped test must fail by an
assertion on the cap (3 printed where 5 is expected), never by a setup error, so every precondition it checks
passes at the baseline.

Consumes: `reviewed`, `should` (`packages/cli/test/helpers/review-budget.ts:15,76`), `run`, `gitRun`, `commitMsg`,
`writeFiles`, `cleanup` (`packages/cli/test/helpers/repo.ts`), `CONFIG` (`test/helpers/lane.ts:37`).
Produces: the new file with three tests, read by Tasks 2 and 3, which add one test each to it.

Tests, written first, each in a sandbox of its own and cleaned up in `finally`:
- `ac-1 show json prints the review cap of the ticket claim pin`: `reviewed('0.23.2', ...)`, checkout on `t/T-1`
  (HEAD reaches the claim). `accord round T-1` exits 0 with cap 5. `accord show T-1 --json` exits 0 and its
  `review.cap` is 5.
- `ac-2 dashboard json prints the claim pin review cap as the current detail`: the ac-1 sandbox shape, on `t/T-1`.
  `accord dashboard --json --no-fetch` exits 0, its `current` is `T-1`, and `currentDetail.review.cap` is 5; the
  `accord round T-1` cap is 5 too.
- `ac-4 show json on the default branch reads the claim at the claimed branch tip`: `reviewed('0.23.2', ...)`, then
  `main` moved to the running release as the preamble says (no `strictness:` block). Precondition: the subjects of
  `git log main` (read with `-c log.showSignature=false --no-show-signature`) hold no `claim: T-1`. On `main`,
  `accord show T-1 --json` exits 0 and its `review.cap` is 5. Then the test switches to `t/T-1`, and
  `accord round T-1` there exits 0 with cap 5, the cap the ticket's own checkout enforces (D-01).

Each test also checks that `review` is present in the JSON, so a missing record cannot pass as a wrong cap.

## Task 2: Read the claim at HEAD, then at the claimed branch tip, into the json detail

covers: @ac-1, @ac-2, @ac-3, @ac-4, D-01
files: packages/cli/src/load/claim-facts.ts, packages/cli/src/load/fs.ts, packages/cli/src/run.ts, packages/cli/src/commands/dashboard.ts, packages/cli/src/commands/show.ts, packages/cli/test/claim-pin-cap.test.ts (new, like packages/cli/test/pane-contract.test.ts)
verify: packages/cli/test/claim-pin-cap.test.ts#ac-3-a-claim-at-the-running-release-and-a-team-cap-keep-their-review-caps (@ac-3), packages/cli/test/claim-pin-cap.test.ts#ac-1-show-json-prints-the-review-cap-of-the-ticket-claim-pin, packages/cli/test/claim-pin-cap.test.ts#ac-2-dashboard-json-prints-the-claim-pin-review-cap-as-the-current-detail, packages/cli/test/claim-pin-cap.test.ts#ac-4-show-json-on-the-default-branch-reads-the-claim-at-the-claimed-branch-tip
after: 1

The wiring, end to end. `packages/cli/test/claim-pin-cap.test.ts` is the file Task 1 creates; it is marked new
here only because it does not exist at the baseline. This task adds one test to it and makes Task 1's three pass.

Test written first: `ac-3 a claim at the running release and a team cap keep their review caps`. A sandbox
`reviewed(<the running release, the pin of CONFIG>, ...)` on `t/T-1`: `show T-1 --json` prints `review.cap` 3 and
`accord round T-1` enforces 3. Then `strictness.rounds.review: "4"` is added to the working tree's
`accord/config.yml` (uncommitted) and both print 4. The same edit in a `reviewed('0.23.2', ...)` sandbox on
`t/T-1` (the ticket of ac-1) makes both print 4. The test passes before this task's code as well; it guards the
HEAD read, which must keep the checkout's config.

```interfaces
packages/cli/src/load/claim-facts.ts
  gitClaimFacts(root: string, id: string, config?: Pick<AccordConfig, 'commits'>, rev = 'HEAD'): ClaimFacts | undefined
    rev is the revision the claim commit is looked for from (the rev claimCommitOf takes) and the top of the
    ruleset range (claim..rev); with rev 'HEAD' every answer equals today's, so gitClaimFactsMany's oracle holds
  withClaimPins(root: string, snapshot: RepoSnapshot, id: string, tip?: string): RepoSnapshot
    tip is a full ref name, as loadClaimView's claimRefs holds it
    the claim is read at HEAD first; only when that read answers undefined (no claim commit) and tip is given,
    it is read again at tip, and that fact is stored in claimPins[id]; an { error } at HEAD is stored and no tip
    read follows (fail closed); with no tip the result equals today's for every existing caller
packages/cli/src/load/fs.ts
  loadClaimView(root, options): today's fields plus claimRefs: Record<string, string>
    ticket id to the ref gitClaims picked (fs.ts:308-327), the ref the view overlays that ticket's records from;
    set on both return points (fs.ts:1655, fs.ts:1813), so the narrow fallback (fs.ts:1739) returns it too
packages/cli/src/run.ts
  CommandContext.claimRefs?: Record<string, string>
    set by preflight from loadClaimView under mode 'claims'; absent in every other mode
packages/cli/src/commands/dashboard.ts
  reloaded(ctx, inFull) keeps claimRefs from the loadClaimView it reads
packages/cli/src/commands/show.ts
  detailJson(ctx, id) builds its detail from withClaimPins(ctx.root, ctx.snapshot, id, <the ref ctx.claimRefs holds for id>)
```

Cost: the tip read reuses the default ref the HEAD read resolved (one `git for-each-ref` for both reads), so a
`show --json` whose HEAD reaches no claim starts at most 7 more git processes, the same at 1 and at 20 tickets.
Text `show` and the text dashboard start none more: the read sits in `detailJson` only.

Behaviour that must not change:
- `claim-facts.ts`: `gitClaimFacts` and `withClaimPins` answer every existing caller (about 20 under
  `packages/cli/src/commands/`, listed in `accord/tickets/BUG-LN-27/scout.md` fact 2) as today; the fact stored in
  `claimPins` keeps its keys; `gitClaimFactsMany`, `claimsFromLog` and `rulesetCommitsMany` are untouched.
- `fs.ts`: the `checkout`, `view`, `branch`, `refs`, `ids` and `memo` that `loadClaimView` returns, and what it
  overlays, are unchanged; its other callers (`packages/cli/src/load/audit-hygiene.ts:681` and the oracle tests)
  ignore the new field.
- `run.ts` is under `sensitive: interface:` in `accord/config.yml`: the new field is internal, the bin exports
  nothing new, and no command's arguments or output change.
- `dashboard.ts`: the order of `current`, `currentDetail` and `offline`, and the text output.
- `show.ts`: `laneDetail`, text `show`, `--approval`, `--short`, every JSON key and its order.

## Task 3: Take the team review cap from the claimed branch tip on a tip read

covers: D-01
files: packages/cli/src/load/claim-facts.ts, packages/cli/test/claim-pin-cap.test.ts (new, like packages/cli/test/pane-contract.test.ts)
verify: packages/cli/test/claim-pin-cap.test.ts#risk:complex-branching-show-json-on-the-default-branch-takes-the-team-review-cap-from-the-claimed-branch-tip
after: 2

Approach finding 1.1 and the Intent's success line ("in any checkout ... team `strictness.rounds.review`
included"): when the claim fact comes from the tip read, the team cap is the claimed branch's, not the checkout's.
`packages/cli/test/claim-pin-cap.test.ts` is the file Task 1 creates; it is marked new here only because it does
not exist at the baseline.

Test written first, failing before this task's code:
`risk:complex-branching show json on the default branch takes the team review cap from the claimed branch tip`.
Three sandboxes, each `reviewed('0.23.2', ...)` with `main` then moved to the running release as the preamble says:
- `main` commits `strictness.rounds.review: "4"`, `t/T-1` sets none: on `main`, `show T-1 --json` prints
  `review.cap` 5 (today 4); on `t/T-1`, `accord round T-1` enforces 5.
- `t/T-1` commits `strictness.rounds.review: "4"` (a commit on `t/T-1` before the switch to `main`), `main` sets
  none: on `main`, `show T-1 --json` prints 4 (today 5); on `t/T-1`, `accord round T-1` enforces 4.
- as the second, but the `t/T-1` commit also adds the top-level key `future_key: "x"`, which this CLI's schema
  refuses: on `main`, `show T-1 --json` still prints 4. This sandbox runs no `accord round` on `t/T-1`, whose
  config this CLI refuses.

```interfaces
packages/cli/src/load/claim-facts.ts
  withClaimPins(root, snapshot, id, tip), when the stored fact comes from the read at tip:
    returns { ...snapshot, claimPins: { ...snapshot.claimPins, [id]: fact }, config }
    config is snapshot.config with strictness.rounds.review set to the value of <tip>:accord/config.yml as
    getConfigValue(text, ['strictness', 'rounds', 'review']) of @accord-dev/accord-core reads it, raw and
    without the schema (packages/core/src/scaffold/configEdit.ts:288-294), when that value is a string; with
    that key removed when it gives undefined or a value that is not a string; never loadConfig, which gives no
    config when the tip's config holds a key this CLI's schema refuses (packages/core/src/load/config.ts:13-15);
    resolveStrictness reads a string outside 1 to 99 as unset (packages/core/src/config/strictness.ts:37,51), so
    the raw value adds no unchecked input; no other key of config changes
    <tip>:accord/config.yml rides in the same cat-file batch as the claim's blobs (claim-facts.ts:69-71): no
    more git processes
    that blob missing at tip: the fact is { error } (as claim-facts.ts:72 does for the claim commit's config) and
    config stays the checkout's
    snapshot.config undefined: config stays undefined
  the read at HEAD, and every call with no tip: unchanged, config included
```

The cap seam this feeds is `capRulesOf` (`packages/core/src/round/next.ts:103-104`), which lays
`resolveStrictness(snapshot.config).rounds.review` over the pin's rules; only `strictness.rounds.<kind>` sets a
round cap (`packages/core/src/config/strictness.ts:45-52`), so the config this task returns must stay one
`resolveStrictness` reads. Core is not changed.

Behaviour that must not change: `gitClaimFacts`'s answer with rev `HEAD` (no extra blob in its batch, so
`gitClaimFactsMany`'s oracle holds), `withClaimPins` with no tip, and Task 2's four tests.

## Failure modes

- A teammate's claimed branch whose local copy is ahead of its pushed one: the pane on `main` reads the pushed ref
  (`gitClaims` picks pushed over local, `packages/cli/src/load/fs.ts:303`), so an unpushed claim or team-cap commit
  is not seen and `show --json` may differ from `accord round` in that worktree. Owner: Task 2.
- A fetch that moves a ref during `dashboard --json` rebuilds the context in `reloaded`
  (`packages/cli/src/commands/dashboard.ts:25-35`); ac-2 runs `--no-fetch`, so no test reaches a `reloaded` that
  drops `claimRefs`. Owner: Task 2.
- A ticket whose claim ref is a slice branch or a progress ref (`packages/cli/src/load/fs.ts:315-327`): the tip
  read runs at that ref, which no test builds. Owner: Task 2.
- A blobless clone where the claimed branch's `accord/config.yml` was never fetched: the fact is `{ error }` and a
  legacy ticket shows cap 3 on `main` (the ledger's fail-closed Ruling). Owner: Task 3.
- Pane polling cost: on `main`, `show --json` starts up to 7 more git processes per poll, and
  `packages/cli/test/git-count.test.ts` counts the text forms only. Owner: Task 2.
