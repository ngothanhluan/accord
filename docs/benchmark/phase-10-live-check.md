# Phase 10 live check (not run before release B)

Date: 2026-11-29

The live check of release A (accord 0.24.0) on a real lane M ticket and a real lane S ticket has not been run. It needs the owner's own Claude Code sessions, which nobody else can run, and no ticket has been worked on 0.24.0 under the check yet. Every measure below is `not recorded: no ticket has been worked on 0.24.0 under the check yet`. The open item is in the project backlog. Release B proceeds as `diet-only`.

The check reads each ticket's records under `accord/tickets/`, its git history and the reviewer replies kept under `.accord-reports/<id>/`, and changes none of them. This report was written without reading any ticket, so there is nothing to read from yet.

## Lane M

Not recorded: no ticket has been worked on 0.24.0 under the check yet. Each measure of decision D-09 (10-ac-13r) has one line:

- Rounds used (approach, plan, review per slice, any re-check, the final review's own round): `not recorded: no ticket has been worked on 0.24.0 under the check yet`
- Red-first task's tests red before any later task: `not recorded: no ticket has been worked on 0.24.0 under the check yet`
- Owner questions asked and gray areas answered by default (Rulings): `not recorded: no ticket has been worked on 0.24.0 under the check yet`
- Nice findings (expected none): `not recorded: no ticket has been worked on 0.24.0 under the check yet`
- Findings the planner answered `does not hold`, with their place: `not recorded: no ticket has been worked on 0.24.0 under the check yet`
- Each `accepted risk` and ambiguous-criterion warning: `not recorded: no ticket has been worked on 0.24.0 under the check yet`
- Findings the judge dropped (with evidence), and the judge's holds and unclear counts: `not recorded: no ticket has been worked on 0.24.0 under the check yet`
- Whether verify or the owner showed any dropped or waved-off finding to be real: `not recorded: no ticket has been worked on 0.24.0 under the check yet`
- Minutes per stage: `not recorded: no ticket has been worked on 0.24.0 under the check yet`

No question was asked under the check, so no `needed:` mark exists. No Ruling was shown under the check, so no `wanted asked:` mark exists.

## Lane S

Not recorded: no ticket has been worked on 0.24.0 under the check yet. The same nine measures apply, with the stages that lane S has:

- Rounds used: `not recorded: no ticket has been worked on 0.24.0 under the check yet`
- Red-first task's tests red before any later task: `not recorded: no ticket has been worked on 0.24.0 under the check yet`
- Owner questions asked and Rulings: `not recorded: no ticket has been worked on 0.24.0 under the check yet`
- Nice findings (expected none): `not recorded: no ticket has been worked on 0.24.0 under the check yet`
- Findings the planner answered `does not hold`: `not recorded: no ticket has been worked on 0.24.0 under the check yet`
- Each `accepted risk` and ambiguous-criterion warning: `not recorded: no ticket has been worked on 0.24.0 under the check yet`
- Findings the judge dropped, and the judge's holds and unclear counts: `not recorded: no ticket has been worked on 0.24.0 under the check yet`
- Whether verify or the owner showed any dropped or waved-off finding to be real: `not recorded: no ticket has been worked on 0.24.0 under the check yet`
- Minutes per stage: `not recorded: no ticket has been worked on 0.24.0 under the check yet`

## Reach filter

The reviewer's reach filter (D-10 as shrunk by D-13, criterion 10-ac-14r) is part of release A and stays in force. It is measured by this check, and the measure is open.

- Cases withheld per review round (the `Not reported, nothing reaches them: <n>` line of each kept reply): `not recorded: no ticket has been worked on 0.24.0 under the check yet`
- Withheld cases later shown to be a real defect by verify or the owner: `not recorded: no ticket has been worked on 0.24.0 under the check yet`
- Risk findings reported with `no caller found`, with the judge's verdict on each: `not recorded: no ticket has been worked on 0.24.0 under the check yet`

No withheld case is listed, because none was recorded.

## Void items

The pieces below were dropped or replaced before release A, each by a decision of the owner. Where a criterion was replaced, its `r` form is the one that holds.

- The pre-mortem (D-04, 10-ac-8). Decision: dropped by the owner ("Is the pre-mortem needed at all?", translated from Vietnamese, then chose to drop it). It overlaps the approach critic's single round; data-loss and security stay blocked through the critic's tags, the security lens and Phase 3 D-22. 10-ac-8 is void.
- The edge lens (D-05, 10-ac-9). Decision: dropped by D-13, as it used the same "imagine every failure" prompt as the pre-mortem. 10-ac-9 is void.
- The Veto/Decision check ((c), 10-ac-10). Decision: dropped by D-13, because no Veto or Decision in the repository names a protected path. 10-ac-10 is void.
- 10-ac-1 and 10-ac-2, replaced by 10-ac-2r. Decision: D-13 shrank D-07 and D-08: there is no stage-graph table, and `accord anchor <id>` prints the next stage's skill file for lanes M, S and R, so skill sources name no next stage.
- 10-ac-5, 10-ac-6 and 10-ac-7, replaced by 10-ac-5r to 10-ac-7r. Decision: D-13 shrank D-02 and D-03: the red acceptance tests are the first task of the plan, with no separate `tests` stage and no second owner approval; a later change to a test that task wrote is reported by name, not refused. D-15 turned the refusal of a red test that fails for another reason into a report line.
- 10-ac-14, replaced by 10-ac-14r. Decision: D-13 shrank D-10 to a reviewer filter for review findings only, checked by the judge; no new required record line and no CLI parser.
- 10-ac-27, replaced by 10-ac-27r. Decision: D-15 replaced the edge walk over every criterion with one question test; the six edge kinds are examples, and no Ruling is written for an edge that does not apply.

## Owner's view

The owner's standing instruction for this phase, in their own words, translated from Vietnamese: "Merge with admin yourself, publish yourself, pick the recommended option when there are options, put anything undecidable in the backlog. Keep going until the phase is closed."

Under that instruction the live check was not run, and its open item went to the backlog. The choice recorded is `diet-only`: no live-check evidence exists to justify a row, so release B is the prompt diet and the remaining prose only. The choice was resolved by the orchestrator under the owner's instruction, not by an answer the owner gave to this report.

No per-question marks exist, because no question was asked under the check, and no per-Ruling marks exist, because no Ruling was shown under it.

## Release B changes

| finding | kind | reason |
| --- | --- | --- |
| none | none | no live-check evidence exists; release B is the prompt diet and the remaining prose only (owner's option diet-only) |

Decision: diet-only.

A later live check on a real lane M and a real lane S ticket worked on 0.24.0 may add rows to this table. Any such row would be a later release's work, built under that release's own cut-off, and would not change release B.
