// The one definition of an entry of accord/product/glossary.md and of the two lint checks that read it. An entry reads `- **<term>** — <meaning>`, optionally followed by
// ` — Code: <identifier>, ...` and then ` — Not: <synonym>, ...`, all on one line. `glossaryEntries` never guesses: a line that does not fit is no entry, and `lint.glossary-entry`
// says so at its line number without printing it. Every entry goes through `lineProblem`, so the hidden-character rule of every product line (U+200C and U+200D stay between two
// letters, a bidi control is refused) applies here unchanged. Pure: no I/O and no `node:` import.
import type { Finding } from '../model/finding.js';
import type { RepoSnapshot } from '../model/snapshot.js';
import type { CeilingDraft } from './cap.js';
import { lineProblem, trimLineEnd, visibleLines } from './lines.js';
import type { LineVerdict } from './lines.js';
import { RETIRED_HEADING } from './rules.js';

export const GLOSSARY_FILE = 'accord/product/glossary.md';

/** The two sample entries the template shipped before 0.32.0, copied as they stood; a file that still holds one is not asked to be anything else and the sample counts for nothing. */
export const LEGACY_GLOSSARY_SAMPLES: readonly string[] = [
  '- **Sample term** — what the term means to the business, in one sentence',
  '- **Another sample term** — replace both entries with the words your team actually uses',
];

/** The shape of an entry before its optional parts are taken off its end: `- **<term>** — <rest>`. Groups: the term as written, the rest. */
export const GLOSSARY_LINE = /^- \*\*([^*]*)\*\* — (\S.*)$/u;

export interface GlossaryEntry {
  line: number;
  section: 'live' | 'retired';
  term: string;
  meaning: string;
  /** The identifiers of the `Code:` part, in written order; empty when the line has none. */
  code: string[];
  /** The synonyms of the `Not:` part, in written order; empty when the line has none. */
  not: string[];
  /** Why the line may not be delivered, when `lineProblem` refuses it. */
  problem?: LineVerdict;
}

const BOM = new RegExp('^' + String.fromCharCode(0xfeff));
const HEADING = /^#{1,6}(?:\s|$)/;
const SAMPLES: ReadonlySet<string> = new Set(LEGACY_GLOSSARY_SAMPLES);

/** The items of a `Code:` or `Not:` part, or undefined when the part is not one or lists nothing. */
function listed(segment: string, label: string): string[] | undefined {
  if (!segment.startsWith(label + ': ')) return undefined;
  const items = segment.slice(label.length + 2).split(',').map((s) => s.trim()).filter((s) => s !== '');
  return items.length === 0 ? undefined : items;
}

/** A line as an entry, or undefined when it is none. The `Not:` part is taken off the end first, then the `Code:` part; a part that would leave no meaning stays in the meaning. */
function parseEntry(shown: string, line: number, section: 'live' | 'retired'): GlossaryEntry | undefined {
  const m = GLOSSARY_LINE.exec(shown);
  if (m === null) return undefined;
  const term = m[1].trim();
  if (term === '') return undefined;
  const segments = m[2].split(' — ');
  let not: string[] = [];
  let code: string[] = [];
  const tailNot = segments.length > 1 ? listed(segments[segments.length - 1], 'Not') : undefined;
  if (tailNot !== undefined) {
    not = tailNot;
    segments.pop();
  }
  const tailCode = segments.length > 1 ? listed(segments[segments.length - 1], 'Code') : undefined;
  if (tailCode !== undefined) {
    code = tailCode;
    segments.pop();
  }
  const problem = lineProblem(shown);
  return { line, section, term, meaning: segments.join(' — '), code, not, ...(problem === undefined ? {} : { problem }) };
}

interface Visible {
  line: number;
  section: 'live' | 'retired';
  shown: string;
}

/** The visible, non-blank lines of a glossary in line order with their section; a BOM and CRLF are read away and a closed HTML comment hides what it covers. */
function visibleOf(text: string): Visible[] {
  const raw = text.replace(BOM, '').replace(/\r\n?/g, '\n').split('\n');
  const out: Visible[] = [];
  let section: 'live' | 'retired' = 'live';
  visibleLines(raw).visible.forEach((visible, i) => {
    const shown = trimLineEnd(visible);
    if (shown === RETIRED_HEADING) section = 'retired';
    else if (shown.trim() !== '' && !SAMPLES.has(shown)) out.push({ line: i + 1, section, shown });
  });
  return out;
}

/** The entries of a glossary in line order, the live and the retired ones; a legacy sample line is left out and a line that is no entry is not here. */
export function glossaryEntries(text: string): GlossaryEntry[] {
  const out: GlossaryEntry[] = [];
  for (const v of visibleOf(text)) {
    const entry = parseEntry(v.shown, v.line, v.section);
    if (entry !== undefined) out.push(entry);
  }
  return out;
}

/** The lines above the Retired heading that are neither a heading, an entry nor a sample, with the text as written (trimmed), for the lint check and its base comparison. */
function nonEntries(text: string): { line: number; text: string }[] {
  return visibleOf(text)
    .filter((v) => v.section === 'live' && !HEADING.test(v.shown) && parseEntry(v.shown, v.line, v.section) === undefined)
    .map((v) => ({ line: v.line, text: v.shown.trim() }));
}

/** The 1-based line numbers of the lines above the Retired heading that are no heading, no entry and no sample, in line order: what `lint.glossary-entry` reports, without the lines themselves. */
export const glossaryNonEntryLines = (text: string): number[] => nonEntries(text).map((l) => l.line);

type Draft = Omit<Finding, 'level' | 'rule'>;

const textOf = (snapshot: RepoSnapshot): string | undefined => (Object.hasOwn(snapshot.files, GLOSSARY_FILE) ? snapshot.files[GLOSSARY_FILE] : undefined);

/**
 * The lint check of `lint.glossary-duplicate`: one draft per live entry whose term an earlier live entry already holds, compared without case and after trimming, at the later line and
 * naming the earlier one. A retired entry is history and is no duplicate of a live one. The reason never quotes the term. An absent file has none.
 */
export function glossaryDuplicate(snapshot: RepoSnapshot): Draft[] {
  const text = textOf(snapshot);
  if (text === undefined) return [];
  const first = new Map<string, number>();
  const out: Draft[] = [];
  for (const e of glossaryEntries(text)) {
    if (e.section !== 'live') continue;
    const key = e.term.toLowerCase();
    const seen = first.get(key);
    if (seen === undefined) {
      first.set(key, e.line);
      continue;
    }
    out.push({ file: GLOSSARY_FILE, line: e.line, reason: `the term is already defined on line ${seen} - fix: merge the two entries, or give this one the other word the team uses` });
  }
  return out;
}

const ENTRY_FIX = 'rewrite it as - **<term>** — <meaning>, or move it into the comment';

/**
 * The lint check of `lint.glossary-entry`: one draft per visible line above the Retired heading that is no heading, no entry and no sample, at its line number, with a reason that never
 * quotes the line. It is a warning when the same line is a non-entry line of the base glossary (every line written before the upgrade), or when the base could not be read or was not given,
 * and an error for a line the change adds. An absent file has none.
 */
export function glossaryEntry(snapshot: RepoSnapshot): CeilingDraft[] {
  const text = textOf(snapshot);
  if (text === undefined) return [];
  const base = snapshot.productBase;
  const known = base === undefined || 'error' in base ? undefined : new Set(nonEntries(base.glossary ?? '').map((l) => l.text));
  return nonEntries(text).map((l) => ({
    file: GLOSSARY_FILE,
    line: l.line,
    reason: `the line is not a glossary entry and no agent receives it - fix: ${ENTRY_FIX}`,
    ...(known === undefined || known.has(l.text) ? { ceiling: 'warning' as const } : {}),
  }));
}
