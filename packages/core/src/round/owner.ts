// Phase 17 D-03, D-13, D-14: the owner's per-finding accepts. The one reader of the ledger's `## Owner decisions` section (Ledger.ownerDecisions, read by parseLedger); the adversarial lens, the pull request
// body and the approach risks all ask here. Pure: no node imports, no I/O.
import { workOf } from '../gate/work.js';
import type { Ledger, RepoSnapshot } from '../model/snapshot.js';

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

/** The owner's accept written for the finding `at` in the ledger of `id`, or undefined; the first matching line wins. Nothing but the `## Owner decisions` section is read, never a round record. */
export function ownerDecisionFor(snapshot: RepoSnapshot, id: string, at: OwnerDecisionAt): OwnerDecision | undefined {
  return workOf(snapshot, id)?.ledger?.ownerDecisions?.find((d) => d.kind === at.kind && d.round === at.round && d.n === at.n && d.cycle === at.cycle);
}
