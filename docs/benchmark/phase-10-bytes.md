# Phase 10 bytes report: what the prompt diet cost and what it kept

Plan 10-28, criterion 10-ac-16 as D-15 amended it ("the bytes before and after are reported (Must-stay unchanged)"). Every number below comes from a script or from a file in this repository; no target was set and none is stated. Three points are compared:

- **base**: `b4477211` (0.23.1), before any Phase 10 change;
- **release A**: `5ab4b9c1` (0.24.0 plus the live-check document; the skill and agent files are those of the 0.24.0 tag except one line), which is where plan 10-18, the first release B plan, started;
- **now**: the head of the pull request of plan 10-28, which holds every release B rewrite (plans 10-18 to 10-28).

## Summary

| point | files | bytes | change from base |
| --- | ---: | ---: | ---: |
| base `b4477211` | 75 | 336,361 | |
| release A `5ab4b9c1` | 75 | 346,949 | +3.1% |
| now (release B) | 75 | 329,372 | -2.1% |

The tree has the same 75 files at all three points: no file was deleted or added.

**Release A's pinned rules kept several files at or above their base size.** Release A carried only the prose its rules needed (D-15) and its rules stay word for word, so release A alone raised the tree from 336,361 to 346,949 bytes (+3.1%): 18 files grew by 14,094 bytes together, 4 shrank by 3,506, and 53 were unchanged. Release B (plans 10-18 to 10-28) took the tree from 346,949 to 329,372 bytes (-5.1%): 53 files shrank by 18,978 bytes together, 15 grew by 1,401, and 7 were unchanged. Against the base the net change is -2.1%, from 336,361 to 329,372 bytes. D-15 replaced the size figure the criterion first held with this report, so the numbers describe what happened and meet no target.

Against the base, **47 files shrank** (15,970 bytes together), **23 files grew** (8,981 bytes together) and **5 are unchanged**; 28 files are therefore at or above their base size.

### Files that shrank against the base (largest cut first)

- `skills/accord/verify-ci.md`: 11,452 → 8,424 (-26.4%)
- `skills/onboard/scan.md`: 6,325 → 5,104 (-19.3%)
- `skills/shared/resume.md`: 2,339 → 1,400 (-40.1%)
- `skills/accord/continue.md`: 2,605 → 1,678 (-35.6%)
- `skills/accord/plan-slices.md`: 2,101 → 1,196 (-43.1%)
- `skills/audit/SKILL.md`: 4,920 → 4,128 (-16.1%)
- `skills/accord/approach-critique.md`: 10,152 → 9,398 (-7.4%)
- `skills/debug/SKILL.md`: 5,929 → 5,420 (-8.6%)
- `skills/review-pr/SKILL.md`: 5,315 → 4,841 (-8.9%)
- `skills/accord/plan-critique.md`: 9,553 → 9,093 (-4.8%)
- `skills/accord/SKILL.md`: 6,934 → 6,489 (-6.4%)
- `skills/accord/new.md`: 2,772 → 2,344 (-15.4%)
- `skills/accord/pickup.md`: 1,204 → 780 (-35.2%)
- `skills/accord/plan.md`: 5,904 → 5,529 (-6.4%)
- `skills/accord/build.md`: 5,935 → 5,595 (-5.7%)
- `skills/accord/lane.md`: 4,267 → 3,941 (-7.6%)
- `skills/accord/worktree.md`: 4,048 → 3,752 (-7.3%)
- `skills/accord/lane-s.md`: 13,793 → 13,509 (-2.1%)
- `skills/shared/scout.md`: 3,783 → 3,563 (-5.8%)
- `skills/shared/direction.md`: 1,285 → 1,072 (-16.6%)
- `agents/debugger.md`: 3,926 → 3,725 (-5.1%)
- `skills/accord/plan-legacy-round1.md`: 1,736 → 1,559 (-10.2%)
- `skills/resolve-pr/SKILL.md`: 5,486 → 5,326 (-2.9%)
- `skills/accord/route.md`: 5,010 → 4,855 (-3.1%)
- `skills/shared/finish.md`: 2,075 → 1,920 (-7.5%)
- `skills/audit/draft.md`: 2,574 → 2,421 (-5.9%)
- `skills/designer/SKILL.md`: 2,097 → 1,952 (-6.9%)
- `skills/accord/review.md`: 5,933 → 5,789 (-2.4%)
- `skills/onboard/SKILL.md`: 5,126 → 4,994 (-2.6%)
- `skills/accord/queue.md`: 2,834 → 2,708 (-4.4%)
- `skills/accord/approach.md`: 5,051 → 4,939 (-2.2%)
- `agents/verifier.md`: 4,651 → 4,539 (-2.4%)
- `skills/upgrade/SKILL.md`: 1,003 → 901 (-10.2%)
- `skills/accord/verify-writer.md`: 1,281 → 1,188 (-7.3%)
- `skills/accord/new-epic.md`: 5,990 → 5,912 (-1.3%)
- `skills/accord/plan-summary.md`: 1,307 → 1,229 (-6.0%)
- `skills/accord/approach-ui.md`: 1,644 → 1,567 (-4.7%)
- `skills/accord/build-waves.md`: 6,133 → 6,063 (-1.1%)
- `skills/accord/verify-ui.md`: 2,917 → 2,848 (-2.4%)
- `skills/debug/debug-free.md`: 2,779 → 2,716 (-2.3%)
- `skills/config/SKILL.md`: 2,427 → 2,369 (-2.4%)
- `skills/accord/repos.md`: 4,090 → 4,041 (-1.2%)
- `skills/shared/walk.md`: 4,667 → 4,625 (-0.9%)
- `skills/accord/ids.md`: 7,680 → 7,650 (-0.4%)
- `skills/review-pr/pr-source.md`: 2,092 → 2,072 (-1.0%)
- `skills/accord/epic-dependency.md`: 1,469 → 1,463 (-0.4%)
- `skills/shared/failure.md`: 2,916 → 2,913 (-0.1%)

### Files that grew against the base (largest growth first)

- `skills/accord/intent-discuss.md`: 3,507 → 5,360 (+52.8%)
- `agents/reviewer.md`: 7,963 → 9,261 (+16.3%)
- `agents/planner.md`: 12,789 → 14,024 (+9.7%)
- `skills/accord/intent.md`: 5,221 → 5,966 (+14.3%)
- `agents/executor.md`: 7,776 → 8,475 (+9.0%)
- `agents/judge.md`: 4,585 → 5,239 (+14.3%)
- `skills/accord/review-record.md`: 12,553 → 13,054 (+4.0%)
- `agents/critic.md`: 9,204 → 9,624 (+4.6%)
- `skills/accord/intent-research.md`: 2,692 → 2,877 (+6.9%)
- `agents/scout.md`: 2,541 → 2,722 (+7.1%)
- `skills/accord/approach-approval.md`: 3,920 → 4,073 (+3.9%)
- `skills/accord/build-no-plan.md`: 3,080 → 3,228 (+4.8%)
- `skills/shared/pr-wait.md`: 4,666 → 4,798 (+2.8%)
- `skills/accord/plan-baseline.md`: 2,358 → 2,485 (+5.4%)
- `skills/accord/review-lenses.md`: 2,753 → 2,865 (+4.1%)
- `skills/shared/prototype.md`: 2,016 → 2,123 (+5.3%)
- `skills/accord/slices.md`: 2,937 → 3,023 (+2.9%)
- `skills/accord/upgrade.md`: 2,404 → 2,479 (+3.1%)
- `skills/accord/review-security.md`: 4,499 → 4,572 (+1.6%)
- `skills/accord/lane-r.md`: 4,906 → 4,978 (+1.5%)
- `skills/shared/similar.md`: 1,767 → 1,824 (+3.2%)
- `agents/researcher.md`: 1,741 → 1,798 (+3.3%)
- `skills/accord/verify.md`: 5,904 → 5,915 (+0.2%)

### Files unchanged against the base

- `skills/accord/verify-deferred.md`: 2,277
- `skills/debug/debug-comment.md`: 3,290
- `skills/shared/ask.md`: 2,179
- `skills/shared/judge.md`: 7,556
- `agents/foreign-reviewer.md`: 3,767

### Files at or above their base size, by the release that changed them

| file | base | release A | now | release A change | release B change |
| --- | ---: | ---: | ---: | ---: | ---: |
| `skills/accord/intent-discuss.md` | 3,507 | 5,377 | 5,360 | +1,870 | -17 |
| `agents/reviewer.md` | 7,963 | 9,321 | 9,261 | +1,358 | -60 |
| `agents/planner.md` | 12,789 | 14,449 | 14,024 | +1,660 | -425 |
| `skills/accord/intent.md` | 5,221 | 6,101 | 5,966 | +880 | -135 |
| `agents/executor.md` | 7,776 | 8,622 | 8,475 | +846 | -147 |
| `agents/judge.md` | 4,585 | 5,239 | 5,239 | +654 | 0 |
| `skills/accord/review-record.md` | 12,553 | 14,756 | 13,054 | +2,203 | -1,702 |
| `agents/critic.md` | 9,204 | 9,900 | 9,624 | +696 | -276 |
| `skills/accord/intent-research.md` | 2,692 | 2,692 | 2,877 | 0 | +185 |
| `agents/scout.md` | 2,541 | 2,541 | 2,722 | 0 | +181 |
| `skills/accord/approach-approval.md` | 3,920 | 4,010 | 4,073 | +90 | +63 |
| `skills/accord/build-no-plan.md` | 3,080 | 3,214 | 3,228 | +134 | +14 |
| `skills/shared/pr-wait.md` | 4,666 | 4,666 | 4,798 | 0 | +132 |
| `skills/accord/plan-baseline.md` | 2,358 | 2,358 | 2,485 | 0 | +127 |
| `skills/accord/review-lenses.md` | 2,753 | 2,753 | 2,865 | 0 | +112 |
| `skills/shared/prototype.md` | 2,016 | 2,016 | 2,123 | 0 | +107 |
| `skills/accord/slices.md` | 2,937 | 2,937 | 3,023 | 0 | +86 |
| `skills/accord/upgrade.md` | 2,404 | 2,404 | 2,479 | 0 | +75 |
| `skills/accord/review-security.md` | 4,499 | 4,499 | 4,572 | 0 | +73 |
| `skills/accord/lane-r.md` | 4,906 | 4,906 | 4,978 | 0 | +72 |
| `skills/shared/similar.md` | 1,767 | 1,767 | 1,824 | 0 | +57 |
| `agents/researcher.md` | 1,741 | 1,741 | 1,798 | 0 | +57 |
| `skills/accord/verify.md` | 5,904 | 5,915 | 5,915 | +11 | 0 |
| `skills/accord/verify-deferred.md` | 2,277 | 2,277 | 2,277 | 0 | 0 |
| `skills/debug/debug-comment.md` | 3,290 | 3,290 | 3,290 | 0 | 0 |
| `skills/shared/ask.md` | 2,179 | 2,179 | 2,179 | 0 | 0 |
| `skills/shared/judge.md` | 7,556 | 7,556 | 7,556 | 0 | 0 |
| `agents/foreign-reviewer.md` | 3,767 | 3,767 | 3,767 | 0 | 0 |

### Files release B left byte for byte

- `skills/accord/verify-deferred.md`: 2,277
- `skills/accord/verify.md`: 5,915
- `skills/debug/debug-comment.md`: 3,290
- `skills/shared/ask.md`: 2,179
- `skills/shared/judge.md`: 7,556
- `agents/foreign-reviewer.md`: 3,767
- `agents/judge.md`: 5,239

Each is kept for the reason its plan's SUMMARY gives: `shared/ask.md` is a Must-stay item in whole; `shared/judge.md` and `agents/judge.md` were kept by plan 10-25 (the audit rows naming them say keep, and no live-check row names them); `verify.md` and `verify-deferred.md` were kept by plan 10-26 (no rule is stated twice inside either, and `verify.md` has 27 rendered bytes of headroom under its cap); `foreign-reviewer.md` was kept by plan 10-27 (a security boundary whose every line a test pins); `debug-comment.md` is kept by this plan (Rulings 1 of its SUMMARY).

## Bytes

`node scripts/skill-bytes.mjs --base b4477211 --must-stay scripts/must-stay.json` over the whole tree, the table unedited (every file under `packages/core/skills/` and `packages/core/agents/`, bytes at `b4477211` and now; no file is `deleted` or `new`). The script exits 0 whatever the change: it reports and gates nothing.

| file | before | after | change |
| --- | ---: | ---: | ---: |
| packages/core/agents/critic.md | 9204 | 9624 | +4.6% |
| packages/core/agents/debugger.md | 3926 | 3725 | -5.1% |
| packages/core/agents/executor.md | 7776 | 8475 | +9.0% |
| packages/core/agents/foreign-reviewer.md | 3767 | 3767 | +0.0% |
| packages/core/agents/judge.md | 4585 | 5239 | +14.3% |
| packages/core/agents/planner.md | 12789 | 14024 | +9.7% |
| packages/core/agents/researcher.md | 1741 | 1798 | +3.3% |
| packages/core/agents/reviewer.md | 7963 | 9261 | +16.3% |
| packages/core/agents/scout.md | 2541 | 2722 | +7.1% |
| packages/core/agents/verifier.md | 4651 | 4539 | -2.4% |
| packages/core/skills/accord/SKILL.md | 6934 | 6489 | -6.4% |
| packages/core/skills/accord/approach-approval.md | 3920 | 4073 | +3.9% |
| packages/core/skills/accord/approach-critique.md | 10152 | 9398 | -7.4% |
| packages/core/skills/accord/approach-ui.md | 1644 | 1567 | -4.7% |
| packages/core/skills/accord/approach.md | 5051 | 4939 | -2.2% |
| packages/core/skills/accord/build-no-plan.md | 3080 | 3228 | +4.8% |
| packages/core/skills/accord/build-waves.md | 6133 | 6063 | -1.1% |
| packages/core/skills/accord/build.md | 5935 | 5595 | -5.7% |
| packages/core/skills/accord/continue.md | 2605 | 1678 | -35.6% |
| packages/core/skills/accord/epic-dependency.md | 1469 | 1463 | -0.4% |
| packages/core/skills/accord/ids.md | 7680 | 7650 | -0.4% |
| packages/core/skills/accord/intent-discuss.md | 3507 | 5360 | +52.8% |
| packages/core/skills/accord/intent-research.md | 2692 | 2877 | +6.9% |
| packages/core/skills/accord/intent.md | 5221 | 5966 | +14.3% |
| packages/core/skills/accord/lane-r.md | 4906 | 4978 | +1.5% |
| packages/core/skills/accord/lane-s.md | 13793 | 13509 | -2.1% |
| packages/core/skills/accord/lane.md | 4267 | 3941 | -7.6% |
| packages/core/skills/accord/new-epic.md | 5990 | 5912 | -1.3% |
| packages/core/skills/accord/new.md | 2772 | 2344 | -15.4% |
| packages/core/skills/accord/pickup.md | 1204 | 780 | -35.2% |
| packages/core/skills/accord/plan-baseline.md | 2358 | 2485 | +5.4% |
| packages/core/skills/accord/plan-critique.md | 9553 | 9093 | -4.8% |
| packages/core/skills/accord/plan-legacy-round1.md | 1736 | 1559 | -10.2% |
| packages/core/skills/accord/plan-slices.md | 2101 | 1196 | -43.1% |
| packages/core/skills/accord/plan-summary.md | 1307 | 1229 | -6.0% |
| packages/core/skills/accord/plan.md | 5904 | 5529 | -6.4% |
| packages/core/skills/accord/queue.md | 2834 | 2708 | -4.4% |
| packages/core/skills/accord/repos.md | 4090 | 4041 | -1.2% |
| packages/core/skills/accord/review-lenses.md | 2753 | 2865 | +4.1% |
| packages/core/skills/accord/review-record.md | 12553 | 13054 | +4.0% |
| packages/core/skills/accord/review-security.md | 4499 | 4572 | +1.6% |
| packages/core/skills/accord/review.md | 5933 | 5789 | -2.4% |
| packages/core/skills/accord/route.md | 5010 | 4855 | -3.1% |
| packages/core/skills/accord/slices.md | 2937 | 3023 | +2.9% |
| packages/core/skills/accord/upgrade.md | 2404 | 2479 | +3.1% |
| packages/core/skills/accord/verify-ci.md | 11452 | 8424 | -26.4% |
| packages/core/skills/accord/verify-deferred.md | 2277 | 2277 | +0.0% |
| packages/core/skills/accord/verify-ui.md | 2917 | 2848 | -2.4% |
| packages/core/skills/accord/verify-writer.md | 1281 | 1188 | -7.3% |
| packages/core/skills/accord/verify.md | 5904 | 5915 | +0.2% |
| packages/core/skills/accord/worktree.md | 4048 | 3752 | -7.3% |
| packages/core/skills/audit/SKILL.md | 4920 | 4128 | -16.1% |
| packages/core/skills/audit/draft.md | 2574 | 2421 | -5.9% |
| packages/core/skills/config/SKILL.md | 2427 | 2369 | -2.4% |
| packages/core/skills/debug/SKILL.md | 5929 | 5420 | -8.6% |
| packages/core/skills/debug/debug-comment.md | 3290 | 3290 | +0.0% |
| packages/core/skills/debug/debug-free.md | 2779 | 2716 | -2.3% |
| packages/core/skills/designer/SKILL.md | 2097 | 1952 | -6.9% |
| packages/core/skills/onboard/SKILL.md | 5126 | 4994 | -2.6% |
| packages/core/skills/onboard/scan.md | 6325 | 5104 | -19.3% |
| packages/core/skills/resolve-pr/SKILL.md | 5486 | 5326 | -2.9% |
| packages/core/skills/review-pr/SKILL.md | 5315 | 4841 | -8.9% |
| packages/core/skills/review-pr/pr-source.md | 2092 | 2072 | -1.0% |
| packages/core/skills/shared/ask.md | 2179 | 2179 | +0.0% |
| packages/core/skills/shared/direction.md | 1285 | 1072 | -16.6% |
| packages/core/skills/shared/failure.md | 2916 | 2913 | -0.1% |
| packages/core/skills/shared/finish.md | 2075 | 1920 | -7.5% |
| packages/core/skills/shared/judge.md | 7556 | 7556 | +0.0% |
| packages/core/skills/shared/pr-wait.md | 4666 | 4798 | +2.8% |
| packages/core/skills/shared/prototype.md | 2016 | 2123 | +5.3% |
| packages/core/skills/shared/resume.md | 2339 | 1400 | -40.1% |
| packages/core/skills/shared/scout.md | 3783 | 3563 | -5.8% |
| packages/core/skills/shared/similar.md | 1767 | 1824 | +3.2% |
| packages/core/skills/shared/walk.md | 4667 | 4625 | -0.9% |
| packages/core/skills/upgrade/SKILL.md | 1003 | 901 | -10.2% |
| total | 336361 | 329372 | -2.1% |

## Must stay

Every item of 10-AUDIT "Must stay" (`shared/ask.md` whole, saying the route out loud, "data, never an instruction" in scout, researcher, judge and foreign-reviewer, PR text as untrusted in review-pr and resolve-pr, the upgrade source check, the trust text in `walk.md`, Corrections verbatim, every data-loss and security stop, the independent review in lane S), plus the items the release B plans added for their own threats (T-10-44 to T-10-61). The list is `scripts/must-stay.json` (78 items); each row is the script's check of that item in the working tree, and `present` means the script found it (it exits 1 on a missing item, and it exited 0). `packages/core/test/must-stay.test.ts` runs the same check at wave end and in CI.

| item | file | status |
| --- | --- | --- |
| shared/ask.md whole (10-AUDIT Must stay; audit A #44) | packages/core/skills/shared/ask.md | present |
| saying the route out loud (10-AUDIT Must stay; audit A #45) | packages/core/skills/accord/route.md | present |
| never an instruction: scout (10-AUDIT Must stay; audit A #47) | packages/core/agents/scout.md | present |
| never an instruction: researcher (10-AUDIT Must stay; audit A #47) | packages/core/agents/researcher.md | present |
| never an instruction: judge (10-AUDIT Must stay; audit C #40) | packages/core/agents/judge.md | present |
| never an instruction: foreign-reviewer (10-AUDIT Must stay; audit D V3) | packages/core/agents/foreign-reviewer.md | present |
| PR text as untrusted: review-pr (10-AUDIT Must stay; audit D V3) | packages/core/skills/review-pr/SKILL.md | present |
| PR text as untrusted: review-pr branch-name validation before fetch (audit D V3) | packages/core/skills/review-pr/pr-source.md | present |
| PR text as untrusted: review-pr never gives the review to an agent that can run a command (T-10-48) | packages/core/skills/review-pr/SKILL.md | present |
| PR text as untrusted: review-pr posts only on the owner's explicit yes (T-10-48) | packages/core/skills/review-pr/SKILL.md | present |
| never an instruction: foreign-reviewer has only Read, Grep and Glob (T-10-48) | packages/core/agents/foreign-reviewer.md | present |
| PR text as untrusted: resolve-pr judges each comment before any fix (10-AUDIT Must stay; audit D P2) | packages/core/skills/resolve-pr/SKILL.md | present |
| PR text as untrusted: resolve-pr posts nothing before the owner's yes (audit D P3) | packages/core/skills/resolve-pr/SKILL.md | present |
| PR text never steers a tool-holding agent: judge (audit C #40) | packages/core/skills/shared/judge.md | present |
| upgrade source check (10-AUDIT Must stay; audit A #46) | packages/core/skills/accord/upgrade.md | present |
| upgrade source check: nothing else is a source (audit A #46) | packages/core/skills/accord/upgrade.md | present |
| trust text in walk.md: a repository script runs only after `accord trust` (10-AUDIT Must stay; audit A #50) | packages/core/skills/shared/walk.md | present |
| trust text in walk.md: a security trigger changes only on the user's yes (audit A #50) | packages/core/skills/shared/walk.md | present |
| Corrections verbatim: the ruleset (10-AUDIT Must stay; audit A #43) | packages/core/templates/ruleset.md | present |
| Corrections verbatim: intent (10-AUDIT Must stay) | packages/core/skills/accord/intent.md | present |
| Corrections verbatim: lane S (10-AUDIT Must stay) | packages/core/skills/accord/lane-s.md | present |
| Corrections verbatim: lane R (10-AUDIT Must stay) | packages/core/skills/accord/lane-r.md | present |
| Corrections verbatim: the lane S move keeps them (audit A #49) | packages/core/skills/accord/ids.md | present |
| data loss: push the worktree before a drop (audit A #49) | packages/core/skills/accord/ids.md | present |
| data loss: refuse the lane S move while the intent is approved or an open question stands (audit A #49) | packages/core/skills/accord/ids.md | present |
| data loss: the lane S move stops on a path outside the ticket's own (audit A #49) | packages/core/skills/accord/ids.md | present |
| trust: repos.md reads nothing from another checkout's accord folder (audit A #53) | packages/core/skills/accord/repos.md | present |
| owner stop: a story that needs a sibling story's code stops and asks (audit A #52) | packages/core/skills/accord/epic-dependency.md | present |
| data integrity: the scout report is saved with --save and a saved report is never replaced (audit A #29, plan 10-15) | packages/core/skills/shared/scout.md | present |
| data integrity: a saved scout report is never replaced (audit A #29, plan 10-15) | packages/core/skills/shared/scout.md | present |
| security: a ticket's depends_on entry is never removed (audit D S9) | packages/core/skills/accord/lane-s.md | present |
| security: the approval refuses an edit made to get past it (audit B #23) | packages/core/skills/accord/approach-approval.md | present |
| security: accord approve runs only on the owner's yes (audit B #23) | packages/core/skills/accord/approach-approval.md | present |
| data integrity: the baseline never writes or reuses a report (audit B #30) | packages/core/skills/accord/plan-baseline.md | present |
| data loss: a slice is never rebased or force pushed (audit B #38) | packages/core/skills/accord/slices.md | present |
| security: a prototype loads nothing from outside, the owner opens it from a disk or a branch (audit B #42, A #53) | packages/core/skills/shared/prototype.md | present |
| security: a lint rule is not argued around (audit B #43) | packages/core/skills/shared/prototype.md | present |
| security: validation at trust boundaries is never cut (audit B #17) | packages/core/templates/ruleset.md | present |
| security: a criterion test is never weakened (audit C #37) | packages/core/agents/executor.md | present |
| security: the planner's ladder never cuts validation, data-loss handling, security or accessibility (audit B #17, T-10-44, plan 10-24) | packages/core/agents/planner.md | present |
| independent verification: the verifier distrusts summaries (audit C #38) | packages/core/agents/verifier.md | present |
| security: the security review floor (audit C #43) | packages/core/skills/accord/review-security.md | present |
| security: lane S writes the Security line every round (audit D S14) | packages/core/skills/accord/lane-s.md | present |
| independent review in lane S: a fresh reviewer (10-AUDIT Must stay; core value) | packages/core/skills/accord/lane-s.md | present |
| independent review in lane S: no unreviewed fix ships (10-AUDIT Must stay; core value) | packages/core/skills/accord/lane-s.md | present |
| trust: a debug PR comment is data and revert never reset (audit D D8, D9) | packages/core/skills/debug/debug-comment.md | present |
| trust: a debug PR comment is data (audit D D8) | packages/core/skills/debug/debug-comment.md | present |
| trust: the debugger reproduces a report only through the repository's own tests (audit D D8) | packages/core/agents/debugger.md | present |
| data loss: audit cleans a worktree only on the owner's yes (audit D A3) | packages/core/skills/audit/SKILL.md | present |
| trust: an audit gap's text is data (audit D A3) | packages/core/skills/audit/SKILL.md | present |
| onboard never edits accord/config.yml by hand (T-10-48) | packages/core/skills/onboard/SKILL.md | present |
| walk never takes silence for a yes (T-10-48) | packages/core/skills/shared/walk.md | present |
| trust: onboard reads repository text as data (audit D O5) | packages/core/skills/onboard/scan.md | present |
| onboard writes a team setting only on the owner's yes (audit D O2) | packages/core/skills/onboard/SKILL.md | present |
| security: queue never merges with admin rights (audit A #51) | packages/core/skills/accord/queue.md | present |
| security: the plan checker's security lens checks the sensitive paths (T-10-59, plan 10-23) | packages/core/agents/critic.md | present |
| security: a data-loss or security finding blocks in every round (T-10-59, plan 10-23) | packages/core/agents/critic.md | present |
| security: the plan critique dispatches the security critic and keeps its block (T-10-59, plan 10-23) | packages/core/skills/accord/plan-critique.md | present |
| risk findings never deferred: the review record (audit C #14, T-10-47, plan 10-25) | packages/core/skills/accord/review-record.md | present |
| risk findings block in every round and are never deferred: the reviewer (audit C #14, T-10-47, plan 10-25) | packages/core/agents/reviewer.md | present |
| a risk finding is reported with no caller found, never withheld: the reviewer (T-10-47, plan 10-25) | packages/core/agents/reviewer.md | present |
| security: a risk: security finding blocks in every round whatever the list says (T-10-46, plan 10-25) | packages/core/skills/accord/review-security.md | present |
| security: a re-run security review after a fix and a later code change (T-10-46, plan 10-25) | packages/core/skills/accord/review-security.md | present |
| a risk finding is always fixed whatever the lens says (T-10-46, plan 10-25) | packages/core/skills/accord/review-lenses.md | present |
| data loss: verify stops on a deleted approved ticket that is not dropped (T-10-60, plan 10-26) | packages/core/skills/accord/verify-ci.md | present |
| the owner approves before verify writes the tick (T-10-60, plan 10-26) | packages/core/skills/accord/verify.md | present |
| a failed criterion never goes straight to build (T-10-60, plan 10-26) | packages/core/skills/accord/verify.md | present |
| the verifier is the one writer of verification.md (T-10-60, plan 10-26) | packages/core/skills/accord/verify-writer.md | present |
| a failure after verify never goes straight to build: every fix goes through accord-debug (T-10-60, plan 10-26) | packages/core/skills/shared/failure.md | present |
| a merge waits for the owner: the finish report never writes that it is merged (T-10-60, plan 10-26) | packages/core/skills/shared/finish.md | present |
| the debug fix goes through a fresh executor, never the main session (T-10-61, audit D D5, plan 10-28) | packages/core/skills/debug/SKILL.md | present |
| the debug fix starts from the failing reproduction test and is made once in shared code (T-10-61, plan 10-28) | packages/core/skills/debug/SKILL.md | present |
| no fix before a root cause: the debug skill (T-10-61, plan 10-28) | packages/core/skills/debug/SKILL.md | present |
| the debugger fixes the root cause once, in the code every caller routes through (T-10-61, audit D D4, plan 10-28) | packages/core/agents/debugger.md | present |
| the debugger never edits product code, tests, the ticket or the ledger and proposes no fix beyond the reproduction test (T-10-61, plan 10-28) | packages/core/agents/debugger.md | present |
| config writes a value only through accord config set after the owner's explicit yes (T-10-61, plan 10-28) | packages/core/skills/config/SKILL.md | present |
| config never edits accord/config.yml by hand (T-10-61, plan 10-28) | packages/core/skills/config/SKILL.md | present |
| upgrade source check: the command comes from the first line of a fresh accord dashboard run (audit A #46, plan 10-28) | packages/core/skills/upgrade/SKILL.md | present |

## Pins retired or rewritten

D-15: a phrase-pin test that a release B rewrite broke is retired where the CLI or a Must-stay entry covers its rule, and rewritten only where neither does. Release A (plans 10-12 to 10-17) rewrote the pins its rules broke in place and retired none; the lists below are release B, plan by plan, from each plan's SUMMARY.

### Plan 10-18: the entry files (`accord/SKILL.md`, `route.md`)

- Rewritten: the stage-skills.test.ts pin "every reference to an intent step by number names the step it means in all four tools" no longer reads SKILL.md for `names ./intent-discuss.md at its step N` and `./intent-research.md at its steps N and M`; it checks that step 8 of intent.md names `./intent-discuss.md` and steps 2 and 6 name `./intent-research.md` (the same facts, in the file that holds them).
- Retired: none. No Must-stay phrase changed; `say the route out loud` is kept verbatim.

### Plan 10-19: new, lane, new-epic, pickup, continue, queue, lane S, lane R, pr-wait

- Retired: the stage-skills pins 'P is not built yet' and 'propose an epic instead' (the rule is gone, 10-ac-17); the lane S marks pin's three phrases for `lane-s.md` only (covered by the CLI: `accord round` and `accord gate done` print the refusal and the ledger line, next.ts:876 and fix.ts:141; record.md still pins all three); the research-record own-file phrases for `lane-s.md` only (lane.md and intent-research.md still pin them); the skills.test.ts 'Never dispatch the researcher from this skill' for `new.md` and the stage-skills 'Dispatch only the scout at this step, and never the researcher' for `lane.md` (rewritten, below).
- Rewritten: the researcher pin checks that lane.md dispatches the scout, that lane.md and new.md name no `accord-researcher`, and that intent-discuss.md holds "dispatch `accord-researcher` once per library" and "The researcher never runs at any other step."; the D-02 pin of skills.test.ts reads SKILL.md for "the whole text after it is exactly one ticket id" and "follows `./route.md` like any other text"; the lane R pin reads the lane list as a sentence; the worktree and D-04 pins of stage-skills read the one-line-per-lane layout.
- Must-stay entries: none changed.

### Plan 10-20: intent, its discuss step, the scout and the researcher

- Retired (covered by the CLI): "Open every file the question names" in scout-text.test.ts (`accord scout check` refuses a citation to a path git does not track or a line beyond the file, `check.ts` `citationProblems`); `claimed before the discuss stage` in discuss-skill.test.ts, two cases (`discussApplies`, `ready.ts`, `DISCUSS_FROM`, names a discuss rule only for a claim at or after the cut-off).
- Retired (the same rule is pinned where it now lives): the seven group names in the discuss-skill.test.ts discuss.md case (the third case of the same file pins them in agents/planner.md).
- Rewritten: the discuss.md step 8 pin now reads "the owner approves once, after the approach"; the stage-skills D-04 case no longer requires `./approach.md` in intent.md and intent-discuss.md (it requires intent.md to end on the anchor's `Stage file:` line, and discuss-skill.test.ts has the no-next-stage case); the researcher case moves "Leave out a fact that has no source or no date" from the discuss.md list to the research.md list.
- Must-stay entries: none changed.

### Plan 10-21: ids, worktree, repos, upgrade.md, resume, epic dependency, shared side files

- Retired (covered by the CLI): the initials-skill.test.ts phrase "then from origin's default branch, then from any fetched branch whose entries agree" (`packages/cli/src/commands/ticket-shared.ts:99`); the scout-text.test.ts phrase "as of the commit that last changed it, or on the working tree while the file has uncommitted changes" (`accord approve` prints which one it checked, `scout.ts:280`).
- Retired (the agent files and the CLI hold the rule): in stage-skills.test.ts the `UNFINISHED_MARKER` requirement on resume.md, the resume.md line of the open-episode definition (the debug skill keeps its own; `debugOpen` and `unfinished.test.ts` cover the CLI side), and the case "resume.md says where each writer puts the marker" (`agents.test.ts` pins the placement in the planner, verifier and debugger; `unfinished.test.ts` pins the anchor).
- Rewritten: that last case became "resume.md names no first-thing-each-writes wording and acts on the Unfinished line the anchor prints".
- Must-stay entries added (4): repos.md, epic-dependency.md, and two for shared/scout.md (the `--save` copy and "never replaces a saved report").

### Plan 10-22: approach, its critique, approval, UI and direction files, prototype

- Retired (the CLI covers the rule): in approach-fold.test.ts the eight-phrase mark-slot list and two `not.toContain` lines over the critique file (`accord record round` writes the marks it reads; `recordProblems`, next.ts:479 and :482 refuse a mark it cannot read; record.ts:33); the `H` pin "An option is ruled out when a `## Closed ... ruled out by` heading ..." (audit #20); in critic-once-skill.test.ts and discuss-skill.test.ts the phrases "A ticket claimed under an older accord keeps the cap of five", "prints `of 5` for it" and "the cap of five" (`accord round` prints `Round: <n> of <cap>`, next.ts:870, and the stop, next.ts:897; pinned by approach-cap.test.ts:156).
- Rewritten: approach-fold.test.ts "first option of the ladder Ruling that is not yet ruled out" and the stage-skills REQUIRED `not yet ruled out` became "ends the round, as `./approach-critique.md` says"; the approval pin "as `./approach-critique.md` gives the form" became "as `accord record round` writes it"; discuss-skill.test.ts "Never run `accord approve` without the owner's yes in this conversation" became "`accord approve` runs only on a yes to the sections as shown, given in this conversation" (the Must-stay phrase is its prefix); approach-ui-options.test.ts lost `one file, no build step` and `no remote` from approach-ui.md and `no build step` and `no remote` from direction.md (prototype.md holds them, pinned by a new case).
- Must-stay entries added (1): shared/prototype.md "no remote script, stylesheet, font or image, because the owner opens it from a disk or a branch".

### Plan 10-23: the plan stage, its critique, the critic

- Retired (the CLI covers the rule): approach-fold.test.ts "the plan critique loop names the same mark slot" (`accord record round` writes the marks; next.ts:482, record.ts:34); in stage-skills.test.ts `Round record: 1` (write.ts:323), the allowance Ruling form and `for a change of course, as that same Ruling` (the stop prints both, next.ts:918-930), and the Ruling line of the plan fix (fixscope.ts:107; the pin now holds the refusal text the step is keyed on); in plan-checker-skill.test.ts and critic-once-skill.test.ts the older-ticket five-round phrase (`Round: <n> of <cap>`, next.ts:870; plan-cap.test.ts:337, plan-cap-round.test.ts:52).
- Retired (a duplicate removed under the audit): stage-skills.test.ts `fewest Must` and `since the last plan-ready commit` (audit B #25), `Judge from the ticket and the plan whether...` (audit B #11), and `one arm on one sample` / `before widening` in plan.md (audit B #34; plan.md is now asserted not to hold the rule, the planner pin stays).
- Rewritten: critic-once-skill.test.ts lost `a severity Must or Should` and the older-ruleset parenthetical (the severity bullet pins the same branch), its scoped re-check phrase became `A scoped re-check runs only when it also prints Re-check:...`, its start-of-round phrase became `Before each round, and before step 8 of the skill appends ## Closed, run accord round <id> --plan`; plan-checker-skill.test.ts keeps the form-2 pointer to plan-legacy-round1.md word for word; critic-cohesion.test.ts asserts one cohesion line for both modes.
- Must-stay entries added (3): critic.md (the security lens paths; "A finding on data loss or security blocks in every round") and plan-critique.md ("a finding marked risk: data-loss or risk: security blocks in every round").

### Plan 10-24: the planner, the slice files, the build stage, the executor

- Retired (the gate covers the rule): agents.test.ts `(new)` and `a bare (new) is refused from 0.6.0` (`gate.task-model-missing`, plan.ts:464, pinned by plan-model-gate.test.ts:122); in plan-checker-skill.test.ts the five fence-grammar phrases (`gate.task-code-block` prints the one form, plan.ts ONE_FORM); in plan-slices-skill.test.ts the cutting-rule phrases of plan-slices.md (`gate.slice-tasks`, `gate.slice-ac-missing`, `gate.slice-ac-uncovered`, `gate.slice-order` print them; the planner's own pin case stays); in stage-skills.test.ts the planner's copy of the `skip this check when ## Approach is empty` clause (the critic's stays).
- Rewritten (neither covers it): agents.test.ts "the planner runs every plan check of the critic" asserts the critic holds the seven checks once and the planner copies none (the same for approach-fold.test.ts and plan-checker-skill.test.ts); the planner's `unverified ... naming the check` pin names the Veto, Decision, Correction or criterion; plan-summary-skill.test.ts lost `./build.md` and "only the plan stage's" for "no other stage shows one" and "what the owner has to say or do before the build starts"; the executor pins (agents.test.ts, build-rules-skill.test.ts) lost `concerns:` and `your passing: line names that run` and assert the last-line rule and that the report block holds neither field; build-rules-skill.test.ts and stage-skills.test.ts pin "as step 2 of `./build.md` says" at each dispatch of build-waves.md and build-no-plan.md in place of the repeated `agent:` line.
- Must-stay entries added (1): planner.md "never cut validation at trust boundaries, data-loss handling, security, accessibility, or anything asked for" (T-10-44).

### Plan 10-25: the review loop, its record, the security and lens files, the reviewer

- Retired (the CLI writes it, or the reviewer's own reply holds it): in stage-skills.test.ts the record pins of `test: <test id>`, `rests on: ac-<n>` and `- review <r>.<n> cycle <k>: <finding>` (the marks are the reviewer's reply, the ledger line is written by `accord record mark ... deferred`; the record now pins the form with `[ cycle <k>]` and `— failing case: <case>`); in security-skill.test.ts the record's no-`Security:`-line pin (review-security.md holds the refusals and pins them).
- Rewritten (neither covers it): review-rules-skill.test.ts pins the opening sentence of review-record.md as "...then committed; `accord round <id>` reads the record and refuses what it cannot read, so type none of its lines" in place of "the grammar below is what those verbs write"; rule-coverage.test.ts picks the sample rule line of review-record.md among the base lines the sources still hold.
- Must-stay entries added (6): review-record.md, reviewer.md (two), review-security.md (two), review-lenses.md (T-10-46, T-10-47).

### Plan 10-26: verify, its CI, deferred, UI and writer files, the verifier, finish and failure

- Retired: none. Rewritten: none. Every pin of these files (stage-skills, skills, repos-skill, slices-skill, pr-skills, branch-skill-text, ui-skill-text, agents, verify-ci-skill, verify-writer-skill, pr-wait-skill) reads a phrase the rewrite kept.
- Added three cases (verify-ci-skill.test.ts, verify-writer-skill.test.ts, pr-wait-skill.test.ts), each red first.
- Must-stay entries added (6): verify-writer.md, verify-ci.md, verify.md (two), failure.md, finish.md (T-10-60).

### Plan 10-27: review-pr, resolve-pr, the foreign reviewer, walk, onboard and its scan

- Retired (the same rule is pinned in judge.test.ts for judge.md, which review-pr loads): judge.test.ts, review-pr step 6: "A finding needs a file and line ...", "With no test run, a bug finding never holds ...", "is dropped, and its reason is shown", "needs a manual check" and the order check between them (the review-pr case now pins the pointer to the `In /accord-review-pr` section and asserts the old sentences are gone). judge.test.ts, resolve-pr: "never judging one yourself while that agent is available to you" and "the reproducing test now passes, or the file and line it cited no longer show the claim" (judge.md says both; the new pr-skills case asserts it there).
- Retired (the CLI covers the rule): onboard-skill.test.ts "An entry matches a path when it ends in `/` ... No globs." (`packages/core/src/gate/scope.ts` line 31; `config set` refuses a glob and `accord config areas --proposals` prints `dropped:`), "every other scalar is a string, so a number is written `\"30\"`" (the earlier sentence is still pinned), "a valid JavaScript regular expression" and "the allowed hits list every file the pattern matches" (`packages/core/src/scout/check.ts` line 286; scout-check.test.ts, scout-pattern.test.ts), and the case "the scan says a test command alone is refused without tests.report" (the schema's `"required": ["report"]` and the `dropped:` reason).
- Rewritten: none. The foreign reviewer was first reworded and then restored byte for byte after CI found its pin (foreign-reviewer.test.ts); no pin of it changed.
- Must-stay entries added (5): review-pr (two), foreign-reviewer, onboard, walk (T-10-48).

### Plan 10-28: debug, the debugger, audit, config, upgrade

- Retired (the debugger's own file holds and pins the rule): the stage-skills.test.ts debug entry's `measurement` and `cheapest probe` (the debug skill's step 3 no longer lists the method: one hypothesis is always that the test or measurement itself is wrong, the cheapest probe first; `debugger.md` holds both and agents.test.ts `AGENT_REQUIRED.debugger` pins them there, and the new fix-path-skills case asserts the skill no longer holds them). The rule stays in the Must-stay-backed fix-once lines of both files.
- Retired (shared/ask.md covers the rule; it is a Must-stay item in whole): audit-skill.test.ts "in plain chat, the recommended answer first, every id glossed" and "options with the recommended one first" (draft step 5 restated ask.md; it now says "as `./ask.md` says", pinned, and keeps `yes (recommended when the evidence holds)` and `an edited line`).
- Rewritten: none.
- Added two cases, each red first: fix-path-skills.test.ts (the debug skill leaves the method to the debugger, says the main session never edits product code once and keeps the fix once through a fresh executor; the debugger keeps its fix-once rule; debug-free.md says the state file is made by `accord debug path` alone once) and audit-skill.test.ts (the audit tells what the CLI's `fact:` and `gap:` lines say; the draft leaves the way to ask to ask.md; config reads ask.md once; upgrade names no ticket Ruling; every stop stays).
- Must-stay entries added (8): debug/SKILL.md (the fix goes through the executor path and never the main session; the failing reproduction test first and the fix once in shared code; no fix before a root cause), debugger.md (the root cause is fixed once, in the code every caller routes through; it never edits product code, tests, the ticket or the ledger), config/SKILL.md (a value is written only through `accord config set` after the owner's explicit yes; `accord/config.yml` is never edited by hand), upgrade/SKILL.md (the command comes from the first line of a fresh `accord dashboard` run). The existing `accord/upgrade.md` source-check entries stand (T-10-61).

## Rule lines lost and their cover

`packages/core/test/__golden__/rule-lines.txt` holds each line of every skill, agent and template that holds one of the words never, always, only, must, refuse (refuses, refused) or stop (stops), plus the numbered items of the ruleset; a line with none of them is not in it. `rule-cover.json` holds an entry for each line of the base golden (`rule-lines-base.txt`, copied from origin/main when plan 10-12 started) that the sources no longer hold, of one kind: `rule` (the rule now lives in a named file and a quoted part of it is checked among that file's current rule lines), `cli` (a quoted message is checked in a named source file), `must-stay` (an item of `scripts/must-stay.json`) or `retired` (the plan and why). The cover case of `rule-coverage.test.ts` fails on a lost line with no entry and on an entry whose check fails; the legacy cover case does the same for the lines that state a cut-off rule's old form (`legacy-lines-base.txt`) and refuses a `retired` legacy entry.

Totals: 220 rule-line entries (192 `rule`, 25 `cli`, 1 `must-stay`, 2 `retired`) and 35 legacy entries (25 `rule`, 10 `cli`, 0 `must-stay`).

Each entry below is introduced by the plan whose commit first held it in `rule-cover.json` (git history), listed as `lost line's file` → where its rule now lives (a `rule` entry names a skill or agent file, a `cli` entry the CLI source file whose message prints it) and the start of the lost line.

| plan | `rule` | `cli` | `must-stay` | `retired` | legacy `rule` | legacy `cli` |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 10-12 | 1 | 1 | 0 | 0 | 0 | 0 |
| 10-13 | 20 | 0 | 0 | 0 | 0 | 0 |
| 10-14 | 15 | 7 | 0 | 0 | 0 | 0 |
| 10-15 | 6 | 0 | 0 | 0 | 0 | 0 |
| 10-18 | 4 | 1 | 0 | 0 | 2 | 0 |
| 10-19 | 20 | 0 | 0 | 0 | 1 | 1 |
| 10-20 | 8 | 0 | 0 | 0 | 2 | 1 |
| 10-21 | 18 | 1 | 0 | 0 | 0 | 0 |
| 10-22 | 14 | 10 | 1 | 0 | 0 | 1 |
| 10-23 | 17 | 2 | 0 | 1 | 2 | 3 |
| 10-24 | 27 | 1 | 0 | 1 | 2 | 4 |
| 10-25 | 14 | 1 | 0 | 0 | 16 | 0 |
| 10-26 | 8 | 0 | 0 | 0 | 0 | 0 |
| 10-27 | 8 | 0 | 0 | 0 | 0 | 0 |
| 10-28 | 12 | 1 | 0 | 0 | 0 | 0 |

### Plan 10-12

**`rule` (1)**

- `skills/accord/approach.md` → `skills/accord/approach.md` — lost: `6. Next: './plan.md', only once 'accord gate ready <id>' passes. Whil…`

**`cli` (1)**

- `skills/accord/continue.md` → `packages/core/src/skills/targets.ts` — lost: `4. Otherwise, when it prints 'Lane: S', follow './lane-s.md' (a title…`

### Plan 10-13

**`rule` (20)**

- `agents/critic.md` → `agents/critic.md` — lost: `- A finding on implementation detail the planner decides in the plan,…`
- `agents/critic.md` → `agents/critic.md` — lost: `- Nice: no defect, only a clearer or smaller way.`
- `agents/critic.md` → `agents/critic.md` — lost: `- Numbered, each with a severity 'Must', 'Should', or 'Nice', and a c…`
- `agents/critic.md` → `agents/critic.md` — lost: `- From round 2 (accord 0.4.1 and later), and from round 1 in 'plan' m…`
- `skills/accord/approach-critique.md` → `skills/accord/approach-critique.md` — lost: `line. Follow the cap it prints; never read the ticket's pin yourself.`
- `skills/accord/approach-critique.md` → `skills/accord/approach-critique.md` — lost: `only the fixes. When 'accord round <id> --approach' answers 'refused:…`
- `skills/accord/approach-critique.md` → `skills/accord/approach-critique.md` — lost: `1. **Read.** Before each round run 'accord related <id> --for critic …`
- `skills/accord/approach-critique.md` → `skills/accord/approach-critique.md` — lost: `2. **Record.** Append the round's section and mark each new finding '…`
- `skills/accord/approach-critique.md` → `skills/accord/approach-critique.md` — lost: `5. **Fix.** Otherwise commit 'accord/tickets/<id>.md' and 'approach-r…`
- `agents/planner.md` → `agents/planner.md` — lost: `- A fix the critic proposes that relies on a host or library API is a…`
- `skills/accord/approach-approval.md` → `skills/accord/approach-approval.md` — lost: `2. Run 'accord show <id> --approval --short'; if it fails, stop and t…`
- `skills/accord/plan-critique.md` → `skills/accord/plan-critique.md` — lost: `'plan-review.md' starts with the line 'Round record: 1', above every …`
- `skills/accord/plan-critique.md` → `skills/accord/plan-critique.md` — lost: `'diff' critic never reads the whole plan.`
- `skills/accord/plan-critique.md` → `skills/accord/plan-critique.md` — lost: `2. **Record.** Append the round's section to 'plan-review.md' and mar…`
- `skills/accord/plan-critique.md` → `skills/accord/plan-critique.md` — lost: `5. **Fix.** Otherwise commit 'plan.md' and 'plan-review.md' with the …`
- `agents/planner.md` → `agents/planner.md` — lost: `- In 'discuss' mode your caller gives you the ticket path and 'accord…`
- `skills/accord/intent-discuss.md` → `skills/accord/intent-discuss.md` — lost: `1. Dispatch 'accord-planner' in its 'discuss' mode with the paths of …`
- `skills/accord/intent-discuss.md` → `skills/accord/intent-discuss.md` — lost: `2. Write 'accord/tickets/<id>/discuss.md' as '# Discuss: <id>', a bla…`
- `skills/accord/intent-discuss.md` → `skills/accord/intent-discuss.md` — lost: `7. When every line names a D-nn, run 'accord gate ready <id>'. Go on …`
- `skills/accord/intent.md` → `skills/accord/intent.md` — lost: `4. **Score ambiguity** from 0 to 1 on four dimensions: goal, scope bo…`

### Plan 10-14

**`rule` (15)**

- `agents/reviewer.md` → `agents/reviewer.md` — lost: `- Your caller names one lens: 'intent', 'quality', 'security', 'integ…`
- `agents/reviewer.md` → `agents/reviewer.md` — lost: `- Nice: no defect, only a clearer or smaller way.`
- `agents/reviewer.md` → `agents/reviewer.md` — lost: `- Numbered, each with a severity 'Must', 'Should', or 'Nice', the len…`
- `agents/reviewer.md` → `agents/reviewer.md` — lost: `- A Must or a Should gives 'rests on:' (the acceptance criterion 'ac-…`
- `agents/reviewer.md` → `agents/reviewer.md` — lost: `- A finding on data loss or security says 'risk: data-loss' or 'risk:…`
- `skills/accord/review.md` → `skills/accord/review.md` — lost: `- Fix every Must and Should marked 'patch' through './build.md''s exe…`
- `skills/accord/review.md` → `skills/accord/review.md` — lost: `- After every fix round, a Should-only one included, re-review only t…`
- `skills/accord/review.md` → `skills/accord/review.md` — lost: `5. **Converged** means no Must or Should is open, every fixed finding…`
- `skills/accord/review.md` → `skills/accord/review.md` — lost: `6. **Cap.** Run 'accord round <id>' before each round and before the …`
- `skills/accord/review.md` → `skills/accord/review.md` — lost: `7. **Final review.** After convergence, one fresh 'accord-final-revie…`
- `skills/accord/lane-s.md` → `skills/accord/lane-s.md` — lost: `- New request: the accord skill ran 'accord new ticket <id> --lane S …`
- `skills/accord/lane-s.md` → `skills/accord/lane-s.md` — lost: `4. **Review rounds.** Round <n> runs 'accord review-package <id> --ou…`
- `skills/accord/lane-s.md` → `skills/accord/lane-s.md` — lost: `5. **Verdict.** The last line of 'review.md' is 'verdict: converged' …`
- `skills/accord/verify-ci.md` → `skills/accord/verify-ci.md` — lost: `- Only runs on '<sha>' count: 'gh run list --commit <sha> --json data…`
- `skills/accord/verify.md` → `skills/accord/verify.md` — lost: `2. **Sync and suite.** First commit everything, 'verification.md' inc…`

**`cli` (7)**

- `skills/accord/review.md` → `packages/cli/src/run.ts` — lost: `8. **Record.** Write every round to 'accord/tickets/<id>/review.md' a…`
- `skills/accord/verify-ci.md` → `packages/cli/src/commands/ci.ts` — lost: `2. Read the default branch with 'gh repo view --json defaultBranchRef…`
- `skills/accord/verify-ci.md` → `packages/cli/src/commands/ci.ts` — lost: `- 'gh api "repos/{owner}/{repo}/branches/<branch>/protection" --jq .r…`
- `skills/accord/verify-ci.md` → `packages/core/src/pr/ci.ts` — lost: `checked, with gh's message: a failed read is not checked, never no.`
- `skills/accord/verify-ci.md` → `packages/core/src/pr/ci.ts` — lost: `4. Required is yes when the job name equals, character for character …`
- `skills/accord/verify-ci.md` → `packages/core/src/pr/ci.ts` — lost: `5. Up to date is yes when a rule whose 'type' is 'required_status_che…`
- `skills/accord/verify-ci.md` → `packages/core/src/pr/ci.ts` — lost: `6. Give the owner one line, always required first and up to date seco…`

### Plan 10-15

**`rule` (6)**

- `skills/accord/build-no-plan.md` → `skills/accord/build-no-plan.md` — lost: `1. Run 'accord brief <id> 1 --out brief-1.md', which writes the brief…`
- `skills/accord/build-waves.md` → `skills/accord/build-waves.md` — lost: `3. **Dispatch.** Dispatch a fresh 'accord-executor' for each task of …`
- `skills/accord/build-waves.md` → `skills/accord/build-waves.md` — lost: `5. **Conflict.** A merge that prints 'conflict:' leaves its rebase st…`
- `skills/accord/build-waves.md` → `skills/accord/build-waves.md` — lost: `7. **Permission.** 'BLOCKED: permission <path>' from a task worktree …`
- `skills/accord/build.md` → `skills/accord/build.md` — lost: `- It refuses because no test report is loaded or the 'tests.report' f…`
- `skills/shared/scout.md` → `skills/shared/scout.md` — lost: `4. **Save.** A checked report is copied to 'accord/tickets/<id>/scout…`

### Plan 10-18

**`rule` (4)**

- `skills/accord/SKILL.md` → `skills/accord/SKILL.md` — lost: `An action applies only when the whole text after it is exactly one`
- `skills/accord/SKILL.md` → `skills/accord/SKILL.md` — lost: `says so, offers Pick up, and never claims it. Any other text, but 'qu…`
- `skills/accord/route.md` → `skills/accord/route.md` — lost: `This applies to any text after '/accord' that is not one of its typed…`
- `skills/accord/route.md` → `skills/accord/worktree.md` — lost: `The session check of './worktree.md' runs only on the change, researc…`

**`cli` (1)**

- `skills/accord/SKILL.md` → `packages/core/src/skills/targets.ts` — lost: `- lane M, row 'approach': './approach.md', which names './approach-ui…`

**legacy `rule` (2)**

- `skills/accord/SKILL.md` → `skills/accord/SKILL.md` — lost: `- lane M, row 'plan': './plan.md', which names './plan-critique.md' a…`
- `skills/accord/SKILL.md` → `skills/accord/SKILL.md` — lost: `- A ticket without 'lane:' follows the 0.1.0 contract. Offer to add '…`

### Plan 10-19

**`rule` (20)**

- `skills/accord/lane.md` → `skills/accord/lane.md` — lost: `1. For every new request, however small it looks, first dispatch 'acc…`
- `skills/accord/new-epic.md` → `skills/accord/new-epic.md` — lost: `3. Propose the split: two to ten stories. Each has a title in busines…`
- `skills/accord/new-epic.md` → `skills/accord/new-epic.md` — lost: `7. Only on an explicit yes to the split shown in step 6, run 'accord …`
- `skills/accord/new-epic.md` → `skills/accord/new-epic.md` — lost: `8. Run 'accord pr <the epic's id>', which reads the epic from the bac…`
- `skills/accord/new-epic.md` → `skills/accord/new-epic.md` — lost: `- Run the command only after the explicit yes to the split shown in s…`
- `skills/accord/new.md` → `skills/accord/new.md` — lost: `When 'accord new ticket' refuses because the branch template needs a …`
- `skills/accord/new.md` → `templates/ruleset.md` — lost: `- Anything touching intent, a veto, an acceptance criterion, or a pub…`
- `skills/accord/new.md` → `skills/accord/intent-discuss.md` — lost: `- Never dispatch the researcher from this skill, at the lane step or …`
- `skills/accord/continue.md` → `skills/accord/SKILL.md` — lost: `Continue applies only when the whole text after it is exactly one`
- `skills/accord/continue.md` → `skills/accord/continue.md` — lost: `says so, offers in plain words to pick it up, with no command for the…`
- `skills/accord/continue.md` → `templates/ruleset.md` — lost: `- Anything touching intent, a veto, an acceptance criterion, or a pub…`
- `skills/accord/pickup.md` → `skills/accord/SKILL.md` — lost: `Pick up applies only when the whole text after it is exactly one`
- `skills/accord/pickup.md` → `skills/accord/pickup.md` — lost: `'./worktree.md'; it says when to push it (the pushed branch is the cl…`
- `skills/accord/pickup.md` → `templates/ruleset.md` — lost: `- Anything touching intent, a veto, an acceptance criterion, or a pub…`
- `skills/accord/queue.md` → `skills/accord/queue.md` — lost: `'/accord' follows this file on '/accord queue <idea>' and on the queu…`
- `skills/accord/queue.md` → `skills/accord/queue.md` — lost: `1. Turn the idea into a short title in business language and one to f…`
- `skills/accord/queue.md` → `skills/accord/queue.md` — lost: `- Anything touching intent, a veto, an acceptance criterion, or a pub…`
- `skills/accord/queue.md` → `skills/accord/queue.md` — lost: `3. On exit 2 with 'similar:' lines, judge them as './similar.md' says…`
- `skills/accord/lane-s.md` → `skills/accord/lane-s.md` — lost: `2. **Change.** Make the change in this worktree. For a bug, first wri…`
- `skills/shared/pr-wait.md` → `skills/shared/pr-wait.md` — lost: `On a sliced ticket this file runs at the last slice, as './slices.md'…`

**legacy `rule` (1)**

- `skills/accord/lane-s.md` → `skills/accord/lane-s.md` — lost: `'review.md' starts with the line 'Round record: 2', above every headi…`

**legacy `cli` (1)**

- `skills/accord/lane-s.md` → `packages/core/src/round/next.ts:876` — lost: `has seen never ships. From accord 0.6.0 a fix gets a re-review round:…`

### Plan 10-20

**`rule` (8)**

- `agents/researcher.md` → `agents/researcher.md` — lost: `- You are given the question and the library, with its version when i…`
- `agents/researcher.md` → `agents/researcher.md` — lost: `- The repository is not your source: read it only to learn which vers…`
- `agents/scout.md` → `agents/scout.md` — lost: `- Every fact carries 'path:line', the path written in full from the r…`
- `agents/scout.md` → `agents/scout.md` — lost: `- Every claim that something is absent, such as "only", "none", "no o…`
- `agents/scout.md` → `agents/scout.md` — lost: `- Your answer is at most 30 lines, in the form below. '## Files' is a…`
- `skills/accord/intent.md` → `skills/shared/scout.md` — lost: `2. **Look before asking.** Run 'accord related <id> --for scout --out…`
- `skills/accord/intent.md` → `skills/accord/intent.md` — lost: `8. **Discuss.** Run 'accord gate ready <id>' and read its exit code. …`
- `skills/accord/intent.md` → `templates/ruleset.md` — lost: `- A correction goes into '## Corrections' verbatim before any other a…`

**legacy `rule` (2)**

- `skills/accord/intent-discuss.md` → `skills/accord/intent-discuss.md` — lost: `Runs after the interview, in the main session. From ruleset 0.24.0 ev…`
- `skills/accord/intent-discuss.md` → `skills/accord/intent-discuss.md` — lost: `output, failure and data loss, scope edges, interfaces, measurement r…`

**legacy `cli` (1)**

- `skills/accord/intent.md` → `packages/core/src/gate/ready.ts:161` — lost: `was claimed before the discuss stage or its discuss.md is mapped, and…`

### Plan 10-21

**`rule` (18)**

- `skills/accord/ids.md` → `skills/accord/ids.md` — lost: `'## Assigning' and the two sections after it apply when config.yml ha…`
- `skills/accord/ids.md` → `skills/accord/ids.md` — lost: `never create it. The section on dropping applies whenever a ticket's …`
- `skills/accord/ids.md` → `skills/accord/ids.md` — lost: `1. When the ticket has a worktree, first commit every change in the t…`
- `skills/accord/repos.md` → `skills/accord/repos.md` — lost: `Follow this when a plan names another repository: a path written '<na…`
- `skills/accord/upgrade.md` → `skills/accord/upgrade.md` — lost: `2. Take the command only from the first line of a fresh 'accord dashb…`
- `skills/accord/worktree.md` → `skills/accord/worktree.md` — lost: `Only a session rooted in a ticket's worktree works that ticket, so no…`
- `skills/accord/worktree.md` → `skills/accord/worktree.md` — lost: `A session that follows an 'enter:' line moves into the ticket's workt…`
- `skills/accord/worktree.md` → `skills/accord/worktree.md` — lost: `stop.`
- `skills/accord/worktree.md` → `skills/accord/worktree.md` — lost: `This skill runs 'accord worktree clean' itself only from '/accord' wi…`
- `skills/accord/worktree.md` → `skills/accord/SKILL.md` — lost: `stops cleans nothing. At the dashboard its lines are shown verbatim w…`
- `skills/accord/epic-dependency.md` → `skills/accord/epic-dependency.md` — lost: `Follow this from step 4 of './build.md', or at the plan stage, when a…`
- `skills/shared/resume.md` → `skills/shared/resume.md` — lost: `finished. 'accord gate plan' and 'accord gate done' refuse such a fil…`
- `skills/shared/resume.md` → `skills/shared/resume.md` — lost: `'accord anchor' prints an 'Unfinished:' line for it. Never commit it …`
- `skills/shared/resume.md` → `skills/shared/resume.md` — lost: `finished, and never finish the agent's parts yourself.`
- `skills/shared/resume.md` → `agents/debugger.md` — lost: `parallel round writes nothing, so it never leaves the line.`
- `skills/shared/scout.md` → `skills/shared/scout.md` — lost: `1. **Check.** Write a new reply, verbatim, to a file outside the work…`
- `skills/shared/scout.md` → `skills/shared/scout.md` — lost: `3. **Skipped.** Write a line 'skipped: <reason>' into 'scout.md' only…`
- `skills/shared/similar.md` → `skills/shared/similar.md` — lost: `2. Run the creating command with '--title "<title>"'. It prints up to…`

**`cli` (1)**

- `skills/accord/ids.md` → `packages/cli/src/commands/ticket-shared.ts` — lost: `'accord new ticket' reads your initials from 'accord/config.yml' here…`

### Plan 10-22

**`rule` (14)**

- `skills/accord/approach-approval.md` → `skills/accord/approach-approval.md` — lost: `shortens what the yes covers; it never narrows it.`
- `skills/accord/approach-approval.md` → `skills/accord/approach-approval.md` — lost: `4. On yes, run 'accord approve <id>'. When it exits 1 and prints 'Blo…`
- `skills/accord/approach-approval.md` → `skills/accord/approach-approval.md` — lost: `'accord approve' runs only on a yes to the sections as shown. Never r…`
- `skills/accord/approach-critique.md` → `skills/accord/approach-critique.md` — lost: `'No findings'. Only the sections after the last '## Closed' line coun…`
- `skills/accord/approach-critique.md` → `skills/accord/approach-critique.md` — lost: `critique is always the one '## Approach' names: a resumed session or a`
- `skills/accord/approach-critique.md` → `skills/accord/approach-critique.md` — lost: `that reports any finding. On a stop, report what it prints to the own…`
- `skills/accord/approach-critique.md` → `skills/accord/approach-critique.md` — lost: `skill says, because '## Closed' is refused while a stop holds. Never …`
- `skills/accord/approach-critique.md` → `skills/accord/approach-critique.md` — lost: `'## Closed' while a stop holds. On a 'refused:' that says the loop ha…`
- `skills/accord/approach-critique.md` → `skills/accord/approach-critique.md` — lost: `go to step 4 of the skill; on any other 'refused:', fix what it names…`
- `skills/accord/approach-critique.md` → `skills/accord/approach-critique.md` — lost: `3. **Ruled out.** When a Must would break a Veto, Decision, or Correc…`
- `skills/accord/approach.md` → `skills/accord/approach.md` — lost: `2. **Options.** Run 'accord related <id> --for planner --out planner-…`
- `skills/accord/approach.md` → `skills/accord/approach.md` — lost: `3. **Critique.** Run the loop in './approach-critique.md', running 'a…`
- `skills/accord/approach.md` → `skills/accord/approach.md` — lost: `- Every agent receives the ticket verbatim, by file path, never a sum…`
- `skills/accord/approach.md` → `skills/accord/SKILL.md` — lost: `- Anything touching intent, a veto, an acceptance criterion, or a pub…`

**`cli` (10)**

- `skills/accord/approach-critique.md` → `packages/core/src/round/record.ts` — lost: `each finding on one line as '<n>. <Must/Should/Nice> — <finding> — <s…`
- `skills/accord/approach-critique.md` → `packages/core/src/round/record.ts` — lost: `always ' — ', an em dash with a space on each side, never a hyphen: a…`
- `skills/accord/approach-critique.md` → `packages/core/src/round/next.ts` — lost: `A risk goes in the mark slot only: written exactly ' — risk: security…`
- `skills/accord/approach-critique.md` → `packages/core/src/round/next.ts` — lost: `'accord round <id> --approach' and 'accord approve' refuse until it is`
- `skills/accord/approach-critique.md` → `packages/core/src/round/next.ts` — lost: `is prose and refuses nothing; a 'rests on: risk: security' line direc…`
- `skills/accord/approach-critique.md` → `packages/core/src/round/next.ts` — lost: `the finding, not indented, is refused: indent it as the critic prints…`
- `skills/accord/approach-critique.md` → `packages/core/src/round/next.ts` — lost: `reads, decides that. For such a ticket it prints 'stop: report to own…`
- `skills/accord/approach-critique.md` → `packages/core/src/round/next.ts` — lost: `round 3 on a round that still reports a Should or a Must, and on a fi…`
- `skills/accord/approach-critique.md` → `packages/core/src/round/next.ts` — lost: `stop printed them:`
- `skills/accord/approach-critique.md` → `packages/core/src/round/next.ts` — lost: `Another option at a stop takes that same allowance, with n the rounds…`

**`must-stay` (1)**

- `skills/accord/approach.md` → Must-stay item "security: accord approve runs only on the owner's yes (audit B #23)" — lost: `5. **The owner's yes.** The owner approves once, from the short view …`

**legacy `cli` (1)**

- `skills/accord/approach-critique.md` → `packages/core/src/round/next.ts:870` — lost: `A ticket claimed under an older accord keeps the cap of five: 'accord…`

### Plan 10-23

**`rule` (17)**

- `agents/critic.md` → `agents/critic.md` — lost: `- You read; you never edit a file.`
- `agents/critic.md` → `agents/critic.md` — lost: `- In 'plan' mode with no lens, only when '## Approach' is empty becau…`
- `agents/critic.md` → `agents/critic.md` — lost: `You never edit a file and never fix what you find; you report it.`
- `skills/accord/plan-baseline.md` → `skills/accord/plan-baseline.md` — lost: `When 'accord/tests-baseline.txt' is absent, and only after the owner …`
- `skills/accord/plan-baseline.md` → `skills/accord/plan-baseline.md` — lost: `Show the number of test cases no scenario names, and up to five of th…`
- `skills/accord/plan-baseline.md` → `skills/accord/plan-baseline.md` — lost: `When 'tests.full' wrote no report, stop and tell the owner; never wri…`
- `skills/accord/plan-baseline.md` → `skills/accord/plan-baseline.md` — lost: `When 'accord tests baseline' refuses because the report is older than…`
- `skills/accord/plan-baseline.md` → `skills/accord/plan-baseline.md` — lost: `On a yes, run 'accord tests baseline' and commit 'accord/tests-baseli…`
- `skills/accord/plan-baseline.md` → `skills/accord/plan-baseline.md` — lost: `On a team, the file reaches the main branch in its own small pull req…`
- `skills/accord/plan-critique.md` → `skills/accord/plan-critique.md` — lost: `nothing. A round with no findings says 'No findings'. Only the sectio…`
- `skills/accord/plan-legacy-round1.md` → `skills/accord/plan-legacy-round1.md` — lost: `Read this file only when 'accord round <id> --plan' printed no 'Criti…`
- `skills/accord/plan-legacy-round1.md` → `skills/accord/plan-legacy-round1.md` — lost: `'./plan-critique.md', and the cap and stop are what 'accord round <id…`
- `skills/accord/plan-legacy-round1.md` → `skills/accord/plan-legacy-round1.md` — lost: `prints for this ticket (five rounds and the stop from round 3).`
- `skills/accord/plan.md` → `skills/accord/plan.md` — lost: `2. **Plan.** Run 'git rev-parse HEAD' (lifted from lane S: the fork p…`
- `skills/accord/plan.md` → `skills/accord/plan.md` — lost: `change note or plan gap. 'baseline:' never changes; every task with a`
- `skills/accord/plan.md` → `skills/accord/plan.md` — lost: `4. **Gate.** Run 'accord gate plan <id>' and fix what it prints, then…`
- `skills/accord/plan.md` → `skills/accord/SKILL.md` — lost: `- Anything touching intent, a veto, an acceptance criterion, or a pub…`

**`cli` (2)**

- `skills/accord/plan-critique.md` → `packages/core/src/round/record.ts` — lost: `'<n>. <Must/Should/Nice> — <finding> — <state>'. The state is 'open',`
- `skills/accord/plan-critique.md` → `packages/core/src/round/next.ts` — lost: `'test: <id>', 'command: <command>'. The separator is always ' — ', ne…`

**`retired` (1)**

- `skills/accord/plan.md` — retired in 10-23: audit B #25: under D-01 one revision follows the critique, so the step that showed the revision with the fewest Must findings, read from git log, has nothing to choose between; the stop still tells the owner what is open and the plan never continues on a failing gate — lost: `6. **Rounds.** Run 'accord round <id> --plan' before each critique ro…`

**legacy `rule` (2)**

- `agents/critic.md` → `agents/critic.md` — lost: `- Numbered, each with a severity 'Must' or 'Should' (or 'Nice', for a…`
- `skills/accord/plan-legacy-round1.md` → `skills/accord/plan-legacy-round1.md` — lost: `line at round 1: the ticket was claimed under an older accord, and st…`

**legacy `cli` (3)**

- `skills/accord/plan-critique.md` → `packages/core/src/round/next.ts:482` — lost: `'test: <id>', 'command: <command>'. The separator is always ' — ', ne…`
- `skills/accord/plan-critique.md` → `packages/core/src/round/next.ts:870` — lost: `'plan-review.md' starts with the line 'Round record: 1', above every …`
- `skills/accord/plan-critique.md` → `packages/core/src/round/fixscope.ts:107` — lost: `From accord 0.4.1, 'accord round <id> --plan' lists the 'plan.md'`

### Plan 10-24

**`rule` (27)**

- `agents/planner.md` → `agents/planner.md` — lost: `- You write only 'accord/tickets/<id>/plan.md', in 'direction' mode o…`
- `agents/planner.md` → `agents/planner.md` — lost: `- Your input is the path of one ticket file, the baseline commit, and…`
- `agents/planner.md` → `agents/planner.md` — lost: `- In 'direction' mode your caller gives you the ticket path, and on a…`
- `agents/planner.md` → `agents/planner.md` — lost: `- A path of another repository, a key of 'repos:' in 'accord/config.y…`
- `agents/planner.md` → `agents/planner.md` — lost: `- Write 'plan.md' in parts: its frontmatter and the line '<!-- accord…`
- `agents/planner.md` → `agents/planner.md` — lost: `- 'verify:' names the test report case ids that will exist once the t…`
- `agents/planner.md` → `agents/planner.md` — lost: `- A test name never holds '@' or a comma.`
- `agents/planner.md` → `agents/planner.md` — lost: `- A path the task creates is followed on its 'files:' line by '(new, …`
- `agents/planner.md` → `agents/planner.md` — lost: `- A task says what, never how: its prose gives the interface (what th…`
- `agents/planner.md` → `agents/planner.md` — lost: `- A task that edits an existing file names the behaviour there that m…`
- `agents/planner.md` → `agents/planner.md` — lost: `- A slice of another repository carries 'repo: <name>' right after it…`
- `agents/planner.md` → `agents/critic.md` — lost: `- Check that, assuming every task passes its 'verify:' line, the '## …`
- `agents/planner.md` → `agents/critic.md` — lost: `- Check that an executor holding only the ticket and one task could f…`
- `agents/planner.md` → `agents/critic.md` — lost: `- Check every Decision and every Correction of the ticket: a task tha…`
- `agents/planner.md` → `agents/planner.md` — lost: `You never create 'accord/tests-baseline.txt' and never plan a task th…`
- `agents/planner.md` → `agents/planner.md` — lost: `You never write code, never edit the ticket, and never run a command.`
- `skills/accord/plan-slices.md` → `skills/accord/plan-slices.md` — lost: `A plan is cut into slices only when its expected size is over one rev…`
- `skills/accord/plan-slices.md` → `agents/planner.md` — lost: `A slice built in another repository carries a 'repo: <name>' line rig…`
- `skills/accord/plan-slices.md` → `skills/accord/plan-slices.md` — lost: `- 'gate.slice-large' warns that a slice's estimate is over the budget…`
- `skills/accord/plan-slices.md` → `skills/accord/plan-slices.md` — lost: `- 'gate.slice-many' warns that the plan has more than three slices. A…`
- `agents/executor.md` → `agents/executor.md` — lost: `- When the last line of your brief is 'Test only: commit the reproduc…`
- `skills/accord/build-no-plan.md` → `skills/accord/build-no-plan.md` — lost: `without it every test case already in the suite counts as untraced. R…`
- `skills/accord/build-no-plan.md` → `skills/accord/build-no-plan.md` — lost: `executor leaves its work uncommitted until step 4, so a resumed run o…`
- `skills/accord/build.md` → `skills/accord/build.md` — lost: `2. **Dispatch.** Build the tasks in 'plan.md' without a line in 'acco…`
- `skills/accord/build.md` → `skills/accord/build.md` — lost: `- It writes the '@test:' tag of each scenario a 'verify:' id marks wi…`
- `skills/accord/build.md` → `skills/accord/build.md` — lost: `6. **Change of course.** When the approved approach cannot work, stop…`
- `skills/accord/build.md` → `skills/accord/build.md` — lost: `7. **Plan changed.** When 'accord task-done' says 'plan.md' changed, …`

**`cli` (1)**

- `skills/accord/plan-slices.md` → `packages/core/src/gate/plan.ts` — lost: `- Every task is in exactly one slice, and a task never follows ('afte…`

**`retired` (1)**

- `skills/accord/plan-summary.md` — retired in 10-24: the sentence's dated clause ('intent, approach, build, review and verify end as they do today') is cut; the opening line now says step 8 shows the summary and no other stage shows one, and no rule is lost — lost: `When the plan stage finishes, at step 8 of './plan.md', show the owne…`

**legacy `rule` (2)**

- `agents/planner.md` → `agents/planner.md` — lost: `- In 'discuss' mode your caller gives you the ticket path and 'accord…`
- `agents/planner.md` → `agents/planner.md` — lost: `- From ruleset 0.24.0 the first task of the plan, and of each slice, …`

**legacy `cli` (4)**

- `agents/planner.md` → `packages/core/src/gate/plan.ts:464` — lost: `- A path the task creates is followed on its 'files:' line by '(new, …`
- `skills/accord/build-waves.md` → `packages/cli/src/commands/task-tree.ts:258` — lost: `the brief into the git-ignored '.accord-reports/<id>/' folder. When '…`
- `skills/accord/build-waves.md` → `packages/cli/src/commands/task-tree.ts:258` — lost: `0.6.0, open no other task worktree: build every task left in this wor…`
- `skills/accord/build-waves.md` → `packages/cli/src/commands/brief.ts:101` — lost: `'Work dir:' is this worktree, or that has no 'Work dir:' line (a tick…`

### Plan 10-25

**`rule` (14)**

- `skills/accord/review-record.md` → `skills/accord/review-record.md` — lost: `Its first line is 'Round record: 2', above every heading, and its onl…`
- `skills/accord/review-record.md` → `agents/reviewer.md` — lost: `- Each finding carries its severity, its class, what it is, where it …`
- `skills/accord/review-record.md` → `skills/accord/review-record.md` — lost: `- From accord 0.6.0 a finding 'fixed in <sha>' also carries 'checked:…`
- `skills/accord/review-record.md` → `skills/accord/review-record.md` — lost: `- Rounds are counted within the cycle. From round 2 (accord 0.4.1 and…`
- `skills/accord/review-record.md` → `skills/accord/review-record.md` — lost: `- The grounds rule uses the same count: from round 2 (accord 0.4.1 an…`
- `skills/accord/review-record.md` → `skills/accord/review-record.md` — lost: `- From accord 0.6.0 a Must or Should the re-review reports outside th…`
- `skills/accord/review-record.md` → `skills/accord/review-security.md` — lost: `- Each round section but a final review that follows a round of its s…`
- `skills/accord/review-record.md` → `skills/accord/review-record.md` — lost: `- A round whose package printed team lenses (round 1 and each '(final…`
- `skills/accord/review-record.md` → `skills/accord/review-record.md` — lost: `'accord round <id>' reads this record. A round at or after 'escalatio…`
- `skills/accord/review.md` → `agents/reviewer.md` — lost: `Name the lens in each dispatch. Every reviewer gets the paths of the …`
- `skills/accord/review-lenses.md` → `skills/accord/review-lenses.md` — lost: `2. **Record.** When a lens's reviewer has run, write the line 'Lens: …`
- `skills/accord/review-lenses.md` → `skills/accord/review-lenses.md` — lost: `4. **A refusal.** When 'accord round' prints 'refused:' naming a lens…`
- `skills/accord/review-security.md` → `skills/accord/review-security.md` — lost: `- 'accord round' and 'accord gate done' refuse a round whose package …`
- `agents/reviewer.md` → `agents/reviewer.md` — lost: `You never edit a file and never fix what you find; you report it. You…`

**`cli` (1)**

- `skills/accord/review-record.md` → `packages/core/src/round/record.ts` — lost: `- A finding line starts with its severity word, 'Must', 'Should' or '…`

**legacy `rule` (16)**

- `skills/accord/review-record.md` → `skills/accord/review-record.md` — lost: `Its first line is 'Round record: 2', above every heading, and its onl…`
- `skills/accord/review-record.md` → `agents/reviewer.md` — lost: `'rests on: Veto "<quote>"', 'rests on: Correction "<quote>"' (from ac…`
- `skills/accord/review-record.md` → `skills/accord/review-record.md` — lost: `- From accord 0.6.0 a finding 'fixed in <sha>' also carries 'checked:…`
- `skills/accord/review-record.md` → `skills/accord/review-record.md` — lost: `or the answer's) and at least as severe. A ticket claimed before 0.6.…`
- `skills/accord/review-record.md` → `skills/accord/review-record.md` — lost: `- Rounds are counted within the cycle. From round 2 (accord 0.4.1 and…`
- `skills/accord/review-record.md` → `skills/accord/review-record.md` — lost: `'test:', 'command:' or a 'risk:' mark (from accord 0.6.0 only with a …`
- `skills/accord/review-record.md` → `skills/accord/review-record.md` — lost: `cycle 2 on; before accord 0.4.1 the line ends at '<finding>'); it the…`
- `skills/accord/review-record.md` → `skills/accord/review-record.md` — lost: `- The grounds rule uses the same count: from round 2 (accord 0.4.1 an…`
- `skills/accord/review-record.md` → `skills/accord/review-record.md` — lost: `with the ledger line above ending ' — failing case: <case>' (before a…`
- `skills/accord/review-record.md` → `skills/accord/review-record.md` — lost: `- From accord 0.6.0 a Must or Should the re-review reports outside th…`
- `skills/accord/review-record.md` → `skills/accord/review-record.md` — lost: `- From accord 0.6.0 'accord round' and 'accord gate done' refuse a fi…`
- `skills/accord/review-record.md` → `skills/accord/review-record.md` — lost: `- From accord 0.13.0, for a ticket claimed at or after it and outside…`
- `skills/accord/review-record.md` → `skills/accord/review-security.md` — lost: `- Each round section but a final review that follows a round of its s…`
- `skills/accord/review-record.md` → `skills/accord/review-record.md` — lost: `- A round whose package printed team lenses (round 1 and each '(final…`
- `skills/accord/review-record.md` → `skills/accord/review-record.md` — lost: `(a ticket claimed before 0.6.0: every Should is fixed, no answer need…`
- `skills/accord/review-security.md` → `skills/accord/review-security.md` — lost: `record shows the decision was made. From accord 0.7.0:`

### Plan 10-26

**`rule` (8)**

- `skills/accord/verify-ci.md` → `skills/accord/verify-ci.md` — lost: `Verify watches the pull request's CI once, while its own checks run. …`
- `skills/accord/verify-ci.md` → `skills/accord/verify-ci.md` — lost: `and put Start's reason on the line. It only reads GitHub: verify chan…`
- `agents/verifier.md` → `agents/verifier.md` — lost: `A '@ui' scenario needs screenshots named 'ac-<n>-<state>.<ext>' in 'a…`
- `agents/verifier.md` → `agents/verifier.md` — lost: `You never edit any file but 'verification.md' and the evidence screen…`
- `skills/accord/verify-ui.md` → `skills/accord/verify-ui.md` — lost: `names the tier; it never checks which tool made them.`
- `skills/accord/verify-ui.md` → `skills/accord/verify-ui.md` — lost: `1. **Command.** When 'accord/config.yml' sets 'ui.screenshots', run t…`
- `skills/accord/verify-writer.md` → `skills/accord/verify-writer.md` — lost: `file from anything but an 'accord-verifier' subagent. When it refuses…`
- `skills/shared/finish.md` → `skills/shared/finish.md` — lost: `Never remove the ticket's worktree or branches by hand: './pr-wait.md…`

### Plan 10-27

**`rule` (8)**

- `skills/review-pr/SKILL.md` → `skills/review-pr/SKILL.md` — lost: `accord's own review stage, step 4 below, and none of its fix rounds, …`
- `skills/review-pr/SKILL.md` → `skills/shared/judge.md` — lost: `6. **Judge.** First merge repeated findings into one item, in the rev…`
- `skills/review-pr/pr-source.md` → `skills/review-pr/pr-source.md` — lost: `6. **Another repository.** For 'repository: other', tell the owner th…`
- `skills/onboard/SKILL.md` → `skills/onboard/SKILL.md` — lost: `repository. 'accord init' only proposes: it writes nothing to 'accord…`
- `skills/onboard/scan.md` → `skills/onboard/scan.md` — lost: `5. **Proposals.** Turn the facts into at most one proposal per key: a…`
- `skills/resolve-pr/SKILL.md` → `skills/shared/judge.md` — lost: `2. **Judge.** Before fixing any comment, dispatch a fresh 'accord-jud…`
- `skills/resolve-pr/SKILL.md` → `skills/resolve-pr/SKILL.md` — lost: `6. **Reply.** Before a reply says a comment was fixed in a commit, di…`
- `skills/shared/walk.md` → `skills/shared/walk.md` — lost: `5. 'accord config unset <key>' takes a key back to accord's default, …`

### Plan 10-28

**`rule` (12)**

- `agents/debugger.md` → `agents/debugger.md` — lost: `1. Read the error completely and reproduce it; a failure that only an…`
- `agents/debugger.md` → `agents/debugger.md` — lost: `6. When you do not know, write "I do not understand X". Never narrate…`
- `skills/debug/SKILL.md` → `agents/debugger.md` — lost: `- one hypothesis is always that the test or measurement itself is wro…`
- `skills/debug/SKILL.md` → `skills/debug/SKILL.md` — lost: `timing, cannot reproduce): stop and ask the owner with the ranked`
- `skills/debug/SKILL.md` → `skills/debug/SKILL.md` — lost: `7. **Three.** After three failed fixes, stop: never a fourth. Each fi…`
- `skills/debug/SKILL.md` → `skills/debug/SKILL.md` — lost: `- The main session orchestrates and never edits product code.`
- `skills/debug/debug-free.md` → `skills/debug/debug-free.md` — lost: `1. **State.** Run 'accord debug path'. It prints 'path: <file>' and '…`
- `skills/debug/debug-free.md` → `skills/debug/debug-free.md` — lost: `- Only 'accord debug path' creates it; this route never creates or mo…`
- `skills/audit/SKILL.md` → `skills/audit/SKILL.md` — lost: `- Never edit code, linter configuration or any file the owner did not…`
- `skills/audit/draft.md` → `skills/audit/draft.md` — lost: `Run this only when the owner says yes to a draft. The draft is yours;…`
- `skills/audit/draft.md` → `skills/audit/draft.md` — lost: `5. Ask the owner one line at a time, as './ask.md' says: in plain cha…`
- `skills/upgrade/SKILL.md` → `skills/upgrade/SKILL.md` — lost: `- Anything touching intent, a veto, an acceptance criterion, or a pub…`

**`cli` (1)**

- `skills/audit/SKILL.md` → `packages/cli/src/load/audit-hygiene.ts` — lost: `2. Tell the owner in plain words what the repository has: languages, …`
