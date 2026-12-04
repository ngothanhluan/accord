// #466: the marked blocks `accord tests baseline --from-default-branch --yes` appends to accord/tests-baseline.txt. Pure text functions: the file's
// text arrives as an argument, so nothing here reads a file or runs git. `appendedBlocks` says whether a text is exactly an older text followed by
// marked blocks; `markedLines` and `markedIds` read the marked blocks of a text.
import { normaliseText } from '../load/frontmatter.js';

export const TESTS_BASELINE = 'accord/tests-baseline.txt';

export const baselineMarker = (sha: string): string => `# from the default branch at ${sha}: accord tests baseline --from-default-branch`;

const MARKER = /^# from the default branch at [0-9a-f]{40}(?:[0-9a-f]{24})?: accord tests baseline --from-default-branch$/;

/** Exactly the marker line, after trailing whitespace is removed: a line that quotes the words inside a sentence is a comment. */
export const isBaselineMarker = (line: string): boolean => MARKER.test(line.trimEnd());

/** An id line as parseBaseline reads it: trimmed, not empty, not `#` and not a `# ` comment. */
const isIdLine = (line: string): boolean => {
  const t = line.trim();
  return t !== '' && t !== '#' && !t.startsWith('# ');
};

/**
 * The id lines of the marked blocks that `after` adds to `before`; undefined unless `after` is exactly `before` (a missing final newline made good)
 * followed by a marker line and then only marker lines and id lines. Undefined too when `before` is undefined (the file was absent).
 */
export function appendedBlocks(before: string | undefined, after: string): string[] | undefined {
  if (before === undefined) return undefined;
  const b = normaliseText(before);
  const prefix = b === '' || b.endsWith('\n') ? b : b + '\n';
  const a = normaliseText(after);
  if (!a.startsWith(prefix)) return undefined;
  const rest = a.slice(prefix.length);
  if (rest === '') return undefined;
  const lines = rest.split('\n');
  if (lines[lines.length - 1] === '') lines.pop();
  if (lines.length === 0 || !isBaselineMarker(lines[0])) return undefined;
  const ids: string[] = [];
  for (const line of lines) {
    if (isBaselineMarker(line)) continue;
    if (!isIdLine(line)) return undefined;
    ids.push(line.trim());
  }
  return ids;
}

/** The 1-based numbers of every marker line and of the id lines after it, up to the first blank line or comment that is no marker. */
export function markedLines(text: string | null | undefined): number[] {
  if (text === null || text === undefined) return [];
  const out: number[] = [];
  let inBlock = false;
  normaliseText(text)
    .split('\n')
    .forEach((line, i) => {
      if (isBaselineMarker(line)) {
        out.push(i + 1);
        inBlock = true;
      } else if (inBlock && isIdLine(line)) out.push(i + 1);
      else inBlock = false;
    });
  return out;
}

/** The trimmed ids on the id lines of the marked blocks, in file order. */
export function markedIds(text: string | null | undefined): string[] {
  if (text === null || text === undefined) return [];
  const lines = normaliseText(text).split('\n');
  return markedLines(text)
    .map((n) => lines[n - 1])
    .filter((l) => !isBaselineMarker(l))
    .map((l) => l.trim());
}
