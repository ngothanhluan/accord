// Group 7 of `accord audit`: the facts and gaps about the product files. Its first check is a rule changed after merge: a ticket done on the default branch that names a business rule whose line there is no longer
// the one its review recorded. It reads the snapshot of the default branch (which carries the rules text in the same batch as the ticket records), so it starts no git process of its own per ticket, and it
// never fails a gate: a changed rule is a warning on a ticket that is already merged.
import { afterMergeMismatches, BUSINESS_RULES_FILE } from '@accord-dev/accord-core';
import type { AuditFact, AuditGap, RepoSnapshot } from '@accord-dev/accord-core';
import type { CommandContext } from '../run.js';
import { withDefaultRef } from './fs.js';
import { shown } from './script-trust.js';

/** At most this many gaps (and status lines) name a ticket; the fact (and a last line) counts the rest. */
export const AFTER_MERGE_LISTED = 5;

/** The done tickets of the default branch that name a rule whose line there changed after their review, read from `snapshot.defaultRef`; none when the host loaded no default branch. */
export function ruleChangedAfterMerge(snapshot: RepoSnapshot): { id: string; rule: string }[] {
  const def = snapshot.defaultRef?.snapshot;
  if (def === undefined) return [];
  return afterMergeMismatches(def, Object.hasOwn(def.files, BUSINESS_RULES_FILE) ? def.files[BUSINESS_RULES_FILE] : undefined);
}

/** The line `accord status` prints for one mismatch. */
export const afterMergeLine = (m: { id: string; rule: string }): string => `rule changed after merge: ${shown(m.id)} names ${shown(m.rule)}`;

/**
 * Group 7. The default branch's snapshot is read here, in a guard: `accord audit` keeps its checkout preflight, so a failed read says `not checked` and never stops the other groups. With no default ref
 * the check has nothing to compare with and says so.
 */
export function auditProduct(ctx: CommandContext): { facts: AuditFact[]; gaps: AuditGap[] } {
  const facts: AuditFact[] = [];
  const gaps: AuditGap[] = [];
  let mismatches: { id: string; rule: string }[];
  try {
    const read = ctx.snapshot.defaultRef === undefined ? withDefaultRef(ctx.root, ctx.snapshot, undefined, ctx.memo, ctx.frontmatterOnly, ctx.ids) : ctx.snapshot;
    if (read.defaultRef === undefined) {
      facts.push({ name: 'rules-after-merge', value: 'not checked (no default branch to compare with)' });
      return { facts, gaps };
    }
    mismatches = ruleChangedAfterMerge(read);
  } catch (err) {
    const first = (err instanceof Error ? err.message : String(err)).split(/\r?\n/).find((l) => l.trim() !== '') ?? 'unknown error';
    facts.push({ name: 'rules-after-merge', value: shown(`not checked (${first.trim().slice(0, 120)})`) });
    return { facts, gaps };
  }
  const tickets = new Set(mismatches.map((m) => m.id)).size;
  facts.push({ name: 'rules-after-merge', value: mismatches.length === 0 ? 'no done ticket names a rule changed since its review' : `${tickets} done ${tickets === 1 ? 'ticket names' : 'tickets name'} a rule changed since its review (${mismatches.length} in all)` });
  for (const m of mismatches.slice(0, AFTER_MERGE_LISTED)) {
    gaps.push({
      id: 'rule-changed-after-merge',
      text: shown(`${m.id} names rule ${m.rule}, which no longer reads on the default branch as the ticket's review recorded it`),
      fix: 'read the rule and the ticket; if the ticket no longer matches the rule, queue a ticket for the difference with /accord queue <idea>; nothing is blocked',
    });
  }
  return { facts, gaps };
}
