// The one definition of a rule line of accord/product/business-rules.md, of the two id spaces a rule id comes from, of the Retired section and of the lint checks that read them.
// A live rule line reads `- <id> <domain>: <rule text>`, optionally closed by the ` — enforced by: <target>` suffix that enforced-by.ts defines for conventions, so one
// suffix grammar serves both files. The id is `<ticket id>.r<n>` for a rule a ticket originates, or `<YYYYMMDD>-<INITIALS>.r<n>` for one no ticket originates; both are one id space,
// and an id never changes when its rule is reworded. Lines below the `## Retired` heading are tombstones. `accord lint`, the rule writer and delivery all read lines through
// `ruleLines`, so a line is judged the same way wherever it is read. Pure: no I/O and no `node:` import; a line is compared as a string and never opened or resolved.
import { fnv1a64 } from '../gate/hash.js';
import type { Finding } from '../model/finding.js';
import type { RepoSnapshot } from '../model/snapshot.js';
import { ENFORCED_BY_LINE, enforcedByTarget } from './enforced-by.js';
import type { EnforcedByTarget } from './enforced-by.js';
import { lineProblem, trimLineEnd, visibleLines } from './lines.js';

export const BUSINESS_RULES_FILE = 'accord/product/business-rules.md';
/** The heading below which every line is a tombstone of a rule that left the live list. */
export const RETIRED_HEADING = '## Retired';

// A ticket id part is the ticket schema's own charset, bounded so a long run of id characters costs one linear scan; a number starts at 1 and has no leading zero.
const TICKET_PART = '[A-Za-z0-9][A-Za-z0-9._-]{0,99}';
const NUMBER = '[1-9][0-9]{0,8}';
const ID_SOURCE = `(?:[0-9]{8}-[A-Z]{2,4}|${TICKET_PART})\\.r${NUMBER}`;
const DOMAIN = '[a-z][a-z0-9-]{0,39}';

/**
 * A rule id of either space. Groups: 1 and 2 are the date and the initials of a ticketless id, 3 is the ticket id of a ticket id, 4 is the number. A string such as
 * `20261207-LN` also fits the ticket charset, so the ticketless reading is tried first and a ticket id of that exact shape is read as ticketless.
 */
export const RULE_ID = new RegExp(`^(?:([0-9]{8})-([A-Z]{2,4})|(${TICKET_PART}))\\.r(${NUMBER})$`, 'u');
/** The shape of a live rule line once its enforced-by suffix is taken off: `- <id> <domain>: <rule text>`. Groups: id, domain, text. */
export const RULE_LINE = new RegExp(`^- (${ID_SOURCE}) (${DOMAIN}): (\\S.*)$`, 'u');
/** A refusal bound to a rule: `- Rejected: <id> <option> — <reason>`. Groups: id, option, reason. */
export const REJECTED_RULE_LINE = new RegExp(`^- Rejected: (${ID_SOURCE}) (\\S.*?) — (\\S.*)$`, 'u');
/** A proposal the owner refused that is no rule: `- Rejected: not a rule — <text> — <reason>`. Groups: text, reason. */
export const REJECTED_NOT_A_RULE_LINE = /^- Rejected: not a rule — (\S.*?) — (\S.*)$/u;
/**
 * A retired rule, valid only below the Retired heading: `- <id> retired by <origin>: <reason>`. The origin is what retired it: a ticket id, the `<YYYYMMDD>-<INITIALS>` of a ticketless run,
 * or a rule id of either space. Groups: id, the origin, reason.
 */
export const TOMBSTONE_LINE = new RegExp(`^- (${ID_SOURCE}) retired by (${ID_SOURCE}|${TICKET_PART}): (\\S.*)$`, 'u');

/** The two sample lines the template shipped before rule ids existed, copied as they stood; a file that still holds one is not asked for an id. */
export const LEGACY_RULE_SAMPLES: readonly string[] = [
  '- Sample rule: amounts are rounded to two decimal places, half away from zero',
  '- Sample rule: a request older than 30 days is treated as expired',
];

/**
 * The number a ticketless id may take, given the first number past the highest one its `<date>-<initials>.r` prefix holds. `accord rules write` and `accord upgrade` both give ticketless ids, from the
 * default branch and on branches of their own, so on one day a person's two runs could pick the same number and the two pull requests would each lint clean and meet in a duplicate. The writer
 * takes even numbers and the upgrade odd ones, so the two can never give the same id, whatever either has merged or not. The grammar is unchanged: every number is a number.
 */
export const ticketlessNumber = (next: number, source: 'writer' | 'upgrade'): number => (next % 2 === (source === 'writer' ? 0 : 1) ? next : next + 1);

export type RuleIdParts = { kind: 'ticket'; ticket: string; n: number } | { kind: 'ticketless'; date: string; initials: string; n: number };

/** The parts of a rule id, or undefined when `id` is no rule id. */
export function ruleIdParts(id: string): RuleIdParts | undefined {
  const m = RULE_ID.exec(id);
  if (m === null) return undefined;
  if (m[3] !== undefined) return { kind: 'ticket', ticket: m[3], n: Number(m[4]) };
  return { kind: 'ticketless', date: m[1], initials: m[2], n: Number(m[4]) };
}

export type RuleKind = 'rule' | 'rejected' | 'tombstone' | 'other';

/**
 * One list line of the file, at its 1-based line number. `id` is the id the line itself carries (a rule or a tombstone); `text` is the rule text of a rule line and the line itself otherwise.
 * A rule line may carry `target`, the token after its enforced-by suffix, and `enforced`, that token read by `enforcedByTarget`. A Rejected line carries `option` and `reason`, and `rule`
 * when it is bound to a rule (the proposed text of a not-a-rule line stands in `option`). A tombstone carries the id that retired the rule as `retiredBy`, and `reason`.
 */
export interface RuleLine {
  line: number;
  section: 'live' | 'retired';
  kind: RuleKind;
  id?: string;
  domain?: string;
  text: string;
  target?: string;
  enforced?: EnforcedByTarget;
  rule?: string;
  option?: string;
  reason?: string;
  retiredBy?: string;
}

const BOM = new RegExp('^' + String.fromCharCode(0xfeff));
const LIST_LINE = /^[-*+] /;

function classify(shown: string, line: number, section: 'live' | 'retired'): RuleLine {
  const other: RuleLine = { line, section, kind: 'other', text: shown };
  if (shown.startsWith('- Rejected: ')) {
    const bound = REJECTED_RULE_LINE.exec(shown);
    if (bound !== null) return { ...other, kind: 'rejected', rule: bound[1], option: bound[2], reason: bound[3] };
    const free = REJECTED_NOT_A_RULE_LINE.exec(shown);
    return free === null ? other : { ...other, kind: 'rejected', option: free[1], reason: free[2] };
  }
  // a tombstone is valid only below the Retired heading; above it the line is no rule and no tombstone
  const tomb = section === 'retired' ? TOMBSTONE_LINE.exec(shown) : null;
  if (tomb !== null) return { line, section, kind: 'tombstone', id: tomb[1], text: shown, retiredBy: tomb[2], reason: tomb[3] };
  const suffix = ENFORCED_BY_LINE.exec(shown);
  const rule = RULE_LINE.exec(suffix === null ? shown : '- ' + suffix[1]);
  if (rule === null) return other;
  return { line, section, kind: 'rule', id: rule[1], domain: rule[2], text: rule[3], ...(suffix === null ? {} : { target: suffix[2], enforced: enforcedByTarget(suffix[2]) }) };
}

/**
 * The list lines of a business rules file in line order. A BOM and CRLF ends are read away and a closed HTML comment hides what it covers; a `<!--` that never closes hides
 * nothing below it. A line equal to a legacy sample is left out. A line is `live` above the Retired heading and `retired` below it.
 */
export function ruleLines(text: string): RuleLine[] {
  const raw = text.replace(BOM, '').replace(/\r\n?/g, '\n').split('\n');
  const out: RuleLine[] = [];
  let section: 'live' | 'retired' = 'live';
  visibleLines(raw).visible.forEach((visible, i) => {
    const shown = trimLineEnd(visible);
    if (shown === RETIRED_HEADING) section = 'retired';
    else if (LIST_LINE.test(shown) && !LEGACY_RULE_SAMPLES.includes(shown)) out.push(classify(shown, i + 1, section));
  });
  return out;
}

/** The live rule lines that carry an id, in line order: the index every delivery and every citation reads. */
export const ruleIndex = (text: string): RuleLine[] => ruleLines(text).filter((l) => l.section === 'live' && l.kind === 'rule');

/** An id with the shape of a real one, put in a line to see whether the line would read as a rule line; it is never written. */
const PROBE_ID = '00000000-AB.r1';
/** The domain an id-less line with no lower-case domain of its own is given. */
const GENERAL_DOMAIN = 'general';

/**
 * The live list lines of a business rules file that carry no id, split by what an upgrade can do to them: `assignable` lines start `- ` and already read `<domain>: <rule text>` with a
 * lower-case domain, so an id alone makes them a rule line; `general` lines start `- ` but have no such domain (`- Late fee is 5%`), so they need the id and the domain `general` after it;
 * `unassignable` lines would still not be a rule line the delivery line check accepts (another bullet, a hidden character, a length over the cap with the id and domain added), so nothing is
 * written to them. A Rejected line is in none of them: `lint.product-rule-id` names it with its own fix. The lists hold 1-based line numbers in line order; a legacy sample line is in none.
 * The length is judged with an id of the shortest form, so a line that fits only up to `r9` may still be left by `assignRuleIds`, which judges it with its real id.
 */
export function idlessRuleLines(text: string): { assignable: number[]; general: number[]; unassignable: number[] } {
  const raw = splitKeepingEnds(text);
  const assignable: number[] = [];
  const general: number[] = [];
  const unassignable: number[] = [];
  for (const l of ruleLines(text)) {
    if (l.section !== 'live' || l.kind !== 'other' || l.text.startsWith('- Rejected: ')) continue;
    const written = raw.lines[l.line - 1];
    const opens = l.text.startsWith('- ') && written !== undefined && withoutBom(written, l.line).startsWith('- ');
    const how = opens ? given(l.text, PROBE_ID, l.line) : undefined;
    (how === undefined ? unassignable : how === 'general' ? general : assignable).push(l.line);
  }
  return { assignable, general, unassignable };
}

/** How `id` makes the visible list line `shown` a rule line that may be delivered: with the id alone, with the id and the domain `general`, or not at all. */
function given(shown: string, id: string, line: number): 'id' | 'general' | undefined {
  const body = shown.slice(2);
  for (const [how, written] of [['id', `- ${id} ${body}`], ['general', `- ${id} ${GENERAL_DOMAIN}: ${body}`]] as const) {
    if (classify(written, line, 'live').kind === 'rule') return lineProblem(written) === undefined ? how : undefined;
  }
  return undefined;
}

/** A line's text without the byte order mark that opens the file (only line 1 can hold it). */
const withoutBom = (line: string, n: number): string => (n === 1 && BOM.test(line) ? line.replace(BOM, '') : line);

/** The text cut into its lines and the ends that followed them, so joining them again gives the text back exactly. */
function splitKeepingEnds(text: string): { lines: string[]; ends: string[] } {
  const lines: string[] = [];
  const ends: string[] = [];
  const re = /\r\n|\r|\n/g;
  let from = 0;
  for (let m = re.exec(text); m !== null; m = re.exec(text)) {
    lines.push(text.slice(from, m.index));
    ends.push(m[0]);
    from = m.index + m[0].length;
  }
  lines.push(text.slice(from));
  ends.push('');
  return { lines, ends };
}

/**
 * Gives each id-less live rule line that an id (and, when it has no lower-case domain, the domain `general`) makes a deliverable rule line the next id, `<prefix><n>` counting up from `start`
 * in line order. The id goes straight after the `- ` that opens the line, followed by `general: ` when the line had no domain. Every other byte of the text stays as written: the other lines, the
 * line ends (CRLF, CR or LF), a byte order mark, the text after the colon and a trailing enforced-by suffix. `assigned` lists each id with its 1-based line, and `domain: 'general'` when the
 * domain was given. A line left unchanged is not in `assigned` and takes no number: `left` holds the lines `idlessRuleLines` called assignable that the real id and domain would make over
 * the line cap; the lines it called `unassignable` are not in `left`, the caller lists both. `step` is the distance between two numbers (the upgrade takes every second one, see `ticketlessNumber`).
 */
export function assignRuleIds(
  text: string,
  prefix: string,
  start: number,
  step = 1,
): { text: string; assigned: { line: number; id: string; domain?: 'general' }[]; left: number[] } {
  const found = idlessRuleLines(text);
  const candidates = [...found.assignable, ...found.general].sort((a, b) => a - b);
  if (candidates.length === 0) return { text, assigned: [], left: [] };
  const shown = new Map(ruleLines(text).map((l) => [l.line, l.text]));
  const { lines, ends } = splitKeepingEnds(text);
  const assigned: { line: number; id: string; domain?: 'general' }[] = [];
  const left: number[] = [];
  let n = start;
  for (const line of candidates) {
    const id = `${prefix}${n}`;
    const how = given(shown.get(line) as string, id, line);
    if (how === undefined) {
      left.push(line);
      continue;
    }
    n += step;
    const held = lines[line - 1];
    const bom = line === 1 && BOM.test(held) ? held.slice(0, 1) : '';
    lines[line - 1] = `${bom}- ${id} ${how === 'general' ? `${GENERAL_DOMAIN}: ` : ''}${held.slice(bom.length + 2)}`;
    assigned.push(how === 'general' ? { line, id, domain: GENERAL_DOMAIN } : { line, id });
  }
  return { text: lines.map((l, i) => l + ends[i]).join(''), assigned, left };
}

/** A hash of a rule line that does not move with its id: 16 hex digits of FNV-1a over the line after the id, runs of whitespace collapsed and both ends trimmed. */
export function ruleHash(line: string): string {
  const flat = line.replace(/\s+/g, ' ').trim();
  const lead = new RegExp(`^- ${ID_SOURCE}(?: |$)`, 'u').exec(flat);
  const after = lead === null ? flat : flat.slice(lead[0].length).trim();
  return fnv1a64(after).slice('fnv1a64:'.length);
}

/** The hash a record keeps for a rule line: the line without its id and without its enforced-by suffix, so rewording the rule moves it and giving it a target does not. */
export const ruleLineHash = (l: RuleLine): string => ruleHash(`- ${l.id} ${l.domain}: ${l.text}`);

/** One rule a package delivered: its id, the hash of its line at that time, and `added` for a rule the ticket itself added. */
export interface DeliveredRule {
  id: string;
  hash: string;
  added?: true;
}

const DELIVERED_PREFIX = 'Delivered: ';
/** The longest `Delivered:` line a record holds: more entries wrap to the next line. */
export const DELIVERED_MAX_LINE = 300;
const DELIVERED_ENTRY = /^(\S+) ([0-9a-f]{16})( \(added\))?$/;

/** The `Delivered:` lines of a list of delivered rules, entries joined by `; `, each line at most DELIVERED_MAX_LINE characters. None for an empty list. */
export function formatDelivered(rules: readonly DeliveredRule[]): string[] {
  const out: string[] = [];
  let line = '';
  for (const r of rules) {
    const entry = `${r.id} ${r.hash}${r.added === true ? ' (added)' : ''}`;
    if (line !== '' && (line + '; ' + entry).length > DELIVERED_MAX_LINE) {
      out.push(line);
      line = '';
    }
    line = line === '' ? DELIVERED_PREFIX + entry : line + '; ' + entry;
  }
  if (line !== '') out.push(line);
  return out;
}

/** The `Delivered:` lines for the rule lines a package delivered (`index`, the default branch's live rules) and the ones the ticket added (`added`), each with the hash of its line. */
export const deliveredLines = (index: readonly RuleLine[], added: readonly RuleLine[] = []): string[] =>
  formatDelivered([
    ...index.map((l): DeliveredRule => ({ id: l.id as string, hash: ruleLineHash(l) })),
    ...added.map((l): DeliveredRule => ({ id: l.id as string, hash: ruleLineHash(l), added: true })),
  ]);

/**
 * The rules the `Delivered:` lines name. A line is read whole or not at all: a line over DELIVERED_MAX_LINE characters, one that does not start `Delivered: `, or one with an entry that is not
 * `<rule id> <16 lower-case hex digits>[ (added)]` grants nothing, so a hand-edited or damaged line can never grant a rule it does not clearly name. An id named twice keeps its first entry.
 */
export function parseDelivered(lines: readonly string[]): DeliveredRule[] {
  const out: DeliveredRule[] = [];
  const seen = new Set<string>();
  for (const raw of lines) {
    const line = raw.replace(/^(?:[-*]\s+)/, '').trimEnd();
    if (line.length > DELIVERED_MAX_LINE || !line.startsWith(DELIVERED_PREFIX)) continue;
    const read: DeliveredRule[] = [];
    for (const part of line.slice(DELIVERED_PREFIX.length).split('; ')) {
      const m = DELIVERED_ENTRY.exec(part);
      if (m === null || RULE_ID.exec(m[1]) === null) {
        read.length = 0;
        break;
      }
      read.push({ id: m[1], hash: m[2], ...(m[3] === undefined ? {} : { added: true as const }) });
    }
    for (const r of read) {
      if (seen.has(r.id)) continue;
      seen.add(r.id);
      out.push(r);
    }
  }
  return out;
}

type Draft = Omit<Finding, 'level' | 'rule'>;

const textOf = (snapshot: RepoSnapshot): string | undefined => (Object.hasOwn(snapshot.files, BUSINESS_RULES_FILE) ? snapshot.files[BUSINESS_RULES_FILE] : undefined);

const RULE_FIX = 'give the line an id with accord rules write, or run accord upgrade';
const REJECTED_FIX = 'write it as `- Rejected: <rule id> <option> — <reason>`, or as `- Rejected: not a rule — <text> — <reason>`';

/**
 * The lint check of `lint.product-rule-id`: one draft per live list line that is no rule line with an id, no Rejected line of either shape and no legacy sample, at that line.
 * A tombstone above the Retired heading is such a line. The reason never quotes the line. An absent file has none.
 */
export function productRuleId(snapshot: RepoSnapshot): Draft[] {
  const text = textOf(snapshot);
  if (text === undefined) return [];
  const out: Draft[] = [];
  for (const l of ruleLines(text)) {
    if (l.section !== 'live' || l.kind === 'rule' || l.kind === 'rejected') continue;
    const reason = l.text.startsWith('- Rejected: ')
      ? `the Rejected line names neither a rule id nor "not a rule" - fix: ${REJECTED_FIX}`
      : `the rule line carries no id - fix: ${RULE_FIX}`;
    out.push({ file: BUSINESS_RULES_FILE, line: l.line, reason });
  }
  return out;
}

/** The lint check of `lint.product-rule-duplicate`: one draft per id that an earlier line of either section already holds, at the later line, naming the earlier one. An absent file has none. */
export function productRuleDuplicate(snapshot: RepoSnapshot): Draft[] {
  const text = textOf(snapshot);
  if (text === undefined) return [];
  const first = new Map<string, number>();
  const out: Draft[] = [];
  for (const l of ruleLines(text)) {
    if (l.id === undefined) continue;
    const seen = first.get(l.id);
    if (seen === undefined) {
      first.set(l.id, l.line);
      continue;
    }
    out.push({
      file: BUSINESS_RULES_FILE,
      line: l.line,
      reason: `the rule id ${l.id} is already held by line ${seen} - fix: give this rule an id of its own; a retired rule keeps its id in the Retired section and the id is never reused`,
    });
  }
  return out;
}

/**
 * The lint check of `lint.product-rule-origin`: one draft per live rule line whose ticket-space id names a ticket that is in neither the working tree nor the default branch
 * (a ticket renamed without its rule ids). A ticketless id has no ticket and is never reported; a tombstone is history and is not asked for its ticket. An absent file has none.
 */
export function productRuleOrigin(snapshot: RepoSnapshot): Draft[] {
  const text = textOf(snapshot);
  if (text === undefined) return [];
  const known = (ticket: string): boolean => Object.hasOwn(snapshot.tickets, ticket) || (snapshot.defaultRef !== undefined && Object.hasOwn(snapshot.defaultRef.snapshot.tickets, ticket));
  const out: Draft[] = [];
  for (const l of ruleIndex(text)) {
    const parts = ruleIdParts(l.id as string);
    if (parts === undefined || parts.kind !== 'ticket' || known(parts.ticket)) continue;
    out.push({
      file: BUSINESS_RULES_FILE,
      line: l.line,
      reason: `the rule id names ticket ${parts.ticket}, which does not exist - fix: when a ticket id was renamed, rename its rule ids in the same commit`,
    });
  }
  return out;
}
