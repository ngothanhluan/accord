// ST-LN-17 `accord round <id> [--plan | --approach]`: the next review, plan critique or approach critique round, read from
// review.md, plan-review.md or approach-review.md. Exit 0 only for a next round; 1 for a stop or a refusal; 2 for a usage error.
import { nextRound, roundText, stageOff } from '@accord-dev/accord-core';
import { withClaimPins } from '../load/claim-facts.js';
import { withFixReports } from '../load/fix-reports.js';
import { UsageError, withReturnFacts } from '../load/fs.js';
import { withLensFacts } from '../load/lens-facts.js';
import { placeNotCheckedLine, withPlaceFacts } from '../load/place-facts.js';
import type { NotChecked } from '../load/place-facts.js';
import { withPlanFix } from '../load/plan-diff.js';
import { withRecordPins, withRoundFacts } from '../load/round-facts.js';
import { withSecurityFacts } from '../load/security-facts.js';
import { withSliceRounds } from '../load/slice-rounds.js';
import { withSliceTouched } from '../load/slice-touched.js';
import type { CommandContext } from '../run.js';
import { currentSlice } from './anchor.js';
import { renderedFilesOf } from './branch-fact.js';
import { refuseLaneR, requireLaneTicket } from './lane-args.js';

/** Phase 10 D-06: the slice of this checkout whose review rounds the budget counts; none without slices and for a slice built in another repository's clone. */
function sliceInWork(ctx: CommandContext, id: string): number | undefined {
  const slice = currentSlice(ctx, id);
  return slice?.repo === undefined ? slice?.n : undefined;
}

/** ST-LN-17: the next review, plan critique or approach critique round, its cap and the fix executor's model, or the stop or refusal; exit 0 only for a next round. */
export function round(ctx: CommandContext, id: string, options: { plan?: boolean; approach?: boolean }): number {
  const ticket = requireLaneTicket(ctx, id);
  const plan = options.plan === true;
  const approach = options.approach === true;
  if (plan && approach) throw new UsageError('give --plan or --approach, not both');
  refuseLaneR(ticket, id, plan ? 'plan critique' : approach ? 'approach critique' : 'review rounds');
  if (plan && ticket.frontmatter?.lane === 'S') {
    throw new UsageError('lane S has no plan critique; accord round ' + id + ' counts its review rounds');
  }
  if (approach && ticket.frontmatter?.lane === 'S') {
    throw new UsageError('lane S has no approach critique; accord round ' + id + ' counts its review rounds');
  }
  // ST-LN-50 D-08: a stage a team turned off for this lane has no critique to count; the approval itself is not a stage (gate.approval-missing is LOCKED), so accord approve is untouched.
  for (const [asked, stage] of [[approach, 'approach'], [plan, 'plan']] as const) {
    const lane = ticket.frontmatter?.lane;
    if (asked && stageOff(ctx.snapshot, id, stage)) {
      throw new UsageError(`the ${stage} stage is off for lane ${lane} (strictness.stages.${lane}.${stage}) - there is no ${stage} critique to count`);
    }
  }
  // ST-LN-91 D-11: a plan or approach record is asked for grounds from round 2 under the pin of its own first round.
  // D-14: the plan's fix is checked from round 1 on, under the same pin, against the tasks its open findings name.
  // Phase 10 D-14, T-10-07: a plan or approach finding answered `does not hold: <path>:<line>` is closed only when that place exists in the working tree; the loader reads the working tree for a ticket claimed at or after DOES_NOT_HOLD_FROM.
  // ST-LN-91 D-15: every Phase 3 round rule reads the ticket's claim pin (the approach cap now, the plan cap in plan 03-09), loaded here
  // beside the record pin, which stays the grounds rule's.
  const notChecked: NotChecked = new Map();
  const snapshot = plan
    ? withPlaceFacts(ctx.root, withPlanFix(ctx.root, withRecordPins(ctx.root, withClaimPins(ctx.root, ctx.snapshot, id), id, 'plan', 1), id), id, notChecked)
    : approach
      ? withPlaceFacts(ctx.root, withRecordPins(ctx.root, withClaimPins(ctx.root, ctx.snapshot, id), id, 'approach'), id, notChecked)
      : // ST-LN-56 D-08, D-16: the fix record rules read the ticket's claim pin (RESEARCH Pitfall 7), never the working-tree pin.
        // ST-LN-36 D-05: the security record rule reads the same claim fact, so the loader reads nothing for a ticket claimed before its cut-off.
        // BUG-LN-25 D-16: the same render list as gate done, so the round and the gate agree on which copies are exempt.
        // Phase 8.5 D-19: the fix reports of the checkout this command runs in, for a ticket claimed at or after PRODUCT_TEXT_FROM outside lane S; `accord gate done` never reads them.
        // Phase 11 D-05: the lens record rule reads the same claim fact and the default branch's lens files, so the loader reads nothing for a ticket claimed before its cut-off.
        // Phase 10 D-06 (per slice): the budget counts the rounds of the slice in work, which the review rounds before its start (read from git) leave out; no slices, or a claim before REVIEW_BUDGET_FROM, reads nothing.
        // Phase 10 D-11, T-10-12: a review finding the judge dropped is closed only when its place exists in the working tree, read here for a ticket claimed at or after JUDGE_FROM.
        // GitHub #523 (item 3): from slice 2 on, the same round reads which earlier slices this slice's diff changes the files of, for the slice-integration lens line of round 1 of the slice; a claim before SLICE_CHECKS_FROM reads nothing.
        withPlaceFacts(
          ctx.root,
          withSliceTouched(
            ctx.root,
            withSliceRounds(
              ctx.root,
              withFixReports(
                ctx.root,
                withLensFacts(
                  ctx.root,
                  withSecurityFacts(
                    ctx.root,
                    withRoundFacts(ctx.root, withReturnFacts(ctx.root, withClaimPins(ctx.root, ctx.snapshot, id), id), id),
                    id,
                    renderedFilesOf(ctx.snapshot.config),
                  ),
                  id,
                ),
                id,
              ),
              id,
              sliceInWork(ctx, id),
            ),
            id,
            sliceInWork(ctx, id),
          ),
          id,
          notChecked,
        );
  const answer = nextRound(snapshot, id, plan ? 'plan' : approach ? 'approach' : 'review');
  ctx.stdout.write(roundText(answer));
  for (const [name, reason] of notChecked) ctx.stdout.write(placeNotCheckedLine(name, reason));
  return answer.kind === 'next' ? 0 : 1;
}
