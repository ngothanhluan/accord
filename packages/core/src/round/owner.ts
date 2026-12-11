// the owner's per-finding accepts. The one reader of the ledger's `## Owner decisions` section (Ledger.ownerDecisions, read by parseLedger); the adversarial lens, the pull request
// body and the approach risks all ask here. Pure: no node imports, no I/O.
import type { GateRule } from '../gate/rules.js';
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

/**
 * gate.approach-accept-missing: each approach finding `approachUnaccepted` lists (the function `accord approve` reads), at the round of the approach record it was left open in. `accord approve` asks the accept only for a ticket
 * whose pin at approval time was at or after APPROACH_ACCEPT_FROM, so a ticket approved under an older release and claimed under this one is asked here, at the plan and the done gate. The approach stage's rule; lane S has no row.
 */
export const approachAcceptMissing: GateRule['check'] = (snapshot, id) => {
  const rec = workOf(snapshot, id)?.approachRounds;
  if (rec === undefined) return [];
  return approachUnaccepted(snapshot, id).map((u) => ({
    file: rec.file,
    line: rec.cycles[u.cycle - 1]?.rounds[u.round - 1]?.line ?? 1,
    reason:
      `approach finding ${u.id}${u.cycle > 1 ? ` cycle ${u.cycle}` : ''} was left open by the critic and the owner has not accepted it: ${u.text}; ` +
      `ask the owner, and write their words under ## Owner decisions in accord/tickets/${id}/ledger.md: ${ownerDecisionLine({ kind: 'approach', round: u.round, n: u.n, cycle: u.cycle })}`,
  }));
};
