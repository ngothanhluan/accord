# Phase 10 live check (release A, accord 0.24.0)

Date: 2026-11-29

## What this report says

This is the live check of Phase 10 release A (decision D-09, criteria 10-ac-13r, 10-ac-13 and the live-check half of 10-ac-32). It ran on two real tickets in this repository, both claimed under accord 0.24.0 (`ruleset: "0.24.0"`): BUG-LN-27 in lane M and BUG-LN-28 in lane S.

It was a machine-run check. No person worked the tickets. Claude headless sessions (`claude -p`) ran every stage, took the recommended option at every question and gave every approval, because the owner's standing instruction for the phase (the `/goal`, quoted under `## Owner's view`) told them to. So:

- every answer in this report is a recommended default, not an owner answer;
- the per-question marks (`needed:` and `wanted asked:`) were added by the owner afterwards, on 2026-12-02 (under `## Owner's view`);
- where a record would hold an owner's words, it holds the standing instruction instead (for example the `skipped:` line of a scout report).

The report was built from the tickets' records under `accord/tickets/`, git history (`git log --format='%h %ad %s' --date=iso-strict`), the reviewer replies kept under `.accord-reports/<id>/` (copies in the scratch folder `replies/<id>/`) and the headless sessions' raw streams (`live-*-stream.jsonl`). Nothing in the tickets' repository was changed to build it. Minutes per stage come from commit times, so a stage ends at its last commit; the stream gives the session start and end times where a stage has no commit.

Tickets:

| Ticket | Lane | What it was | State when this report was written |
|---|---|---|---|
| BUG-LN-27 | M | the pane, `accord show --json` and the dashboard print the review round cap from the ticket's claim pin | PR 439 open and ready; verified at 3df87457, `accord gate done` not completed (see Lane M, verify) |
| BUG-LN-28 | S | reword one sentence of `packages/core/skills/accord/lane-s.md` | PR 438 merged (merge commit 056cf2f0) |

## Lane M

Ticket BUG-LN-27, records under `accord/tickets/BUG-LN-27/` on branch `t/BUG-LN-27` (discuss.md, approach-review.md, plan-review.md, plan.md, ledger.md, review.md, verification.md, scout.md), kept replies under `.accord-reports/BUG-LN-27/`.

Lane proposal: the proposal at ticket creation was lane M (8 expected files over 5 code areas, no sensitive area, one reading; first headless session `live-s-stream.jsonl`, final report, question 2). The intent session's ledger Ruling 1 says the scout check found no lift condition and only the ticket's own files changed, which is the lane S rule of intent.md, and that the ticket stayed M because the run's instruction said to work every lane M stage. The change itself came to 6 files (`show.ts`, `dashboard.ts`, `claim-facts.ts`, `fs.ts`, `run.ts` and one new test file; `git diff origin/main...HEAD` over `packages/`), 3 plan tasks, about 60 lines of code and 250 of tests (plan.md preamble).

Rounds used:

- Approach: 1 critic round, 1 Should and no Must (`approach-review.md`, `Round record: 1`; reply `approach-critic-r1.md`). The planner revised the approach for it (commit ecb27cf5); no second round ran, and the finding is marked `unverified: ... no critic round is left to check the fix`.
- Plan: 1 round, 1 Should and no Must (`plan-review.md`, `Round record: 1`; the plan checker reply `plan-checker-r1.md` said `No findings`, the security critic reply `plan-security-r1.md` held the one Should). The planner changed Task 3 for it (ledger Ruling 11); no second round ran, and the finding is marked `unverified` the same way.
- Review per slice: no slices (about 60 lines of code, under `review.slice_lines`; plan.md preamble). 1 review round on the whole branch at head 73828a8f, no findings, `Security: no pattern matched` (`review.md`, `## Round 1 head 73828a8f944b`; reply `review-1-both.md`).
- Re-check: 0. No round followed a fix.
- Final review's own round: 1, at head 73828a8f, no findings (`review.md`, `## Round 2 head 73828a8f944b (final review)`; reply `review-2-final.md`), `verdict: converged`.

Red-first task:

- Task 1 of the plan wrote the failing tests: commit b5a99da4 (2026-11-29T18:43:06+07:00), recorded as task 1 in commit 2b80dfb7 (18:43:55). The executor reply `task-1.md` says 3 tests failed, each `expected 3 to be 5` on `review.cap` or `currentDetail.review.cap`, for ac-1, ac-2 and ac-4.
- Tasks 2 and 3 came later: commits 529cf2a2 (18:51:04) and 73828a8f (19:02:28).
- ac-3 was listed `manual:` in Task 1 because it already held at the baseline, so no test could fail first; Task 2 wrote and mapped its test (ledger Ruling 8).

Owner questions asked, and gray areas answered by default:

- 5 questions or approvals were asked of the owner in this lane; the list with marks is under `## Owner's view`.
- Gray areas answered by default as Rulings: the 5 Rulings of `discuss.md` and 16 Rulings in `ledger.md` in all (`grep -c '^- Ruling:'` on the ledger; the 5 discuss Rulings are separate lines in `discuss.md`).
- The interview asked no question: ledger Ruling 3 says the parts, smallest version and expected size were assumptions in the write-back.

Nice findings: none. No reply under `.accord-reports/BUG-LN-27/` and no line of `approach-review.md`, `plan-review.md` or `review.md` carries a Nice (expected none).

Findings the planner answered `does not hold`: none recorded. Both Shoulds (approach 1.1, plan 1.1) were accepted and fixed by the planner (`approach-review.md`, `plan-review.md`).

`accepted risk` lines and ambiguous-criterion warnings: none recorded. A search of `ledger.md`, `review.md`, `verification.md` and the kept replies finds neither.

Findings the judge dropped, and the judge's holds and unclear counts: none, and no judge ran. The judge runs before a review fix (plan 10-14), and neither review round reported a Must or Should, so there was nothing to check. The dispatch lists of the headless streams show no `accord-judge` call. Holds 0, unclear 0.

Whether verify or the owner showed any dropped or waved-off finding to be real: nothing was dropped or waved off. Verify (`verification.md`) found ac-1 to ac-4 passing and recorded one failing case outside the ticket (below).

Minutes per stage (commit times; the session that ran each stage is in parentheses):

| Stage | From | To | Minutes |
|---|---|---|---|
| New request, scout, lane proposal, ticket claim (`live-s`) | 17:26:21 (session start, `live-s-start.txt`) | 17:31:59 (claim ed229091) | 5.6 |
| Intent: lane scout and report (`live-m`) | 17:33:21 (session start, `live-m-start.txt`) | 17:38:37 (scout b676d109) | 5.3 |
| Intent: write-back | 17:38:37 | 17:39:44 (e320dc7c) | 1.1 |
| Intent: discuss | 17:39:44 | 17:45:08 (D-01, 8ec75a1c) | 5.4 |
| Approach (draft, 1 round, revise, approve) | 17:45:08 | 17:58:50 (approve 800e8269) | 13.7 |
| Plan (draft, 1 round, baseline `tests.full`, ready) | 17:58:50 | 18:41:03 (ready 87d48e2d) | 42.2 |
| Build (3 tasks) | 18:41:03 | 19:06:18 (task 3 recorded 870cb81b) | 25.3 |
| Review (round 1, final review, verdict) | 19:06:18 | 19:26:35 (125564e9) | 20.3 |
| Verify (three local full runs, merge of main, CI, verification.md) | 19:26:35 | 21:28:58 (e4f347f2) | 122.4 |

The plan stage includes the baseline `tests.full` run: 1921.65 s (about 32 minutes; `tests-full-baseline.log`, start 18:08:39, 463 files and 5493 tests passed, 17 skipped). The verify stage includes three local full runs at head 3df87457 (see below). Claim to last commit: 237.0 minutes.

Verify, `accord gate done` not completed. Recorded exactly:

- Run 1 (`tests-full-verify.log`, start 19:35:27, 1986.01 s): 1 failed, 5497 passed, 17 skipped, in 464 files. The failed case is `packages/cli/test/lane-commands.test.ts`, "accord tests baseline > writes the untraced cases once and refuses a second time", `expected 2 to be +0` at line 562 (the `accord tests baseline` run exited 2, not 0). `accord gate done` refused with `gate.suite-not-passed`.
- Run 2 (`tests-full-verify-2.log`, start 20:12:00, 1327.04 s): crashed at worker start: 10 files failed and 68 passed of 78 files reached, 74 tests failed, 386 workers failed to start (exit 3221225794). `accord gate done` refused with `gate.suite-not-passed` on 75 cases, `gate.test-unknown` on ac-1 to ac-4 and `gate.test-untraced` on a vitest unhandled error.
- Run 3 (`tests-full-verify-3.log`, start 20:37:25, 2912.09 s): the same single case failed (`lane-commands.test.ts`, exit 2 instead of 0), 5497 passed, 17 skipped.
- The same case passed when run alone (`verification.md`), in the baseline run at 800e8269 (run above), and in CI on the merge result. The pull request's CI on 3df87457 passed (`ci-3df8745.log`).
- Cause: the diff of this ticket does not touch the case (`git diff origin/main...HEAD` over `packages/` lists show.ts, dashboard.ts, claim-facts.ts, fs.ts, run.ts and the new test), and the third session's report names the new context field set when commands load claims as the only change it could touch. The ledger and verification.md say the cause was not found. Status: not proven related or unrelated.
- The ticket's four criteria passed in `verification.md` at 3df87457 (the verifier ran `packages/cli/test/claim-pin-cap.test.ts`: 5 passed). The tick (`verified: ac-1..ac-4`, `verified_commit: 3df87457`) and `verification.md` are committed in e4f347f2, whose subject says `gate done not run`.

## Lane S

Ticket BUG-LN-28, records under `accord/tickets/BUG-LN-28/` (ledger.md, review.md, scout.md; the ticket file `accord/tickets/BUG-LN-28.md` holds `## Understood`, `## Done when`, `## Scope`), read from origin/main. Its worktree is gone, so the kept replies were read from the scratch copy `replies/BUG-LN-28/`.

Rounds used:

- Approach, plan, slices and the red-first task approval: not applicable. Lane S has none of those stages.
- Review rounds: 2 (`review.md`, `Round record: 2`). Round 1 at head e4804534bac5: 1 Should (a duplicate negative test the criteria did not ask for), no Must, `Security: no pattern matched`. Round 2 at head 7314f8ea74cd: `No findings`, `verdict: converged`.
- Re-check: 0. Round 2 is the re-review the fix of round 1's Should earned (ledger Ruling 3).
- Final review's own round: none separate; lane S has one review loop.

Red-first: lane-s.md step 2 asks a failing test first for a bug. The test change and the fix are in one commit (e4804534: `review-rules-skill.test.ts`, the golden, `lane-s.md`, `skills.ts` and the rendered copy), so git does not show the test red first. The session's final report (`live-s3-stream.jsonl`) says it saw the updated test fail before the fix. Treated as `not recorded` in a commit; reported by the session only.

Owner questions asked: 2 in this lane (lane proposal; accept a failing scout report); the list with marks is under `## Owner's view`. The third session asked none: its report says `Understood` and `Done when` were already written and every other choice was a Ruling. Gray areas answered by default: 3 Rulings in `ledger.md` (the wording; the `publish-workflow.test.ts` failure is not this change's; round 1's Should fixed by deleting the added test).

Nice findings: none (expected none).

Findings answered `does not hold`: none recorded; lane S has no planner.

`accepted risk` lines and ambiguous-criterion warnings: none recorded.

Findings the judge dropped, holds and unclear counts: none, and no judge ran. Plan 10-14 puts the judge in lane M; lane S has no judge step. Holds 0, unclear 0.

Whether verify or the owner showed any dropped or waved-off finding to be real: nothing was dropped. Round 1's one Should was fixed by deletion and the ledger says the golden `rule-lines.txt` still catches the old phrase. Not shown real or wrong later: PR 438 merged with `ci-ok` and every test job green.

Outside this ticket: `tests.affected` failed in the Linux container, twice, on `packages/cli/test/publish-workflow.test.ts` "one hung npx is cut at its own cap and counts as the network class" (ledger Ruling 2; it reads only `publish.yml` and a fake npx, neither changed). CI's Linux jobs on PR 438 passed, so the case failed only in the container run.

Minutes per stage (commit times; session starts from `live-s3-start.txt` and the second session's `duration_ms`):

| Stage | From | To | Minutes |
|---|---|---|---|
| New request, scout, ticket claim, `## Understood` (second session `live-s2`) | about 17:33 (start minus `duration_ms` 233 s) | 17:36:33 (understood a78876b2; claim 90db361c at 17:35:53) | about 3 |
| Scout `skipped:` line (second session, 750fc124 at 17:37:01) and gate ready (third session) | 17:36:33 | 17:38:32 (3685574b) | 2.0 |
| Change, test, tests.affected (third session `live-s3`, which started 17:37:38) | 17:38:32 | 17:46:14 (e4804534) | 7.7 |
| Review round 1 | 17:46:14 | 17:47:31 (30a2a10f) | 1.3 |
| Fix of the Should, round 2 | 17:47:31 | 17:49:33 (94f42736) | 2.0 |
| PR 438 opened, gate done | 17:49:33 | about 17:50 (end of `live-s3-stream.jsonl`) | about 0.5 |

`tests.affected` took 244 s of the change stage (the third session's report). Claim to round 2 record: 13.7 minutes. The merge (056cf2f0) was at 19:33:51, by the orchestrator, and is not a stage.

## Reach filter

The reviewer's reach filter (D-10 as D-13 shrank it) is measured here. Each count is the `Not reported, nothing reaches them: <n>` line of the kept reviewer reply; each case's line is a short form of that reply.

| Ticket | Round | Reply file | Count |
|---|---|---|---|
| BUG-LN-27 | review round 1 (whole) | `replies/BUG-LN-27/review-1-both.md` | 4 |
| BUG-LN-27 | final review | `replies/BUG-LN-27/review-2-final.md` | 3 |
| BUG-LN-28 | review round 1 | `replies/BUG-LN-28/review-1-both.md` | 1 |
| BUG-LN-28 | review round 2 | `replies/BUG-LN-28/review-2-both.md` | 0 |

Cases withheld, 8 in all:

BUG-LN-27, round 1 (4):
1. The unpushed-local-ahead case and the re-claimed-ticket case differ between `show` on main and `accord round`; D-01 and the Approach's Risk lines accept both.
2. The extra git processes per `show --json` poll; the Approach accepts them as a Risk, and the reviewer found no test or caller that bounds them.
3. Claim refs on a slice branch or a progress ref are not tested; the tip read is the same code at another ref, no failing input found.
4. The out-parameter and the non-null assertion in the new code are style only, with no failing case.

BUG-LN-27, final review (3):
5. On main the claimed branch's pushed copy is read before the local one, so an unpushed team-cap commit is not seen there; the approved Approach accepts it as a Risk.
6. No test builds a claim on a slice branch or a progress ref (the same as case 3).
7. The doc comment of `withClaimPins` does not describe its new `tip` argument (an inline comment does); nothing fails because of it.

BUG-LN-28, round 1 (1):
8. The reviewer did not re-run `npm run gen` to check that `skills.ts` and the rendered copy are byte for byte what it produces; all hunks show the same one-sentence change.

Whether verify or later work showed any of them real:

- Cases 1 to 7 (BUG-LN-27): no. `verification.md` records ac-1 to ac-4 and the `risk:complex-branching` test passing, with no defect, and CI on 3df87457 passed. The only failing case in verify (`lane-commands.test.ts`) is not one of the seven. Cases 2 and 5 are accepted risks of the approved Approach, so they were never open questions; the final review's closing note repeats case 2 as a risk for the owner (no test counts git processes for the JSON forms).
- Case 8 (BUG-LN-28): no. PR 438 merged with `ci-ok` and green tests, and round 2 read the generated copies as matching.
- None of the 8 was shown to be a real defect by verify, CI or the ledger. No owner looked at them (machine-run), so `the owner later showed it real` is `not recorded`.

Risk findings reported with `no caller found`: none. No reply of the four holds a risk finding. The one phrase of that kind is in BUG-LN-28 round 1's Should: `I found no caller or ticket line that points to that case`. That is a quality finding about a duplicate test, not a risk finding, and no judge ran in lane S, so there is no judge verdict to list.

## Void items

These pieces were dropped or replaced; each is listed with its decision (10-CONTEXT.md, D-13 and D-15; built or confirmed in the SUMMARYs of plans 10-01 to 10-15).

- The pre-mortem (D-04, 10-ac-8): dropped. The owner asked whether it was needed at all, then chose to drop it; it overlaps the approach critic's single round. The critic's `premortem` mode goes with it. Data-loss and security stay blocked through the critic's tags, the security lens and Phase 3 D-22.
- The edge lens (D-05, 10-ac-9): dropped by D-13; it was the same "imagine every failure" prompt as the pre-mortem.
- The Veto/Decision check ((c), 10-ac-10): dropped by D-13; no Veto or Decision in the repository names a protected path.
- 10-ac-1 and 10-ac-2 (D-07, D-08): replaced by 10-ac-2r. D-13 shrank them: no stage-graph table; `accord anchor <id>` prints the next stage's skill file for lanes M, S and R, and a test fails when a skill source names a next stage itself (built in plan 10-12).
- 10-ac-5, 10-ac-6 and 10-ac-7 (D-02, D-03): replaced by 10-ac-5r, 10-ac-6r and 10-ac-7r. D-13 shrank them: the red acceptance tests are the first task of the plan, with no separate tests stage and no second owner approval; the CLI proves red from the test report; a later change to a test the first task wrote is reported by name and not refused (built in plans 10-06, 10-07 and 10-08).
- 10-ac-14 (D-10): replaced by 10-ac-14r. D-13 shrank the trigger rule to a filter in the reviewer for review findings only: the reviewer states what reaches each Must or Should or does not report it, and the judge checks it; no CLI parser and no new record line (built in plan 10-14).
- 10-ac-27 (D-12 as amended): replaced by 10-ac-27r (D-15). The planner's discuss mode returns a gray area only when two reasonable readings give different observable results, nothing on record settles it and the criterion's data can reach it (built in plan 10-13).

## Owner's view

The owner's standing instruction for this phase, the `/goal` (translated from Vietnamese): "Merge with admin yourself, publish yourself, if there are options take the recommended one, whatever cannot be decided goes to the backlog. Keep going until the phase is closed."

Under it, the orchestrator ran the live check as headless Claude sessions on two tickets, because no person was available. The owner marked the questions and Rulings below on 2026-12-02, after the release: each mark is the owner's, with its reason in brackets.

Questions asked (the answer in brackets is the default the headless session took, not an owner answer). Mark each `needed: yes` or `needed: no`.

BUG-LN-27, lane M:
1. The first scout report for a pane-and-dashboard review-cap fix failed the check twice (the second failure was a footnote naming a file the scout had dropped). Accept the report as it is, or stop? [accept] needed: no (a form failure of the scout check, not a wrong fact; the owner cannot judge it better than the tool)
2. Lane proposal for that request: the counts were 8 expected files over 5 code areas. Lane M, or override to lane S? [lane M] needed: yes (the lane decides whether the owner approves the approach and the plan; the counts were near the line and overstated the change)
3. The second scout report failed the check on three bare file names that match two files each. Accept the report as it is? [accept; `scout.md` got a `skipped:` line quoting the run rule] needed: no (a form failure of the scout check, as question 1)
4. Discuss, the one question: when the pane runs `show` from a checkout that cannot reach the ticket's claim commit (the main checkout, or another ticket's worktree), which review cap should it print: (A) the cap `accord round` reads in that same checkout, or (B) the cap the claim holds, read at the tip of the ticket's claimed branch? [B, written as D-01] needed: yes (two readings print different numbers and nothing on record settles it)
5. Approach approval: the approach with option 1 of 3 (read at the checkout's HEAD first, then at the claimed branch's tip). [yes, commit 800e8269] needed: yes (the lane M approval stop)

BUG-LN-28, lane S:
6. Lane proposal for a one-sentence skill reword: S, M, L or R? [lane S] needed: no (one file, one area, no sensitive area, one reading: nothing near the line)
7. The first scout report failed the check three times and `--save` refused it (an absent claim about a folder with no tracked file). Accept the report as it is? [accept; `scout.md` got a `skipped:` line quoting the run rule] needed: no (a false failure of the scout check: an absent claim about a folder with no tracked file)

Rulings shown at the end of discuss (BUG-LN-27 only; lane S has no discuss stage). Mark each `wanted asked: yes` (the owner would have wanted it asked) or `wanted asked: no` (fine as a default). The records show the five Rulings of `discuss.md`; no Ruling was opened, since the ticket's Decisions hold only D-01. The text the session showed and the one question whether they all look right are in the headless session's stream, not in a ticket record.
1. Each `show --json` and `dashboard --json` call may start 2 to 6 more git processes (one claim read, no cache, no batching), so a pane refresh is slower by about five process spawns. wanted asked: yes (pane speed is an owner concern, Phase 08.9.2; the pane polls every few seconds and no test bounds the git count)
2. The claim read goes inside `detailJson`, so text `show` and the other commands stay unchanged. wanted asked: no
3. A git failure while reading the claim pin fails closed, as `accord round` does: the cap is the new rules' cap. wanted asked: no
4. Lane S and lane R tickets also read the claim, though their output is unchanged. wanted asked: no
5. The tests are in one new CLI file, each also checking the cap `accord round` prints. wanted asked: no

Result: 3 of 7 questions were needed (2, 4, 5) and 4 were not (1, 3, 6, 7); 3 of the 4 came from false failures of the scout check. 1 of 5 Rulings should have been asked (Ruling 1, the extra git processes per pane refresh).

Not asked of the owner in either lane: any question from the interview (assumptions were stated), and any question in the build, review or verify stages.

## Release B changes

Proposed rows. Kinds: prose (the file and the release B plan that rewrites it), CLI rule, backlog, or none. The plan owning each prose file was found in the `files_modified` lists of plans 10-18 to 10-28. No CLI-rule row is proposed: every finding below is prose, a failure the CLI already refuses, or a policy the owner decides, so none clearly supports a rule that plan 10-18 could build under its own 0.25.0 cut-off.

| Finding | Kind | Reason |
|---|---|---|
| The lane S review step never mentions `--head`: the round 2 record was first written with HEAD (c070cb19) instead of the package's `Head:` line (7314f8ea), and `accord round` refused it (`head c070cb19dfcc is not between e4804534bac5 and 7314f8ea74cd`); the session restored `review.md` and recorded again with `--head` (`live-s3-stream.jsonl`) | prose: `packages/core/skills/accord/lane-s.md` step 4, rewritten by plan 10-19 | The CLI already refuses a wrong head, so no rule is needed. The step should say `--head <the package's Head: sha>` as `review-record.md` line 77 lists the flag |
| The scout check refused three scout replies for form, not facts: bare file names that match two files each (BUG-LN-27), an absent claim about `.agents/`, a folder with no tracked file (BUG-LN-28), and `Tests:` bullets, comma-joined line numbers and a footnote naming a dropped file read as paths (BUG-LN-27 first session). Each ended in a `skipped:` line | prose: `packages/core/agents/scout.md`, rewritten by plan 10-20 | One scout dispatch per failure and a hand-written `skipped:` line cost minutes in all three scout runs (scout stage 5.3 minutes in lane M). The agent should cite full paths, one path per `## Files` bullet, put no path in a footnote and add an absent row only for a tracked folder |
| `accord scout check --save` refuses a failing report, so the lane S Start step could not run; step 3 of the shared scout file says to write a `skipped:` line and does not say the report stays below it. Both sessions kept the full report under the line | prose: `packages/core/skills/shared/scout.md` step 3, rewritten by plan 10-21 | Both sessions guessed the same way. Say the report and its `## New files` stay below the line, and that a machine-run quotes its standing instruction as the reason |
| The check's false failures themselves: an absent claim about an untracked folder fails; bullets under `## Files` that are not paths fail | backlog | Fixing the check is a code change with its own cut-off; the prose row above avoids the failures meanwhile |
| Verify forces a passing local full run: `accord gate done` read the report of the second run, which crashed (386 workers failed), and refused; the same case failed in two other runs while it passed alone, at the baseline and in CI. The three verify runs took 33, 22 and 49 minutes and the plan baseline run 32 minutes: together 136 of the 237 minutes from claim to the last commit | backlog | The owner's rule is CI over a long local full run. Whether `gate done` may accept the pull request's CI run on the merge result in place of a local report is a policy change that needs the owner |
| `lane-commands.test.ts` "accord tests baseline > writes the untraced cases once and refuses a second time" exits 2 instead of 0 in 2 of 3 full local runs at head 3df87457; it passed alone, at the baseline and in CI. Not proven related or unrelated to BUG-LN-27 | backlog | A host-only failure in a test outside the ticket's diff; the cause was not found and needs a debug session on the same host |
| `EnterWorktree` is refused in a headless run (it needs approval), so the New request flow stops at "enter the worktree" and a second session must start inside the worktree; both tickets needed that (`live-s`, `live-s2`) | backlog | A limit of the headless tool, not a prose line a session misread. Whether `accord` should print a ready command for a second headless session is the owner's choice |
| Three older draft tickets checked by the sessions were already fixed or stale: BUG-LN-20 (the 64 MiB `maxBuffer` is at `packages/cli/src/load/fs.ts:31` and `:49`), BUG-LN-21 (`evidence.ts:98` holds `f.risk === undefined`), BUG-LN-16 (names `packages/core/skills/accord/comments.md`, which is not on origin/main) | backlog | Archive or drop the three drafts; each costs a session a scout and a lane proposal before it is found stale |
| `tests.affected` failed twice in the Linux container on `publish-workflow.test.ts` "one hung npx is cut at its own cap and counts as the network class", while CI's Linux jobs passed (BUG-LN-28 ledger Ruling 2) | backlog | The failure is in the container runner only; it cost 6 minutes of the lane S change stage |
| No test counts git processes for the JSON forms of `show` and `dashboard`; `git-count.test.ts` counts the text forms only (BUG-LN-27 final review, Approach Risk) | backlog | The pane polls `show --json`; the cost is accepted in the Approach but unbounded by a test |
| The approach and plan critics each found one real Should in round 1, both fixed by the planner and confirmed by the final review, though each fix is marked `unverified` with no round left | none | The one-round critic worked as D-01 intends. No change |
| Round 1 of lane S reported one Should whose fix was deleting a test the criteria did not ask for | none | The rule that code built beyond the criteria is a Should whose fix is deletion fired as designed; it cost 2 minutes |
| The lane proposal for BUG-LN-27 was M (8 expected files over 5 areas); the change touched 6 files and took 3 tasks | none | Lane M ran as designed; the lane S rule and the run's instruction are both in ledger Ruling 1. Nothing was misread |
| The judge never ran, so no judge drop could prove real, and no `does not hold`, Nice, `accepted risk` or ambiguous-criterion line appeared | none | Nothing to change; these measures stay unmeasured until a ticket with a Must or Should reaches the judge |

Decision: as-proposed.

This choice is the orchestrator's, made under the owner's standing instruction (the `/goal` quoted above: take the recommended option; what cannot be decided goes to the backlog), not an owner decision on the rows.
