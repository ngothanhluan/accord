// Which tickets and blocks the screenshot-and-owner-check rule judges. It lives apart from ui-evidence.ts because refs.ts needs the same answer and ui-evidence.ts already imports refs.ts: a shared
// module keeps the two rules free of an import cycle. The split of work between the two rules is this: for a `Result: pass` block of a `@ui` scenario at Tier: owner check on a ticket the ui rule
// judges, gate.ui-evidence-missing names a missing citation, and gate.evidence-unresolved stays silent for that block so one missing citation is one error. Every other block keeps
// gate.evidence-unresolved.
import type { RepoSnapshot } from '../model/snapshot.js';
import { claimPinBefore, UI_EVIDENCE_FROM } from '../round/pin.js';
import { inSlice, stageLaneTicket, verificationOf } from './done.js';

/** The `ac-n` tags of the `@ui` scenarios of ticket `id` this run judges. */
export const uiTags = (snapshot: RepoSnapshot, id: string): Set<string> =>
  new Set(
    (Object.hasOwn(snapshot.tickets, id) ? snapshot.tickets[id].scenarios : []).flatMap((s) =>
      s.tags.includes('@ui') && s.acTag !== undefined && inSlice(snapshot, id, s.acTag) ? [s.acTag] : [],
    ),
  );

/**
 * True when gate.ui-evidence-missing judges ticket `id`: a lane M, L or P ticket with `ui: true` or a `ui_repo`, a verification record, and a claim at or after UI_EVIDENCE_FROM
 * (claimPinBefore: a failed claim read applies the rule).
 */
export const uiRuleApplies = (snapshot: RepoSnapshot, id: string): boolean => {
  const ticket = stageLaneTicket(snapshot, id);
  const fm = ticket?.frontmatter;
  if (ticket === undefined || (fm?.ui !== true && typeof fm?.ui_repo !== 'string')) return false;
  return verificationOf(snapshot, id) !== undefined && !claimPinBefore(snapshot, id, UI_EVIDENCE_FROM);
};
