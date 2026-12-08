// Group 7 of `accord audit`: the facts and gaps about the product files. It judges the files as the working tree holds them (a file with no live line, bold phrases of open tickets the glossary lacks)
// and, from the snapshot of the default branch, a rule changed after merge: a ticket done there that names a business rule whose line is no longer the one its review recorded. The default branch's
// files ride in the one batch that already reads its tickets, so no git process starts per ticket, and nothing here fails a gate: every result is a gap a person reads.
import { afterMergeMismatches, BUSINESS_RULES_FILE, emptyProduct, GLOSSARY_FILE, missingTerms } from '@accord-dev/accord-core';
import type { AuditFact, AuditGap, RepoSnapshot } from '@accord-dev/accord-core';
import type { CommandContext } from '../run.js';
import { withDefaultRef } from './fs.js';
import { shown } from './script-trust.js';

/** At most this many gaps (and status lines) name a ticket; the fact (and a last line) counts the rest. */
export const AFTER_MERGE_LISTED = 5;
/** At most this many gaps list one kind of finding of this group; the fact counts them all. */
export const PRODUCT_LISTED = 5;

/** The done tickets of the default branch that name a rule whose line there changed after their review, read from `snapshot.defaultRef`; none when the host loaded no default branch. */
export function ruleChangedAfterMerge(snapshot: RepoSnapshot): { id: string; rule: string }[] {
  const def = snapshot.defaultRef?.snapshot;
  if (def === undefined) return [];
  return afterMergeMismatches(def, Object.hasOwn(def.files, BUSINESS_RULES_FILE) ? def.files[BUSINESS_RULES_FILE] : undefined);
}

/** The line `accord status` prints for one mismatch. */
export const afterMergeLine = (m: { id: string; rule: string }): string => `rule changed after merge: ${shown(m.id)} names ${shown(m.rule)}`;

const RULES_FIX = 'write the rules the team already decides by, one line each, with accord rules write <file> (it opens its own pull request)';
const GLOSSARY_FIX = 'write the words the team uses, one entry each, with accord glossary write <file> (it opens its own pull request)';

/** The product files read as the working tree holds them: an absent file is no file, a file that is not a regular one was never read into the snapshot. */
const textOf = (ctx: CommandContext, path: string): string | undefined => (Object.hasOwn(ctx.snapshot.files, path) ? ctx.snapshot.files[path] : undefined);

/** Files with no live line, as one gap each, and the one fact that counts what the two files hold. */
function emptyFiles(ctx: CommandContext, facts: AuditFact[], gaps: AuditGap[]): void {
  const rules = textOf(ctx, BUSINESS_RULES_FILE);
  const glossary = textOf(ctx, GLOSSARY_FILE);
  const empty = emptyProduct({ ...(rules === undefined ? {} : { rules }), ...(glossary === undefined ? {} : { glossary }) });
  for (const e of empty) {
    const file = e.kind === 'rules' ? BUSINESS_RULES_FILE : GLOSSARY_FILE;
    gaps.push({
      id: 'product-empty',
      text: `${file} ${e.state === 'missing' ? 'does not exist' : 'holds no live line'}, so no agent receives ${e.kind === 'rules' ? 'a business rule' : 'a glossary term'} from it`,
      fix: e.kind === 'rules' ? RULES_FIX : GLOSSARY_FIX,
    });
  }
  facts.push({ name: 'product-files', value: empty.length === 0 ? 'the rules file and the glossary each hold a live line' : `${empty.length} of the 2 product files hold no live line` });
}

/** Bold phrases of open tickets that the glossary lacks, listed up to `PRODUCT_LISTED` and counted in the fact. */
function terms(ctx: CommandContext, facts: AuditFact[], gaps: AuditGap[]): void {
  const glossary = textOf(ctx, GLOSSARY_FILE);
  const found = missingTerms(Object.values(ctx.snapshot.tickets), glossary);
  if (glossary === undefined || emptyProduct({ glossary }).some((e) => e.kind === 'glossary')) {
    facts.push({ name: 'glossary-terms', value: 'not checked (the glossary holds no live entry)' });
    return;
  }
  facts.push({
    name: 'glossary-terms',
    value: found.length === 0 ? 'no open ticket uses a bold phrase the glossary lacks' : `${found.length} bold ${found.length === 1 ? 'phrase' : 'phrases'} of open tickets not in the glossary` + (found.length > PRODUCT_LISTED ? `, ${found.length - PRODUCT_LISTED} more not listed` : ''),
  });
  for (const f of found.slice(0, PRODUCT_LISTED)) {
    gaps.push(
      f.kind === 'synonym'
        ? { id: 'glossary-term-missing', text: shown(`${f.ticket} uses **${f.phrase}**, which ${GLOSSARY_FILE} lists as Not: ${f.phrase} for the term ${f.term}`), fix: shown(`write ${f.term} in ${f.ticket}; nothing is blocked`) }
        : { id: 'glossary-term-missing', text: shown(`${f.ticket} uses **${f.phrase}**, which ${GLOSSARY_FILE} does not hold`), fix: shown(`add the term with accord glossary write <file>, or use the word the glossary holds in ${f.ticket}; nothing is blocked`) },
    );
  }
}

/** The default branch's snapshot, or undefined with the fact that says why not. */
function defaultBranch(ctx: CommandContext, facts: AuditFact[]): RepoSnapshot | undefined {
  try {
    const read = ctx.snapshot.defaultRef === undefined ? withDefaultRef(ctx.root, ctx.snapshot, undefined, ctx.memo, ctx.frontmatterOnly, ctx.ids) : ctx.snapshot;
    if (read.defaultRef === undefined) {
      facts.push({ name: 'rules-after-merge', value: 'not checked (no default branch to compare with)' });
      return undefined;
    }
    return read;
  } catch (err) {
    const first = (err instanceof Error ? err.message : String(err)).split(/\r?\n/).find((l) => l.trim() !== '') ?? 'unknown error';
    facts.push({ name: 'rules-after-merge', value: shown(`not checked (${first.trim().slice(0, 120)})`) });
    return undefined;
  }
}

/** The rule-changed-after-merge fact and gaps, from the default branch's snapshot. */
function afterMerge(read: RepoSnapshot, facts: AuditFact[], gaps: AuditGap[]): void {
  const mismatches = ruleChangedAfterMerge(read);
  const tickets = new Set(mismatches.map((m) => m.id)).size;
  facts.push({ name: 'rules-after-merge', value: mismatches.length === 0 ? 'no done ticket names a rule changed since its review' : `${tickets} done ${tickets === 1 ? 'ticket names' : 'tickets name'} a rule changed since its review (${mismatches.length} in all)` });
  for (const m of mismatches.slice(0, AFTER_MERGE_LISTED)) {
    gaps.push({
      id: 'rule-changed-after-merge',
      text: shown(`${m.id} names rule ${m.rule}, which no longer reads on the default branch as the ticket's review recorded it`),
      fix: 'read the rule and the ticket; if the ticket no longer matches the rule, queue a ticket for the difference with /accord queue <idea>; nothing is blocked',
    });
  }
}

/**
 * Group 7. The default branch's snapshot is read in a guard: `accord audit` keeps its checkout preflight, so a failed read says `not checked` and never stops the other groups. With no default ref
 * the checks that compare with it have nothing to compare with and say so; the checks of the working tree run either way.
 */
export function auditProduct(ctx: CommandContext): { facts: AuditFact[]; gaps: AuditGap[] } {
  const facts: AuditFact[] = [];
  const gaps: AuditGap[] = [];
  const read = defaultBranch(ctx, facts);
  if (read !== undefined) afterMerge(read, facts, gaps);
  emptyFiles(ctx, facts, gaps);
  terms(ctx, facts, gaps);
  return { facts, gaps };
}
