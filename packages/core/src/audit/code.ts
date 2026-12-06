// The code-quality group of `accord audit`: what the tracked tree already holds. The host reads the files and hands this the counts; it ranks the worst files and words the facts and gaps. Pure:
// no node import, no filesystem, no git.
import { cmp } from '../slop/match.js';
import type { AuditFact, AuditGap } from './conventions.js';

/** How many files each check lists: the rest are counted in the fact, so the report stays short on a large tree. */
export const CODE_LISTED = 5;

/** The `limit` entries with the largest `n`, most first, ties in code-point order of the path. The input is not reordered. */
export function worstFiles<T extends { path: string; n: number }>(entries: readonly T[], limit: number): T[] {
  return [...entries].sort((a, b) => b.n - a.n || cmp(a.path, b.path)).slice(0, limit);
}

export interface CodeInput {
  /** `slop.max_file_lines` in force. */
  bound: number;
  /** Every file read that is over the bound, with its line count. */
  long: readonly { path: string; n: number }[];
  /** Every file read with at least one slop pattern hit: its hit count and the ids of the patterns that hit (an unscanned mark is not one of them). */
  hot: readonly { path: string; n: number; kinds: readonly string[] }[];
  /** Files read. */
  scanned: number;
  /** Files left unread: links, binary files, files over the size cap, files gone from the working tree. */
  skipped: number;
  /** Lines too long to scan whole, over every file read. */
  unscanned: number;
  /** Set when the time box stopped the scan: how many files had been read. */
  cutAt?: number;
}

const FIX = (what: string): string => `queue a draft ticket with /accord queue <idea> to ${what}; the audit never changes code or configuration`;

/** The `<k> longest are listed below, <r> more not listed` clause: empty when nothing is listed. */
const listed = (shown: number, total: number, what: string): string => {
  if (shown === 0) return '';
  const rest = total - shown;
  return `; the ${shown} ${what} are listed below${rest > 0 ? `, ${rest} more not listed` : ''}`;
};

/**
 * The facts and gaps of group 4: `long-files` and `slop-hot-spots` always, `slop-scan` only when the time box cut the scan, a `file-too-long` gap per listed long file and a `slop-hot-spot` gap per
 * listed hot file. After a cut both facts say they cover only the files read, so a short list is never read as a clean tree.
 */
export function codeGaps(input: CodeInput): { facts: AuditFact[]; gaps: AuditGap[] } {
  const { bound, scanned } = input;
  const cut = input.cutAt !== undefined ? '; covers only the files read before the cut' : '';
  const long = worstFiles(input.long, CODE_LISTED);
  const hot = worstFiles(input.hot, CODE_LISTED);
  const hits = input.hot.reduce((sum, h) => sum + h.n, 0);
  const facts: AuditFact[] = [
    {
      name: 'long-files',
      value: (input.long.length === 0 ? `none of ${scanned} files read is over ${bound} lines` : `${input.long.length} of ${scanned} files read are over ${bound} lines${listed(long.length, input.long.length, 'longest')}`) + cut,
    },
    {
      name: 'slop-hot-spots',
      value:
        `${hits} slop pattern hits in ${input.hot.length} of ${scanned} files read${listed(hot.length, input.hot.length, 'with the most')}` +
        (input.unscanned > 0 ? `; ${input.unscanned} lines too long to scan whole` : '') +
        (input.skipped > 0 ? `; ${input.skipped} files skipped: links, binary, over 1 MiB or missing` : '') +
        cut,
    },
  ];
  if (input.cutAt !== undefined) facts.push({ name: 'slop-scan', value: `slop scan cut at ${input.cutAt} files` });
  const gaps: AuditGap[] = [
    ...long.map((f) => ({ id: 'file-too-long', text: `${f.path} has ${f.n} lines, over slop.max_file_lines (${bound})`, fix: FIX(`split ${f.path}`) })),
    ...hot.map((f) => ({ id: 'slop-hot-spot', text: `${f.path} has ${f.n} slop pattern hits (${[...f.kinds].sort(cmp).join(', ')})`, fix: FIX(`remove the slop hits of ${f.path}`) })),
  ];
  return { facts, gaps };
}
