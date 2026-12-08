// The pure checks of audit group 7, the product files: a rules or glossary file that is missing or holds no live line, bold phrases of open tickets that the glossary does not hold, the `Code:`
// identifiers of the glossary, the rules whose enforcing test has no testcase in the full report, and the candidate lines that are ready to promote or have waited too long. The CLI reads the
// files, the tracked tree and the one batched search and hands the facts here; nothing here opens a file or starts a process. Every result is a fact for a person to read: none of it is a lint
// or gate finding.
import { stripHtmlComments, headingKey } from '../load/sections.js';
import type { Ticket } from '../model/snapshot.js';
import type { CandidateLine } from '../product/candidates.js';
import { enforcedByTarget } from '../product/enforced-by.js';
import { glossaryEntries } from '../product/glossary.js';
import { ruleLines } from '../product/rules.js';
import type { RuleLine } from '../product/rules.js';

/** A candidate counts as stale this many days after its `seen:` date, the same number as the default of `stale_draft_days`. */
export const CANDIDATE_STALE_DAYS = 90;

const DAY_MS = 24 * 60 * 60 * 1000;

export interface ProductEmpty {
  kind: 'rules' | 'glossary';
  state: 'missing' | 'empty';
}

/**
 * The product files that give an agent nothing: `missing` for a file that is not there, `empty` for one with no live line. A file equal to its template, one holding only the template's comment
 * or the old sample lines, and one whose only lines sit under the Retired heading all hold no live line. A `Rejected:` line alone is no rule. The rules come first, then the glossary.
 */
export function emptyProduct(texts: { rules?: string; glossary?: string }): ProductEmpty[] {
  const out: ProductEmpty[] = [];
  const live = (texts.rules === undefined ? [] : ruleLines(texts.rules)).filter((l) => l.section === 'live' && (l.kind === 'rule' || (l.kind === 'other' && !l.text.startsWith('- Rejected: '))));
  if (texts.rules === undefined) out.push({ kind: 'rules', state: 'missing' });
  else if (live.length === 0) out.push({ kind: 'rules', state: 'empty' });
  if (texts.glossary === undefined) out.push({ kind: 'glossary', state: 'missing' });
  else if (!glossaryEntries(texts.glossary).some((e) => e.section === 'live')) out.push({ kind: 'glossary', state: 'empty' });
  return out;
}

export interface TermFinding {
  ticket: string;
  phrase: string;
  kind: 'missing' | 'synonym';
  /** For a synonym: the live term the glossary says to use instead. */
  term?: string;
}

const BOLD = /\*\*([^*\n]+)\*\*/gu;
const HAS_LETTER = /\p{L}/u;
const normal = (s: string): string => s.trim().replace(/\s+/gu, ' ');
const key = (s: string): string => normal(s).toLowerCase();

/** The text lines of a ticket's Intent and acceptance criteria, comments removed, fences kept. */
function termLines(t: Ticket): string[] {
  return t.sections.filter((s) => ['intent', 'acceptance criteria'].includes(headingKey(s.heading))).flatMap((s) => stripHtmlComments(s.lines).map((l) => l.text));
}

/**
 * The bold phrases of each open or draft ticket's Intent and acceptance criteria that the glossary does not hold as a live term, or that a live entry lists after `Not:`. Compared without case and
 * with runs of spaces read as one. One finding per ticket and phrase, tickets in id order, phrases in written order. A glossary with no live entry judges nothing: its emptiness is the gap.
 */
export function missingTerms(tickets: readonly Ticket[], glossary: string | undefined): TermFinding[] {
  const live = glossary === undefined ? [] : glossaryEntries(glossary).filter((e) => e.section === 'live');
  if (live.length === 0) return [];
  const terms = new Set(live.map((e) => key(e.term)));
  const synonyms = new Map<string, string>();
  for (const e of live) for (const s of e.not) if (!synonyms.has(key(s))) synonyms.set(key(s), e.term);
  const out: TermFinding[] = [];
  for (const t of [...tickets].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))) {
    const status = t.frontmatter?.status;
    if (status !== 'open' && status !== 'draft') continue;
    const seen = new Set<string>();
    for (const line of termLines(t)) {
      for (const m of line.matchAll(BOLD)) {
        const phrase = normal(m[1]);
        const k = phrase.toLowerCase();
        if (!HAS_LETTER.test(phrase) || seen.has(k) || terms.has(k)) continue;
        seen.add(k);
        const use = synonyms.get(k);
        out.push(use === undefined ? { ticket: t.id, phrase, kind: 'missing' } : { ticket: t.id, phrase, kind: 'synonym', term: use });
      }
    }
  }
  return out;
}

export interface CodeRef {
  term: string;
  identifier: string;
}

const SAFE_IDENTIFIER = /^[^\s\p{C}]+$/u;

/**
 * The `Code:` identifiers of the live glossary entries, split into those that may be handed to a search and those that may not (one with a space or a control character, which is skipped and counted).
 * A leading dash is kept: the caller passes each identifier as the value of `-e`, never as an option.
 */
export function glossaryCode(glossary: string | undefined): { checked: CodeRef[]; skipped: CodeRef[] } {
  const checked: CodeRef[] = [];
  const skipped: CodeRef[] = [];
  if (glossary === undefined) return { checked, skipped };
  for (const e of glossaryEntries(glossary)) {
    if (e.section !== 'live') continue;
    for (const identifier of e.code) (SAFE_IDENTIFIER.test(identifier) ? checked : skipped).push({ term: e.term, identifier });
  }
  return { checked, skipped };
}

/** The checked identifiers that the search did not find, in glossary order. */
export const missingCode = (checked: readonly CodeRef[], found: ReadonlySet<string>): CodeRef[] => checked.filter((c) => !found.has(c.identifier));

export interface TestTarget {
  rule: string;
  file: string;
}

/** The part of a testcase id before its first `#`: the class or file name the report gave. */
const classOf = (id: string): string => (id.includes('#') ? id.slice(0, id.indexOf('#')) : '');
const slash = (s: string): string => s.replace(/\\/g, '/').replace(/^\.\//, '');
const stem = (path: string): string => {
  const last = path.slice(path.lastIndexOf('/') + 1);
  return last.includes('.') ? last.slice(0, last.indexOf('.')) : last;
};

/** Whether a testcase class names the test file: the same path, a path that ends the other, or the file's own name as the last dotted part of a namespace class. */
function fromFile(cls: string, file: string): boolean {
  const c = slash(cls);
  if (c === '') return false;
  if (c === file || c.endsWith('/' + file) || file.endsWith('/' + c)) return true;
  // a namespaced class (`Shop.FeesTests`) holds no path: it is the file's when its last part is the file's own name
  return !c.includes('/') && c.split('.').pop() === stem(file);
}

/**
 * The rules of the index enforced by `test:<file>` whose file has no testcase in the full test report. With no report, or one that holds no case, nothing is judged and the list is empty:
 * the caller says there was no report. The id of a case is the report's `<classname>#<name>`, so a case counts as coming from the file when its class is that path or ends with it, or is the
 * namespaced class named like the file; a report that names classes some other way lists the rule, and the audit says so in its text.
 */
export function testTargets(index: readonly RuleLine[], report: Readonly<Record<string, string>> | undefined): TestTarget[] {
  if (report === undefined) return [];
  const classes = [...new Set(Object.keys(report).map(classOf))];
  if (Object.keys(report).length === 0) return [];
  const out: TestTarget[] = [];
  for (const l of index) {
    if (l.id === undefined || l.enforced === undefined || enforcedByTarget(l.target ?? '').kind !== 'test') continue;
    const file = slash(l.enforced.value);
    if (!classes.some((c) => fromFile(c, file))) out.push({ rule: l.id, file });
  }
  return out;
}

export interface CandidateFacts {
  /** Every path of the repository. */
  tree: ReadonlySet<string>;
  /** The `Rejected:` lines of conventions.md and business-rules.md. */
  rejected: readonly string[];
  /** Ticket id to the `D-nn` tokens its Decisions section holds. */
  decisions: Readonly<Record<string, readonly string[]>>;
}

export type CandidateReady = 'test' | 'rejected' | 'source';

export interface CandidateState {
  line: number;
  ready?: CandidateReady;
  stale: boolean;
  days: number;
}

const wordsOf = (s: string): string[] => s.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
function runs(words: readonly string[], n: number): string[] {
  const out: string[] = [];
  for (let i = 0; i + n <= words.length; i++) out.push(words.slice(i, i + n).join(' '));
  return out;
}

const dayNumber = (day: string): number => {
  const m = /^([0-9]{4})-([0-9]{2})-([0-9]{2})$/.exec(day);
  return m === null ? Number.NaN : Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) / DAY_MS;
};

/**
 * One state per candidate line, in order. `ready` names the first promotion condition that holds: its `test:` file is in the tree, three words in a row of its text also stand in a `Rejected:` line, or its
 * `source: <ticket> <D-nn>` names a decision that ticket's Decisions hold. `stale` is true when the `seen:` date is more than `CANDIDATE_STALE_DAYS` days before `today` (a `YYYY-MM-DD`); `days` is that age.
 */
export function candidateStatus(candidates: readonly CandidateLine[], facts: CandidateFacts, today: string): CandidateState[] {
  const rejectedRuns = new Set(facts.rejected.flatMap((r) => runs(wordsOf(r), 3)));
  const now = dayNumber(today);
  return candidates.map((c) => {
    const days = Math.floor(now - dayNumber(c.seen));
    const stale = Number.isFinite(days) && days > CANDIDATE_STALE_DAYS;
    let ready: CandidateReady | undefined;
    if (c.test !== undefined && facts.tree.has(slash(c.test))) ready = 'test';
    else if (runs(wordsOf(c.text), 3).some((r) => rejectedRuns.has(r))) ready = 'rejected';
    else if (c.source !== undefined && (facts.decisions[c.source.ticket] ?? []).includes(c.source.decision)) ready = 'source';
    return { line: c.line, ...(ready === undefined ? {} : { ready }), stale, days: Number.isFinite(days) ? days : 0 };
  });
}

/** Ticket id to the `D-nn` tokens of its Decisions section (comments left out), in written order and without repeats; a ticket with none is absent. */
export function decisionsOf(tickets: Readonly<Record<string, Ticket>>): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const [id, t] of Object.entries(tickets)) {
    const section = t.sections.find((s) => headingKey(s.heading) === 'decisions');
    if (section === undefined) continue;
    const found = new Set<string>();
    for (const l of stripHtmlComments(section.lines)) for (const m of l.text.matchAll(/\bD-[0-9]+\b/gu)) found.add(m[0]);
    if (found.size > 0) out[id] = [...found];
  }
  return out;
}
