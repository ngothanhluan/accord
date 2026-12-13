// What `accord find` prints: the hits of one text search, ordered, capped and made safe to print to a person and to an agent. A hit comes from a file any teammate wrote, so each line is checked as a
// ticket line is (length, hidden and bidi characters, a key shape) and withheld when it fails. Pure: the host searches and reads the files, this decides the text.
import { loadFrontmatter } from '../load/frontmatter.js';
import { lineProblem, printable, TICKET_MAX_LINE, withheldTicketLine } from '../product/lines.js';
import { secretProblem } from '../product/secret.js';

/** At most this many hit lines are printed; the rest are counted. */
export const FIND_CAP = 20;

/** Where a hit was found, in the order the hits are printed. */
export type FindSource = 'ticket' | 'archive' | 'cycle' | 'product' | 'research';

const SOURCE_ORDER: readonly FindSource[] = ['ticket', 'archive', 'cycle', 'product', 'research'];

export interface FindHit {
  source: FindSource;
  /** The repo-relative posix path of the file. */
  path: string;
  /** The 1-based line of the file. */
  line: number;
  /** The line as the file holds it. */
  text: string;
  /** The id of the ticket the file belongs to, for a hit under a ticket's file or folder. */
  id?: string;
}

/** What a ticket hit shows of its ticket: read from that ticket's own frontmatter. */
export interface FindFacts {
  status: string;
  title: string;
  /** The parent epic named in the frontmatter. */
  parent?: string;
}

/** What stands in the place of a title that may not be printed. */
const TITLE_WITHHELD = '(title withheld)';

/**
 * The status, title and parent of the ticket whose file is `text`, or undefined when its frontmatter does not read. Only that file is read; a ticket with a file that does not validate is printed
 * as a plain hit.
 */
export function findFacts(path: string, text: string): FindFacts | undefined {
  const loaded = loadFrontmatter<{ status: string; title: string; parent?: string }>(path, text, 'ticket');
  const v = loaded.value;
  return v === undefined ? undefined : { status: v.status, title: v.title, ...(v.parent === undefined ? {} : { parent: v.parent }) };
}

/** A path as it is printed: control and format characters become spaces and a backslash a question mark, so no printed path holds one (a posix file name may). */
export const safePath = (path: string): string => printable(path).replace(/\\/g, '?');

/** The line of a hit, or the fixed withheld sentence for that path and line when the line is too long, holds a hidden character, a reserved start or a secret; it never quotes the line. */
export function safeLine(path: string, n: number, text: string): string {
  return lineProblem(text, TICKET_MAX_LINE) !== undefined || secretProblem(text) !== undefined ? withheldTicketLine(path, n) : printable(text);
}

/** A value from a ticket's frontmatter on one line: control and format characters become spaces; a value that holds a secret or is over the line cap is left out. */
const shownValue = (value: string): string => {
  const one = printable(value);
  return lineProblem(one, TICKET_MAX_LINE) !== undefined || secretProblem(one) !== undefined ? TITLE_WITHHELD : one;
};

/**
 * The printed line of one hit: `<id> [<status>] goal <goal|-> "<title>" <path>:<n>: <line>` when `facts` are given, else `<path>:<n>: <line>`. `goal` is the parent epic when a cycle lists it
 * (the caller decides and passes it), else `-`.
 */
export function hitLine(hit: FindHit, facts?: FindFacts & { goal?: string }): string {
  const where = safePath(hit.path);
  const plain = `${where}:${hit.line}: ${safeLine(where, hit.line, hit.text)}`;
  if (facts === undefined || hit.id === undefined) return plain;
  return `${hit.id} [${printable(facts.status)}] goal ${facts.goal === undefined ? '-' : printable(facts.goal)} "${shownValue(facts.title)}" ${plain}`;
}

const byCodePoint = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** The hits ordered live tickets, archive, cycles, product, research, then by path (code point order) and line. */
export function orderHits(hits: readonly FindHit[]): FindHit[] {
  return [...hits].sort((a, b) => SOURCE_ORDER.indexOf(a.source) - SOURCE_ORDER.indexOf(b.source) || byCodePoint(a.path, b.path) || a.line - b.line);
}

/** The first `cap` lines, then `... and <n> more not shown` when there are more. */
export function capHits(lines: readonly string[], cap: number = FIND_CAP): string[] {
  return lines.length <= cap ? [...lines] : [...lines.slice(0, cap), `... and ${lines.length - cap} more not shown`];
}
