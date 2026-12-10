// the approach risks the owner accepted, listed for the first review round. Pure: no node imports, no I/O.
import type { RepoSnapshot } from '../model/snapshot.js';
import { laneTicket, workOf } from '../gate/work.js';
import { approachOpenFindings } from './next.js';
import { ownerDecisionFor } from './owner.js';
import { APPROACH_ACCEPT_FROM, claimPinBefore } from './pin.js';

// The segments of an approach finding line, after its text, that name a state or a mark: the claim ends where the first of them begins.
const AFTER_CLAIM = /^(?:open|unverified|fixed|deferred|withdrawn|repeated|owner|does not hold|accepted risk|ambiguous|dropped|risks?\b|rests on)/i;
const HEAD = /^\s*(?:\d+[.)]\s*)?(?:Must|Should|Nice)\s*$/i;

/** The claim of an approach finding line as `accord round` prints it (`2. Should — <claim> — open`): the segments between the severity and the first state or mark; the whole line when it has no such shape. */
function claimOf(line: string): string {
  const segs = line.split(' — ');
  if (segs.length < 2 || !HEAD.test(segs[0])) return line;
  const end = segs.findIndex((s, i) => i > 0 && AFTER_CLAIM.test(s.trim()));
  const claim = segs.slice(1, end < 0 ? undefined : end).join(' — ').trim();
  return claim === '' ? line : claim;
}

/**
 * The approach findings of ticket `id` the owner accepted while the critic had left them open, in the order of the ledger's accepts: each with its round, number, cycle, the critic's text of it (the claim,
 * without its state and marks) and the owner's words. The first review round answers each against the built code. Empty for a lane S or R ticket, for a ticket claimed before APPROACH_ACCEPT_FROM, for a ticket
 * with no approach record and when the ledger holds no accept. The text comes from the critic's record and the words from the ledger alone: nothing the planner wrote.
 */
export function approachRisksListed(snapshot: RepoSnapshot, id: string): { round: number; n: number; cycle: number; text: string; words: string }[] {
  const lane = laneTicket(snapshot, id)?.frontmatter?.lane;
  if ((lane !== 'M' && lane !== 'L' && lane !== 'P') || claimPinBefore(snapshot, id, APPROACH_ACCEPT_FROM)) return [];
  const out: { round: number; n: number; cycle: number; text: string; words: string }[] = [];
  const open = approachOpenFindings(snapshot, id);
  for (const d of workOf(snapshot, id)?.ledger?.ownerDecisions ?? []) {
    if (d.kind !== 'approach' || ownerDecisionFor(snapshot, id, d) !== d) continue; // the first accept of a finding is the one that counts
    const f = open.find((o) => o.round === d.round && o.n === d.n && o.cycle === d.cycle);
    if (f !== undefined) out.push({ round: f.round, n: f.n, cycle: f.cycle, text: claimOf(f.text), words: d.words });
  }
  return out;
}
