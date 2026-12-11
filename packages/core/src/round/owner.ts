// the owner's per-finding accepts. The one reader of the ledger's `## Owner decisions` section (Ledger.ownerDecisions, read by parseLedger); the adversarial lens, the pull request
// body and the approach risks all ask here. Pure: no node imports, no I/O.
import { laneTicket, ledgerFile, workOf } from '../gate/work.js';
import type { Ledger, RepoSnapshot } from '../model/snapshot.js';
import { approachOpenFindings } from './next.js';
import { APPROACH_ACCEPT_FROM, claimPinBefore } from './pin.js';

/** What a ledger accept is about: a review finding or an approach risk, by round, number and cycle (cycle 1 when the line names none). */
export interface OwnerDecisionAt {
  kind: 'review' | 'approach';
  round: number;
  n: number;
  cycle: number;
}

export type OwnerDecision = NonNullable<Ledger['ownerDecisions']>[number];

/**
 * The line a refusal prints for the session to write under `## Owner decisions` once the owner has said it in words: `- accepts <kind> <r>.<n>[ cycle <k>]: "<the owner's words>" — <what stays open>`, the cycle
 * only from cycle 2. It carries no `Ruling:` prefix: a Ruling is the builder's framing and fix-scope authority, an accept is the owner's. The two placeholders are replaced by text, never left in the ledger.
 */
export function ownerDecisionLine(at: OwnerDecisionAt): string {
  return `- accepts ${at.kind} ${at.round}.${at.n}${at.cycle >= 2 ? ` cycle ${at.cycle}` : ''}: "<the owner's words>" — <what stays open>`;
}

/**
 * The lines under `## Owner decisions` that no reader took (no quoted words, a hyphen for the dash, a bad id), each as `<ledger>:<line> under ## Owner decisions is not read: "<text>"` and joined with `; `;
 * empty when there are none. A refusal that asks for an accept appends it once, so a session that wrote the line wrongly sees why it counts for nothing.
 */
export function ownerUnreadNote(snapshot: RepoSnapshot, id: string): string {
  return (workOf(snapshot, id)?.ledger?.ownerDecisionsUnread ?? []).map((u) => `${ledgerFile(id)}:${u.line} under ## Owner decisions is not read: "${u.text}"`).join('; ');
}

/** The owner's accept written for the finding `at` in the ledger of `id`, or undefined; the first matching line wins. Nothing but the `## Owner decisions` section is read, never a round record. */
export function ownerDecisionFor(snapshot: RepoSnapshot, id: string, at: OwnerDecisionAt): OwnerDecision | undefined {
  return workOf(snapshot, id)?.ledger?.ownerDecisions?.find((d) => d.kind === at.kind && d.round === at.round && d.n === at.n && d.cycle === at.cycle);
}

/**
 * The approach findings of ticket `id` whose accept the owner has not yet written in the ledger: the Must and Should findings of the last approach cycle that the critic left `open` or `unverified` with no risk mark (a
 * risk-marked one already blocks the approval as a blocking finding), minus those `ownerDecisionFor` finds as an approach accept. Empty for a lane S or R ticket, for a ticket claimed before APPROACH_ACCEPT_FROM (the
 * owner's one yes covered the risks together) and for a ticket with no approach record. `accord approve` refuses while this list is not empty.
 */
export function approachUnaccepted(snapshot: RepoSnapshot, id: string): { id: string; round: number; n: number; cycle: number; text: string }[] {
  const lane = laneTicket(snapshot, id)?.frontmatter?.lane;
  if ((lane !== 'M' && lane !== 'L' && lane !== 'P') || claimPinBefore(snapshot, id, APPROACH_ACCEPT_FROM)) return [];
  return approachOpenFindings(snapshot, id)
    .filter((f) => ownerDecisionFor(snapshot, id, { kind: 'approach', round: f.round, n: f.n, cycle: f.cycle }) === undefined)
    .map((f) => ({ id: `${f.round}.${f.n}`, ...f }));
}
