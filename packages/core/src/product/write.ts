// The pure half of the product writer: it reads the action lines a session hands over (`add:`, `change <key>:`, `retire <key>:`, `reject <id>:`, `not a rule:`, `promote <n>:`) and applies them
// to the text of accord/product/business-rules.md, glossary.md or candidates.md, returning the new text and the lines it wrote. A rule is never deleted: a retired rule moves under the Retired
// heading as a tombstone, and a changed rule keeps its id. Every line it writes passes the delivery line check and the grammar of its own file, so what is written is what delivery delivers.
// Pure: no I/O and no `node:` import; the command reads the files and the git identity, and writes the result.
import { candidateLines } from './candidates.js';
import { glossaryEntries } from './glossary.js';
import { lineProblem, trimLineEnd, visibleLines } from './lines.js';
import { RETIRED_HEADING, RULE_ID, ruleLines, ticketlessNumber } from './rules.js';
import { SECRET_FIX, secretProblem } from './secret.js';

export type ProductKind = 'rules' | 'glossary' | 'candidates';

/** One action of the input file with the 1-based line of the input file it came from. `key` is a rule id, or a term for the glossary. */
export type ProductAction =
  | { type: 'add'; line: number; body: string }
  | { type: 'change'; line: number; key: string; body: string }
  | { type: 'retire'; line: number; key: string; reason: string }
  | { type: 'reject'; line: number; id: string; option: string; reason: string }
  | { type: 'not-a-rule'; line: number; text: string; reason: string }
  | { type: 'promote'; line: number; target: number; body: string };

/** What a writer run is for: a ticket (ids `<ticket id>.r<n>`) or a run with no ticket (ids `<YYYYMMDD>-<INITIALS>.r<n>`, `ticketless` holding `<YYYYMMDD>-<INITIALS>`). */
export type ProductOrigin = { ticket: string } | { ticketless: string };

export interface WrittenLine {
  /** The 1-based line of the file as returned (the rules file, or the glossary or candidates file). */
  line: number;
  text: string;
}

export type ParsedActions = { ok: true; actions: ProductAction[] } | { ok: false; line: number; reason: string };
export type AppliedActions = { ok: true; text: string; candidates?: string; written: WrittenLine[] } | { ok: false; line: number; reason: string };

export interface ApplyOptions {
  /** Further texts of the same file whose ids must not be reused (the default branch's copy, when `current` is a working copy). */
  alsoSeen?: readonly string[];
  /** The text of candidates.md, needed by `promote` of the rules kind; the result then holds the candidates text with the promoted lines gone. */
  candidates?: string;
}

const BOM = new RegExp('^' + String.fromCharCode(0xfeff));
const ALLOWED: Readonly<Record<ProductKind, readonly ProductAction['type'][]>> = {
  rules: ['add', 'change', 'retire', 'reject', 'not-a-rule', 'promote'],
  glossary: ['add', 'change', 'retire'],
  candidates: ['add'],
};
const PREFIX_FIX = 'one action per line: add: <line>, change <key>: <line>, retire <key>: <reason>, reject <rule id>: <option> — <reason>, not a rule: <text> — <reason>, promote <candidates line>: <rule line>';

const refuse = (line: number, reason: string): { ok: false; line: number; reason: string } => ({ ok: false, line, reason });

/**
 * The actions of an input file in line order. A BOM and CRLF ends are read away and blank lines are skipped; a line that opens with no action word, or with one the kind does not take,
 * stops the read at that line. An action word with a part missing (no `: `, no ` — ` where one is needed) is refused the same way. A line that holds a key shape or a credentialed URL is refused the same way,
 * before any file is read. An input with no action returns an empty list.
 */
export function parseProductActions(kind: ProductKind, text: string): ParsedActions {
  const actions: ProductAction[] = [];
  const lines = text.replace(BOM, '').replace(/\r\n?/g, '\n').split('\n');
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i].trimEnd();
    if (raw.trim() === '') continue;
    const line = i + 1;
    const secret = secretProblem(raw);
    if (secret !== undefined) return refuse(line, `the line ${secret.reason} - fix: ${SECRET_FIX}`);
    let action: ProductAction | undefined;
    let m: RegExpExecArray | null;
    if ((m = /^add: (\S.*)$/u.exec(raw)) !== null) action = { type: 'add', line, body: m[1] };
    else if ((m = /^change (\S.*?): (\S.*)$/u.exec(raw)) !== null) action = { type: 'change', line, key: m[1], body: m[2] };
    else if ((m = /^retire (\S.*?): (\S.*)$/u.exec(raw)) !== null) action = { type: 'retire', line, key: m[1], reason: m[2] };
    else if ((m = /^reject (\S+): (\S.*?) — (\S.*)$/u.exec(raw)) !== null) action = { type: 'reject', line, id: m[1], option: m[2], reason: m[3] };
    else if ((m = /^not a rule: (\S.*?) — (\S.*)$/u.exec(raw)) !== null) action = { type: 'not-a-rule', line, text: m[1], reason: m[2] };
    else if ((m = /^promote ([1-9][0-9]{0,8}): (\S.*)$/u.exec(raw)) !== null) action = { type: 'promote', line, target: Number(m[1]), body: m[2] };
    if (action === undefined) return refuse(line, `the line is no action - fix: write ${PREFIX_FIX}`);
    if (!ALLOWED[kind].includes(action.type)) {
      const word = action.type === 'not-a-rule' ? 'not a rule' : action.type;
      return refuse(line, `"${word}" is not an action of ${kind} - fix: the ${kind} file takes ${ALLOWED[kind].map((t) => (t === 'not-a-rule' ? 'not a rule' : t)).join(', ')}`);
    }
    actions.push(action);
  }
  return { ok: true, actions };
}

const escapeRegExp = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * The number after the highest `<prefix><n>` that any of the texts holds, anywhere in them (live lines, tombstones, Rejected lines, even a hidden one), so a number once used is never
 * used again. `prefix` ends in `.r`, for example `ST-1.r` or `20261207-AB.r`; an id of another ticket that merely ends with the same characters is not counted.
 */
export function nextRuleNumber(prefix: string, texts: readonly string[]): number {
  const re = new RegExp(`(?<![A-Za-z0-9._-])${escapeRegExp(prefix)}([1-9][0-9]{0,8})(?![0-9])`, 'g');
  let highest = 0;
  for (const text of texts) for (const m of text.matchAll(re)) highest = Math.max(highest, Number(m[1]));
  return highest + 1;
}

/** A file's lines with its own line ending and BOM kept: edits work on `lines`, `close` joins them back. */
interface Doc {
  bom: string;
  eol: string;
  lines: string[];
}

function open(text: string): Doc {
  return { bom: BOM.test(text) ? String.fromCharCode(0xfeff) : '', eol: text.includes('\r\n') ? '\r\n' : '\n', lines: text.replace(BOM, '').replace(/\r\n?/g, '\n').split('\n') };
}

function close(doc: Doc): string {
  const lines = doc.lines.length > 0 && doc.lines[doc.lines.length - 1] === '' ? doc.lines : [...doc.lines, ''];
  return doc.bom + lines.join(doc.eol);
}

const textOf = (doc: Doc): string => doc.bom + doc.lines.join(doc.eol);

/** The index of the Retired heading in the visible lines of the doc (a heading inside a comment is no heading), or -1. */
const retiredIndex = (doc: Doc): number => visibleLines(doc.lines).visible.findIndex((v) => trimLineEnd(v) === RETIRED_HEADING);

/** The index after the last line that holds anything before `end` (the heading, or the end of the file). */
function afterLastContent(doc: Doc, end: number): number {
  let i = end;
  while (i > 0 && doc.lines[i - 1].trim() === '') i--;
  return i;
}

/** Appends `added` at the end of the live list: after the last non-blank line above the Retired heading, or of the file when it has none; a list that has no item yet is set off by a blank line. */
function appendLive(doc: Doc, added: readonly string[]): void {
  const heading = retiredIndex(doc);
  const at = afterLastContent(doc, heading === -1 ? doc.lines.length : heading);
  doc.lines.splice(at, 0, ...(at > 0 && !/^[-*+] /.test(doc.lines[at - 1]) ? [''] : []), ...added);
}

/** Appends `added` under the Retired heading, creating the heading at the end of the file when it is absent. The section runs to the end of the file, so blank lines after its last line are dropped. */
function appendRetired(doc: Doc, added: readonly string[]): void {
  const heading = retiredIndex(doc);
  const at = afterLastContent(doc, doc.lines.length);
  const lead = heading === -1 ? [...(at === 0 ? [] : ['']), RETIRED_HEADING, ''] : at === heading + 1 ? [''] : [];
  doc.lines.length = at;
  doc.lines.push(...lead, ...added, '');
}

/** Why a line may not be written: the delivery line check, an HTML comment marker. */
function lineFault(line: string): string | undefined {
  const verdict = lineProblem(line);
  if (verdict !== undefined) return `${verdict.reason} - fix: ${verdict.fix}`;
  if (line.includes('<!--') || line.includes('-->')) return 'holds an HTML comment marker - fix: take the comment marker out of the line';
  return undefined;
}

const RULE_SHAPE = 'write it as "<domain>: <rule text>" with a lower-case domain word, optionally closed by " — enforced by: <target>"';
const ENTRY_SHAPE = 'write it as "**<term>** — <meaning>", optionally followed by " — Code: <identifier>, ..." and then " — Not: <synonym>, ..."';
const CANDIDATE_SHAPE = 'write it as "<observed behaviour> — evidence: <path>[#<symbol>] — seen: <YYYY-MM-DD>"';

const sameTerm = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase();

/** The retirer written into a tombstone: the ticket id, or the `<YYYYMMDD>-<INITIALS>` of the run. */
const originName = (origin: ProductOrigin): string => ('ticket' in origin ? origin.ticket : origin.ticketless);

/** Applies the actions in order to `current`; a refusal names the input line of the action and nothing is returned to write. */
export function applyProductActions(kind: ProductKind, current: string, actions: readonly ProductAction[], origin: ProductOrigin, options: ApplyOptions = {}): AppliedActions {
  const doc = open(current);
  const prefix = `${originName(origin)}.r`;
  const seen = [...(options.alsoSeen ?? [])];
  const wrote: string[] = [];
  const removedCandidates = new Set<number>();
  const candidates = options.candidates === undefined ? undefined : candidateLines(options.candidates).lines;

  /** An unused id of this run's space, or a refusal reason. */
  const newId = (): string | undefined => {
    const next = nextRuleNumber(prefix, [textOf(doc), ...seen]);
    const id = `${prefix}${'ticketless' in origin ? ticketlessNumber(next, 'writer') : next}`;
    return RULE_ID.test(id) ? id : undefined;
  };
  const noId = `no rule id is left for ${originName(origin)}`;

  for (const action of actions) {
    const at = action.line;
    if (!ALLOWED[kind].includes(action.type)) return refuse(at, `the action is not one of ${kind} - fix: the ${kind} file takes ${ALLOWED[kind].join(', ')}`);
    if (kind === 'rules') {
      const parsed = ruleLines(textOf(doc));
      const live = (id: string) => parsed.find((l) => l.section === 'live' && l.kind === 'rule' && l.id === id);
      const gone = (id: string) => parsed.some((l) => l.kind === 'tombstone' && l.id === id);
      const whyNot = (id: string): string => (gone(id) ? `${id} is already retired - fix: a retired rule is never changed; add a new rule instead` : `${id} is no rule of this file - fix: name an id the file holds`);
      const ruleFault = (line: string, id: string): string | undefined => {
        const fault = lineFault(line);
        if (fault !== undefined) return fault;
        const read = ruleLines(line)[0];
        return read !== undefined && read.kind === 'rule' && read.id === id ? undefined : `the line does not read as a rule - fix: ${RULE_SHAPE}`;
      };

      if (action.type === 'add' || action.type === 'promote') {
        const id = newId();
        if (id === undefined) return refuse(at, noId);
        const line = `- ${id} ${action.body}`;
        const fault = ruleFault(line, id);
        if (fault !== undefined) return refuse(at, fault);
        if (action.type === 'promote') {
          const hit = candidates?.find((c) => c.line === action.target);
          if (candidates === undefined) return refuse(at, 'promote needs the candidates file - fix: run it where origin has accord/product/candidates.md');
          if (hit === undefined) return refuse(at, `line ${action.target} of candidates.md is no candidate line - fix: name the line number of a candidate`);
          if (removedCandidates.has(action.target)) return refuse(at, `line ${action.target} of candidates.md is promoted twice - fix: promote each candidate once`);
          removedCandidates.add(action.target);
        }
        appendLive(doc, [line]);
        wrote.push(line);
      } else if (action.type === 'change') {
        if (!RULE_ID.test(action.key)) return refuse(at, `"${action.key}" is no rule id - fix: name an id such as ST-1.r2`);
        const old = live(action.key);
        if (old === undefined) return refuse(at, whyNot(action.key));
        const line = `- ${action.key} ${action.body}`;
        const fault = ruleFault(line, action.key);
        if (fault !== undefined) return refuse(at, fault);
        doc.lines[old.line - 1] = line;
        wrote.push(line);
      } else if (action.type === 'retire') {
        if (!RULE_ID.test(action.key)) return refuse(at, `"${action.key}" is no rule id - fix: name an id such as ST-1.r2`);
        const old = live(action.key);
        if (old === undefined) return refuse(at, whyNot(action.key));
        const tomb = `- ${action.key} retired by ${originName(origin)}: ${action.reason}`;
        const fault = lineFault(tomb);
        if (fault !== undefined) return refuse(at, fault);
        const read = ruleLines(`${RETIRED_HEADING}\n${tomb}`)[0];
        if (read === undefined || read.kind !== 'tombstone' || read.id !== action.key) return refuse(at, 'the reason does not make a tombstone - fix: give a reason in words');
        // the rule-bound Rejected lines leave with the rule and stay beneath its tombstone
        const bound = parsed.filter((l) => l.section === 'live' && l.kind === 'rejected' && l.rule === action.key);
        const drop = new Set([old.line, ...bound.map((b) => b.line)]);
        const moved = bound.map((b) => doc.lines[b.line - 1]);
        doc.lines = doc.lines.filter((_, i) => !drop.has(i + 1));
        appendRetired(doc, [tomb, ...moved]);
        wrote.push(tomb);
      } else if (action.type === 'reject') {
        const old = live(action.id);
        if (old === undefined) return refuse(at, whyNot(action.id));
        const line = `- Rejected: ${action.id} ${action.option} — ${action.reason}`;
        const fault = lineFault(line);
        if (fault !== undefined) return refuse(at, fault);
        const read = ruleLines(line)[0];
        if (read === undefined || read.kind !== 'rejected' || read.rule !== action.id) return refuse(at, 'the line does not read as a Rejected line - fix: write reject <rule id>: <option> — <reason>');
        // directly under the rule, after the Rejected lines it already has
        let next = old.line;
        while (parsed.some((l) => l.line === next + 1 && l.kind === 'rejected' && l.rule === action.id)) next++;
        doc.lines.splice(next, 0, line);
        wrote.push(line);
      } else if (action.type === 'not-a-rule') {
        const line = `- Rejected: not a rule — ${action.text} — ${action.reason}`;
        const fault = lineFault(line);
        if (fault !== undefined) return refuse(at, fault);
        const read = ruleLines(line)[0];
        if (read === undefined || read.kind !== 'rejected' || read.rule !== undefined) return refuse(at, 'the line does not read as a Rejected line - fix: write not a rule: <text> — <reason>');
        appendLive(doc, [line]);
        wrote.push(line);
      }
    } else if (kind === 'glossary') {
      const entries = glossaryEntries(textOf(doc));
      const liveTerm = (term: string) => entries.find((e) => e.section === 'live' && sameTerm(e.term, term));
      const entryFault = (line: string, term?: string): string | undefined => {
        const fault = lineFault(line);
        if (fault !== undefined) return fault;
        const read = glossaryEntries(line)[0];
        if (read === undefined || read.problem !== undefined) return `the line does not read as a glossary entry - fix: ${ENTRY_SHAPE}`;
        if (term !== undefined && !sameTerm(read.term, term)) return 'the entry names another term than the one to change - fix: keep the term; retire it and add the new term to rename';
        return undefined;
      };
      if (action.type === 'add') {
        const line = `- ${action.body}`;
        const fault = entryFault(line);
        if (fault !== undefined) return refuse(at, fault);
        const term = (glossaryEntries(line)[0] as { term: string }).term;
        const held = liveTerm(term);
        if (held !== undefined) return refuse(at, `the term is already defined on line ${held.line} - fix: change that entry, or give this one the other word the team uses`);
        appendLive(doc, [line]);
        wrote.push(line);
      } else if (action.type === 'change') {
        const old = liveTerm(action.key);
        if (old === undefined) return refuse(at, entries.some((e) => e.section === 'retired' && sameTerm(e.term, action.key)) ? 'the term is already retired - fix: add it again as a new entry' : 'the term is no entry of this file - fix: name a term the glossary holds');
        const line = `- ${action.body}`;
        const fault = entryFault(line, action.key);
        if (fault !== undefined) return refuse(at, fault);
        doc.lines[old.line - 1] = line;
        wrote.push(line);
      } else if (action.type === 'retire') {
        const old = liveTerm(action.key);
        if (old === undefined) return refuse(at, entries.some((e) => e.section === 'retired' && sameTerm(e.term, action.key)) ? 'the term is already retired - fix: nothing to do' : 'the term is no entry of this file - fix: name a term the glossary holds');
        const tomb = `- **${old.term}** — retired by ${originName(origin)}: ${action.reason}`;
        const fault = entryFault(tomb);
        if (fault !== undefined) return refuse(at, fault);
        doc.lines.splice(old.line - 1, 1);
        appendRetired(doc, [tomb]);
        wrote.push(tomb);
      }
    } else if (action.type === 'add') {
      const line = `- ${action.body}`;
      const fault = lineFault(line);
      if (fault !== undefined) return refuse(at, fault);
      const read = candidateLines(line);
      if (read.lines.length !== 1 || read.problems.length > 0) return refuse(at, `the line does not read as a candidate - fix: ${CANDIDATE_SHAPE}`);
      appendLive(doc, [line]);
      wrote.push(line);
    }
  }

  const text = close(doc);
  const final = open(text).lines;
  const taken = new Set<number>();
  const written: WrittenLine[] = wrote.map((line) => {
    let i = final.findIndex((l, k) => l === line && !taken.has(k));
    if (i === -1) i = 0;
    taken.add(i);
    return { line: i + 1, text: line };
  });
  if (options.candidates === undefined) return { ok: true, text, written };
  const rest = open(options.candidates);
  rest.lines = rest.lines.filter((_, i) => !removedCandidates.has(i + 1));
  return { ok: true, text, candidates: close(rest), written };
}
