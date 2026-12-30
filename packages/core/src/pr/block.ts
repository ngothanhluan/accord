// GitHub #523: accord's part of a pull request body is one marked block, so a later run can replace it without touching what a person wrote around it. The block carries the head it was made from;
// `accord pr` writes it, and the commands that keep it current read the head back and replace only the span between the markers. Pure: no file, no git.
import { workOf } from '../gate/work.js';
import { FULL_SHA } from '../model/sha.js';
import type { RepoSnapshot, RoundFinding } from '../model/snapshot.js';
import { plain, quoteMentions, quoteReferences } from './template.js';

/** The first line of the block. The sha after `head=` is the commit the block was made from. These two lines are written into every pull request body accord opens, so they never change. */
export const ACCORD_BEGIN = '<!-- accord:begin head=';
/** The line that closes the block. */
export const ACCORD_END = '<!-- accord:end -->';

const BEGIN_LINE = /^<!-- accord:begin head=([^\s>]*) -->$/;

/** The text of a body line without its line end (a `\r` before the `\n` belongs to the end, not to the text). */
const bare = (line: string): string => (line.endsWith('\r') ? line.slice(0, -1) : line);

/**
 * The block: the begin line with the head, the parts in order separated by one blank line (an empty part is left out), the end line. No trailing line break. The head must be 40 to 64 lower-case hex
 * characters, else this throws: a block that names no usable head could never be regenerated.
 */
export function renderBlock(head: string, parts: readonly string[]): string {
  if (!FULL_SHA.test(head)) throw new Error('the head of the block is not a commit sha: ' + head.slice(0, 80));
  // a part is text from the branch: a line of it that reads as a marker is escaped, so it can neither close the block early nor start a second one
  const body = parts.map((p) => p.replace(/\s+$/, '').replace(/^<!-- accord:/gm, '\\<!-- accord:')).filter((p) => p !== '');
  return [`${ACCORD_BEGIN}${head} -->`, ...(body.length === 0 ? [] : [body.join('\n\n')]), ACCORD_END].join('\n');
}

/** The lines of `body` that are marker lines, as `{ at, kind, head? }`, in order. A marker counts only as a whole line (a `\r` before the line end allowed); the same text inside a sentence is prose. */
function markers(lines: readonly string[]): { at: number; kind: 'begin' | 'end'; head?: string }[] {
  const out: { at: number; kind: 'begin' | 'end'; head?: string }[] = [];
  lines.forEach((line, at) => {
    const text = bare(line);
    if (text === ACCORD_END) out.push({ at, kind: 'end' });
    else if (text.startsWith(ACCORD_BEGIN)) out.push({ at, kind: 'begin', head: BEGIN_LINE.exec(text)?.[1] });
  });
  return out;
}

/** The one well-formed pair of `body`, or the reason there is none. */
function pairOf(lines: readonly string[]): { begin: number; end: number; head: string } | { refused: string } {
  const found = markers(lines);
  const begins = found.filter((m) => m.kind === 'begin');
  const ends = found.filter((m) => m.kind === 'end');
  if (begins.length === 0 && ends.length === 0) return { refused: 'the body holds no accord block' };
  if (begins.length > 1) return { refused: 'the body holds more than one accord begin line' };
  if (ends.length > 1) return { refused: 'the body holds more than one accord end line' };
  if (begins.length === 0) return { refused: 'the body holds an accord end line and no begin line' };
  if (ends.length === 0) return { refused: 'the body holds an accord begin line and no end line' };
  if (ends[0].at < begins[0].at) return { refused: 'the accord end line comes before the begin line' };
  const head = begins[0].head;
  if (head === undefined || !FULL_SHA.test(head)) return { refused: 'the accord begin line names no head of 40 to 64 lower-case hex characters' };
  return { begin: begins[0].at, end: ends[0].at, head };
}

/**
 * The body with the span from its begin line to its end line (both included) replaced by `block` (a `renderBlock` result), every other byte kept. Refused, with the body untouched, unless the body holds exactly one
 * begin line, one end line after it and a head of 40 to 64 lower-case hex on the begin line: a missing, doubled, reversed or nested marker is something a person did, and guessing which span is accord's would overwrite
 * their text. When the begin line ended in a carriage return the new block takes the same line ends.
 */
export function replaceBlock(body: string, block: string): { body: string } | { refused: string } {
  const lines = body.split('\n');
  const pair = pairOf(lines);
  if ('refused' in pair) return pair;
  const crlf = lines[pair.begin].endsWith('\r');
  const fresh = block.split('\n');
  const last = fresh.length - 1;
  const text = fresh.map((l, i) => (crlf && i < last ? l + '\r' : l));
  // the end line keeps its own line end: when the span's last line carried a `\r`, so does the new last line
  if (lines[pair.end].endsWith('\r')) text[last] += '\r';
  return { body: [...lines.slice(0, pair.begin), ...text, ...lines.slice(pair.end + 1)].join('\n') };
}

/**
 * Why the accord block of `body` is not the block of `generated` (the body accord wrote earlier), or undefined when the two spans, begin line to end line, are the same text. A body whose markers are missing, doubled or
 * reversed, a marker moved so that text a person wrote sits inside the span, and an edited line of the block all give a reason: none of that text was written by accord, and the span is read as accord's own.
 */
export function blockChange(body: string, generated: string): string | undefined {
  const spanOf = (text: string): { span: string } | { refused: string } => {
    const lines = text.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').split('\n');
    const pair = pairOf(lines);
    return 'refused' in pair ? pair : { span: lines.slice(pair.begin, pair.end + 1).join('\n') };
  };
  const now = spanOf(body);
  if ('refused' in now) return now.refused;
  const was = spanOf(generated);
  if ('refused' in was) return 'the body accord wrote holds no accord block';
  return now.span === was.span ? undefined : 'the accord block of the body is not the one accord wrote (a marker moved, or a line of the block was edited)';
}

/** The head the block was made from, read only from a well-formed pair; undefined for a body with none (a forged `head=` in prose is no marker line). */
export function blockHead(body: string): string | undefined {
  const pair = pairOf(body.split('\n'));
  return 'head' in pair ? pair.head : undefined;
}

/** The tokens of a Ruling that can name a file: each backticked span whole, then each bare word; trailing punctuation, a `:<line>` (or `:<line>-<line>`) suffix and a leading `./` dropped. */
export function rulingTokens(text: string): string[] {
  const words = [...[...text.matchAll(/`([^`]+)`/g)].map((m) => m[1]), ...text.replace(/`[^`]*`/g, ' ').split(/\s+/)];
  return words.map((w) => withoutTrailingMarks(w.trim().replace(/^[("'<[]+/, '')).replace(/:\d+(?:-\d+)?$/, '').replace(/^\.\//, '')).filter((w) => w !== '');
}

/** `w` without the punctuation that ends a word in a sentence. A scan from the end: the pattern `[...]+$` tries every start in a long run of marks and is quadratic on a Ruling line a branch can make as long as it likes. */
function withoutTrailingMarks(w: string): string {
  let end = w.length;
  while (end > 0 && ')"\'>],.;:'.includes(w[end - 1])) end -= 1;
  return w.slice(0, end);
}

/** The first of `rulings` (the ledger's `Ruling:` lines) that holds a token equal to `path`, or undefined. */
export const rulingFor = (rulings: readonly string[], path: string): string | undefined => rulings.find((r) => rulingTokens(r).includes(path));

/** `rulingFor` for many paths: each Ruling is read into its tokens once, not once per path. */
function rulingFinder(rulings: readonly string[]): (path: string) => string | undefined {
  const read = rulings.map((r) => ({ r, tokens: new Set(rulingTokens(r)) }));
  return (path) => read.find((x) => x.tokens.has(path))?.r;
}

/** True for a changed path that is CI configuration: under `.github/workflows/`, or equal to or (for an entry ending in `/`) under an entry of `extra` (the `pr.ci_paths` of the team). */
export const isCiFile = (path: string, extra: readonly string[] = []): boolean =>
  path.startsWith('.github/workflows/') || extra.some((e) => (e.endsWith('/') ? path.startsWith(e) : path === e));

/** Text from a branch as one line of the body: control, invisible and line-separator characters turned into a space, a `<` escaped so no HTML comment or tag opens, then the mention and heading escapes of the template, and every issue reference and link bracket made inert (`quoteReferences`) so a closing keyword in a finding or the owner's words closes nothing. */
const lineOf = (text: string): string => plain(quoteReferences(quoteMentions(text.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ').replace(/</g, '\\<'))));

/** A path as a code span, with a fence longer than any backtick run in it so no name closes the span early. */
function span(path: string): string {
  const clean = path.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ');
  const longest = Math.max(0, ...[...clean.matchAll(/`+/g)].map((m) => m[0].length));
  const fence = '`'.repeat(longest + 1);
  return `${fence}${clean.startsWith('`') || clean.endsWith('`') ? ` ${clean} ` : clean}${fence}`;
}

/**
 * GitHub #523 (item 3): the `Outside the criteria` section of the body and the files that have no Ruling. Every path of `undeclared` (changed, named by no task) and of `ci` (changed CI configuration, declared or not) is
 * one line, `- <path in a code span> — Ruling: <the ledger's Ruling that names it>`, with ` (CI)` after the path for a CI file; a file with no Ruling is listed in `missing` and its line says so. `lines` is empty when
 * there is no file at all, so a pull request with none gets no section. Every printed text passes `lineOf`.
 */
export function outsideCriteria(input: { undeclared: readonly string[]; ci: readonly string[]; rulings: readonly string[] }): { lines: string[]; missing: { path: string; ci: boolean }[] } {
  const ci = new Set(input.ci);
  const paths = [...new Set([...input.undeclared, ...input.ci])].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  if (paths.length === 0) return { lines: [], missing: [] };
  const missing: { path: string; ci: boolean }[] = [];
  const rulingOf = rulingFinder(input.rulings);
  const madeLine = new Map<string, string>();
  const lines = paths.map((p) => {
    const ruling = rulingOf(p);
    if (ruling === undefined) missing.push({ path: p, ci: ci.has(p) });
    // one Ruling can name many files: its line is made once, not once per file
    let shown = ruling === undefined ? undefined : madeLine.get(ruling);
    if (ruling !== undefined && shown === undefined) madeLine.set(ruling, (shown = lineOf(ruling)));
    return `- ${span(p)}${ci.has(p) ? ' (CI)' : ''} — ${ruling === undefined ? 'no Ruling' : shown}`;
  });
  return { lines: ['Outside the criteria', '', ...lines], missing };
}

/** The words of a ledger `accepts review` decision as the body prints them, one line: the owner's words, quoted, through `lineOf`. */
type Accept = { kind: 'review' | 'approach'; round: number; n: number; cycle: number; words: string; open?: string };

/**
 * GitHub #520: the `Accepted by the owner` section of the body. One line per review-kind decision of the ledger's `## Owner decisions` (an approach accept is not printed), in ledger order:
 * `- review <r>.<n>[ cycle <k>] (adversarial): <the finding's text> — "<the owner's words>"[ — still open: <what stays open>]`, the cycle only from cycle 2. `findingText(round, n, cycle)` gives the finding's text from review.md;
 * `(finding not found in review.md)` stands when it gives none. Every printed text passes `lineOf`, so the owner's words and the finding text notify nobody and open nothing. Empty (no section) when there is no such decision.
 */
export function ownerAcceptsSection(decisions: readonly Accept[], findingText: (round: number, n: number, cycle: number) => string | undefined): string[] {
  const lines = decisions
    .filter((d) => d.kind === 'review')
    .map((d) => {
      const text = findingText(d.round, d.n, d.cycle);
      return `- review ${d.round}.${d.n}${d.cycle >= 2 ? ` cycle ${d.cycle}` : ''} (adversarial): ${text === undefined ? '(finding not found in review.md)' : lineOf(text)} — "${lineOf(d.words)}"${d.open === undefined ? '' : ` — still open: ${lineOf(d.open)}`}`;
    });
  return lines.length === 0 ? [] : ['Accepted by the owner', '', ...lines];
}

// A version 2 finding line: `<Severity> <n>[ [class]]: <text> — <location> — <state>[ — <mark>]…`; the text is what stands before the location segment.
const FINDING_LINE = /^(?:Must|Should|Nice) [1-9][0-9]*(?: \[[a-z-]+\])?: (\S.*)$/i;
const withoutDeepLink = (place: string): string => place.replace(/^`([^`]+)`$/, '$1').replace(/:[1-9][0-9]*(?:-[1-9][0-9]*)?$/, '');

/** The text of a recorded review finding: what its line says before the place (`file` as the record read it, or none). The whole line after the severity when no segment reads as the place. */
function claimOf(f: RoundFinding): string {
  const rest = FINDING_LINE.exec(f.text)?.[1] ?? f.text;
  const segs = rest.split(' — ');
  const where = f.file ?? 'none';
  for (let i = segs.length - 1; i >= 1; i--) {
    if (withoutDeepLink(segs[i].trim()) === where) return segs.slice(0, i).join(' — ').trim();
  }
  return rest.trim();
}

/** Round `round` (1-based, in its cycle), finding `n` of cycle `cycle` (1-based) of the ticket's review record: its text and lens mark, or undefined when the record holds none. */
export function reviewFinding(snapshot: RepoSnapshot, id: string, at: { round: number; n: number; cycle: number }): { text: string; lens?: string } | undefined {
  const rec = workOf(snapshot, id)?.rounds;
  if (rec === undefined || rec.kind !== 'review') return undefined;
  const f = rec.cycles[at.cycle - 1]?.rounds[at.round - 1]?.findings.find((x) => x.n === at.n);
  return f === undefined ? undefined : { text: claimOf(f), ...(f.lens === undefined ? {} : { lens: f.lens }) };
}

/**
 * The sentence after the list of `Earlier slices touched`, the one definition of it for the pull request body and the review package. `open` holds, lowest first, the earlier slices whose tip accord does not see on the default
 * branch: each is either still in an open pull request or was merged by a squash or a rebase, which leaves its tip off that branch, so the sentence says where the change belongs in both cases. With none, the first sentence alone.
 */
export function earlierSlicesWarning(open: readonly number[]): string {
  const first = 'A change to a file an earlier slice delivered is a warning only.';
  if (open.length === 0) return first;
  if (open.length === 1) return `${first} While slice ${open[0]}'s pull request is open, the change belongs on that slice's branch, merged forward; once it was merged by a squash or a rebase, the change belongs here.`;
  const named = `${open.slice(0, -1).join(', ')} and ${open[open.length - 1]}`;
  return `${first} While the pull requests of slices ${named} are open, the change belongs on those slices' branches, merged forward; for a slice that was merged by a squash or a rebase, the change belongs here.`;
}

/** The earlier slices a later slice changes the files of, as the host read them: one entry per earlier slice with the files, and whether its branch is already on the default branch; or `{ error }` when git could not say. */
export type TouchedSlices = { error: string } | readonly { slice: number; files: readonly string[]; merged: boolean }[];

/**
 * GitHub #523 (item 3): the `Earlier slices touched` section of a slice's pull request body. One line per earlier slice, `slice <k> (not seen on the default branch|merged): <files in code spans>`; when an earlier slice is not
 * seen there, the sentence of `earlierSlicesWarning`: the change is a warning only, and where it belongs. A fact that is an error is `(cannot tell: <why>)` and refuses nothing. Empty (no section) when no file is touched.
 * Every printed text passes `lineOf` or `span`.
 */
export function earlierSlicesSection(touched: TouchedSlices): string[] {
  const heading = ['Earlier slices touched', ''];
  if (!Array.isArray(touched)) return [...heading, `(cannot tell: ${lineOf((touched as { error: string }).error)})`];
  const rows = touched as readonly { slice: number; files: readonly string[]; merged: boolean }[];
  if (rows.length === 0) return [];
  const open = rows.filter((t) => !t.merged).map((t) => t.slice);
  const warning = open.length === 0 ? [] : ['', earlierSlicesWarning(open)];
  return [...heading, ...rows.map((t) => `slice ${t.slice} (${t.merged ? 'merged' : 'not seen on the default branch'}): ${t.files.map(span).join(', ')}`), ...warning];
}
