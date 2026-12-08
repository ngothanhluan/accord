// The block that opens the body of a pull request when the branch changed a rule or a glossary line: one line per rule or term the branch added, changed, retired or removed, compared with the
// text at the merge base with the default branch. Every listed line has been through the line check of lines.ts, so a refused line is the placeholder naming its file and line and never
// its text. The caller prints each returned line through its own display filter. Pure: no I/O and no `node:` import.
import { GLOSSARY_FILE, glossaryEntries } from './glossary.js';
import type { GlossaryEntry } from './glossary.js';
import { checkProductText, withheldLine } from './lines.js';
import { BUSINESS_RULES_FILE, ruleLineHash, ruleLines } from './rules.js';
import type { RuleLine } from './rules.js';

/** The heading line the block opens with. */
export const PRODUCT_PR_HEADING = '## Product lines this ticket changes';
/** The sentence under the heading: what the lines are and who reads them first. */
export const PRODUCT_PR_INTRO = 'The owner accepted these lines in this ticket; a reader of accord/product/ reads them first.';

/** The two product texts of one side of the comparison; an absent file is `undefined`. */
export interface ProductTexts {
  rules?: string;
  glossary?: string;
}

/** The line `n` of `text` as a reader may see it: its text, or the placeholder naming `file` and the line when the line check refuses it. */
function printer(text: string, file: string): (n: number) => string {
  const checked = new Map(checkProductText(text).lines.map((l) => [l.line, l]));
  return (n) => {
    const l = checked.get(n);
    return l === undefined || l.withheld ? withheldLine(file, n) : l.text.replace(/^- /, '');
  };
}

type Change = { kind: 'added' | 'changed' | 'retired' | 'removed'; text: string };

/** The rules of `before` and `after`: a live rule new or reworded is added or changed, one that left the live list with a tombstone is retired, one that left with none is removed. */
function ruleChanges(before: string, after: string): Change[] {
  const base = ruleLines(before);
  const head = ruleLines(after);
  const live = (lines: RuleLine[]): Map<string, RuleLine> => new Map(lines.filter((l) => l.section === 'live' && l.kind === 'rule').map((l) => [l.id as string, l]));
  const tombs = (lines: RuleLine[]): Map<string, RuleLine> => new Map(lines.filter((l) => l.section === 'retired' && l.kind === 'tombstone').map((l) => [l.id as string, l]));
  const [was, is, wasTomb, isTomb] = [live(base), live(head), tombs(base), tombs(head)];
  const [seeBase, seeHead] = [printer(before, BUSINESS_RULES_FILE), printer(after, BUSINESS_RULES_FILE)];
  const out: Change[] = [];
  for (const [id, l] of is) {
    const old = was.get(id);
    if (old === undefined) out.push({ kind: 'added', text: seeHead(l.line) });
    else if (ruleLineHash(old) !== ruleLineHash(l)) out.push({ kind: 'changed', text: seeHead(l.line) });
  }
  for (const [id, l] of was) {
    if (is.has(id) || wasTomb.has(id)) continue;
    const tomb = isTomb.get(id);
    out.push(tomb === undefined ? { kind: 'removed', text: seeBase(l.line) } : { kind: 'retired', text: seeHead(tomb.line) });
  }
  return out;
}

/** What a glossary entry means as a whole, so a reworded meaning, a new code identifier or a new synonym each make it changed. */
const signature = (e: GlossaryEntry): string => JSON.stringify([e.term, e.meaning, e.code, e.not]);

/** The glossary terms of `before` and `after`, compared without case: new, reworded, moved below the Retired heading, or gone. */
function glossaryChanges(before: string, after: string): Change[] {
  const base = glossaryEntries(before);
  const head = glossaryEntries(after);
  const section = (entries: GlossaryEntry[], which: 'live' | 'retired'): Map<string, GlossaryEntry> => {
    const map = new Map<string, GlossaryEntry>();
    for (const e of entries) if (e.section === which && !map.has(e.term.toLowerCase())) map.set(e.term.toLowerCase(), e);
    return map;
  };
  const [was, is, wasRetired, isRetired] = [section(base, 'live'), section(head, 'live'), section(base, 'retired'), section(head, 'retired')];
  const [seeBase, seeHead] = [printer(before, GLOSSARY_FILE), printer(after, GLOSSARY_FILE)];
  const out: Change[] = [];
  for (const [key, e] of is) {
    const old = was.get(key);
    if (old === undefined) out.push({ kind: 'added', text: seeHead(e.line) });
    else if (signature(old) !== signature(e)) out.push({ kind: 'changed', text: seeHead(e.line) });
  }
  for (const [key, e] of was) {
    if (is.has(key) || wasRetired.has(key)) continue;
    const gone = isRetired.get(key);
    out.push(gone === undefined ? { kind: 'removed', text: seeBase(e.line) } : { kind: 'retired', text: seeHead(gone.line) });
  }
  return out;
}

/**
 * The block of a pull request body for the rule and glossary lines the branch changed: the heading, the intro sentence, then one list line per item, rules first and then the glossary, each marked
 * `added rule`, `changed rule`, `retired rule` or `removed rule` (and the same for the glossary). `before` is the text at the merge base and `after` the text at the branch tip. Undefined when
 * nothing changed, so a branch that touches no product line writes the body it always did. The block ends with a blank line, ready to stand before the rest of the body.
 */
export function productPrBlock(before: ProductTexts, after: ProductTexts): string | undefined {
  const items = [
    ...ruleChanges(before.rules ?? '', after.rules ?? '').map((c) => `- ${c.kind} rule: ${c.text}`),
    ...glossaryChanges(before.glossary ?? '', after.glossary ?? '').map((c) => `- ${c.kind} glossary: ${c.text}`),
  ];
  return items.length === 0 ? undefined : [PRODUCT_PR_HEADING, '', PRODUCT_PR_INTRO, '', ...items, '', ''].join('\n');
}
