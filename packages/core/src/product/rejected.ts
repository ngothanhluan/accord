// The refused options a team keeps in its product files: the lines that start `Rejected:` in conventions.md and in business-rules.md. Pure: the CLI reads the files and hands over text.
// Kept apart from the related-ticket text so the block assembly (assemble.ts) and the related text (tickets/related.ts) both use it without importing each other.
import { CONVENTIONS_FILE, lineProblem, notReadLine, trimLineEnd, visibleLines, withheldLine } from './lines.js';
import type { ProductRead } from './assemble.js';

/** One file's Rejected lines. A bare string is the text of conventions.md; a read names its own file (conventions.md when it names none). */
function rejectedOf(read: string | ProductRead | undefined): string[] {
  const file = typeof read === 'object' ? (read.file ?? CONVENTIONS_FILE) : CONVENTIONS_FILE;
  if (typeof read === 'object') {
    if (read.kind === 'not-regular') return [notReadLine(file)];
    if (read.kind === 'absent') return [];
  }
  const text = typeof read === 'string' ? read : (read?.text ?? '');
  const raw = text.replace(/^\u{FEFF}/u, '').split(/\r\n|\r|\n/);
  const { visible, unclosed } = visibleLines(raw);
  const found: string[] = [];
  raw.forEach((line, i) => {
    if (!/^\s*(?:[-*+]\s+)?Rejected:/.test(visible[i])) return;
    // a line with a comment on it is printed without the comment; a line with none is printed as written
    const shown = visible[i] === line ? line : trimLineEnd(visible[i]);
    found.push(unclosed.has(i) || lineProblem(trimLineEnd(shown)) !== undefined ? withheldLine(file, i + 1) : shown);
  });
  return found;
}

/**
 * Every line of the product text that records a refused option: its text, after an optional list marker, starts `Rejected:`. Lines inside HTML comments are not lines of the file's content; the ones that count
 * are printed as written, minus the line break. Every one of them passes the line check of lines.ts first, and a refused line prints `withheldLine` naming its own file and line in its place, never its text.
 * `reads` is the text, what `readProductText` read, or several reads: each file's lines are printed in the order the reads are given, so conventions.md comes before business-rules.md when the caller lists them so.
 * A `not-regular` read gives the one not-read line and an absent file gives none. An unclosed `<!--` withholds its own line and cannot hide a Rejected line after it.
 */
export function rejectedLines(reads: string | ProductRead | readonly ProductRead[] | undefined): string[] {
  if (Array.isArray(reads)) return (reads as readonly ProductRead[]).flatMap((read) => rejectedOf(read));
  return rejectedOf(reads as string | ProductRead | undefined);
}
