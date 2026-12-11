// ST-LN-91 D-22: the open `risk: data-loss` and `risk: security` approach findings `accord show --approval --short` lists and `accord approve` refuses on, and the findings the critic left open that the owner has not yet accepted in the ledger.
import { approachUnaccepted, approvalFindings, approvalProblems, approvalWaiting, claimPinError, ownerDecisionLine, ownerUnreadNote } from '@accord-dev/accord-core';
import { withClaimPins } from '../load/claim-facts.js';
import { withPlaceFacts } from '../load/place-facts.js';
import type { CommandContext } from '../run.js';

/** One round's finding lines, as `accord round` prints them. */
export interface RoundLines { round: number; lines: string[] }

/** One approach finding the critic left open that the ledger holds no owner accept for: its place, the cycle and its line as `accord round` prints it. */
export interface Unaccepted { id: string; round: number; n: number; cycle: number; text: string }

/**
 * The findings of ticket `id`'s last approach cycle that the approval shows: `blocking` (the block applies only when the ticket's claim pin is at
 * or after the cut-off), `risks`, `problems` (CR-01: what the approach record holds that accord cannot read, on the same rules as `blocking`), and
 * `error`, the git error when the claim pin could not be read and so the capped rules apply (fail closed), and `waiting` (Phase 10 D-14): the `<round>.<n>` of each blocking finding the planner answered `does not hold`, which
 * the owner decides, and `unaccepted` (the approach findings the critic left open that the ledger holds no owner accept for). The claim pin is read from git as `accord round --approach` reads it, and the places a `does not hold` answer cites from the working tree as it does; the checkout's snapshot holds the work records.
 */
export function approachFacts(ctx: CommandContext, id: string): { risks: RoundLines[]; blocking: RoundLines[]; problems: string[]; waiting: string[]; unaccepted: Unaccepted[]; unread: string; error?: string } {
  const snapshot = withPlaceFacts(ctx.root, withClaimPins(ctx.root, ctx.plain ?? ctx.snapshot, id), id);
  const error = claimPinError(snapshot, id);
  return { ...approvalFindings(snapshot, id), problems: approvalProblems(snapshot, id), waiting: approvalWaiting(snapshot, id), unaccepted: approachUnaccepted(snapshot, id), unread: ownerUnreadNote(snapshot, id), ...(error === undefined ? {} : { error }) };
}

/** The one line that names the git error behind the capped rules (the error is one line already: `whyGit`). */
export const claimNote = (error: string): string => `${error}; the claim pin could not be read, so the capped rules apply`;

/**
 * The refusal `accord approve` prints: one line, the git error when the claim pin could not be read, then each blocking round's findings as `accord round`
 * prints them, then (CR-01) the record problems, one per line, as `accord round` names them.
 */
export function blockedApproval(id: string, blockers: RoundLines[], error?: string, problems: string[] = [], waiting: string[] = [], unaccepted: Unaccepted[] = [], unread = ''): string {
  const unasked = blockers.length === 0 && problems.length === 0 && unaccepted.length > 0;
  const lead = unasked
    ? `refused: ${id} has approach findings the critic left open that the owner has not accepted one by one; write the owner's words for each under ## Owner decisions in accord/tickets/${id}/ledger.md, then run accord approve again`
    : blockers.length > 0
      ? `refused: ${id} has an approach finding marked risk: data-loss or risk: security still open, and it blocks the approval: the owner cannot say yes to this approach; ` +
        "the owner's no with a Correction appends ## Closed to approach-review.md and starts a new cycle"
      : `refused: ${id} has an approach-review.md that accord cannot read as it stands, so the approval waits: fix the record and ask again`;
  const out = [lead, ...(error === undefined ? [] : [claimNote(error)])];
  if (blockers.length > 0) out.push('Blocking findings:');
  for (const b of blockers) out.push(`Round ${b.round}:`, ...b.lines);
  if (blockers.length > 0 && waiting.length > 0) {
    out.push(`The planner answered ${waiting.join(', ')} does not hold, which never closes a data-loss or security finding: it waits for the owner, whose owner: "<the owner's words>" on that finding closes it`);
  }
  if (problems.length > 0) out.push(...(blockers.length > 0 ? ['Record problems (approach-review.md):'] : ['Record problems:']), ...problems);
  if (unasked) {
    out.push('Owner accept needed:');
    for (const u of unaccepted) out.push(u.text, '  ' + ownerDecisionLine({ kind: 'approach', round: u.round, n: u.n, cycle: u.cycle }));
    if (unread !== '') out.push(`Not read: ${unread}`);
  }
  return out.join('\n') + '\n';
}
