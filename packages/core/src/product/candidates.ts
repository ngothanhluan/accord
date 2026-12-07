// The one definition of a line of accord/product/candidates.md: behaviour the code shows today, which may be a bug and which no person has decided. A line reads
// `- <observed behaviour> — evidence: <path>[#<symbol>] — seen: <YYYY-MM-DD>[ — test: <test file path>][ — source: <ticket id> <D-nn>]`. It carries no id and is never a rule line:
// it is promoted into business-rules.md by a person, which gives it one. No delivery channel reads this file. Pure: no I/O and no `node:` import.
import { trimLineEnd, visibleLines } from './lines.js';

export const CANDIDATES_FILE = 'accord/product/candidates.md';

/** The shape of a candidate line. Groups: the behaviour, the path, the symbol, the seen date as written, the test path, the source ticket and its decision. */
export const CANDIDATE_LINE = /^- (\S.*?) — evidence: ([^\s#]+)(?:#(\S+))? — seen: (\S+)(?: — test: (\S+))?(?: — source: (\S+) (D-[0-9]+))?$/u;

export interface CandidateLine {
  line: number;
  text: string;
  path: string;
  symbol?: string;
  seen: string;
  test?: string;
  source?: { ticket: string; decision: string };
}

export interface CandidateProblem {
  line: number;
  reason: string;
}

const BOM = new RegExp('^' + String.fromCharCode(0xfeff));
const LIST_LINE = /^[-*+] /;
const DATE = /^([0-9]{4})-([0-9]{2})-([0-9]{2})$/;

/** Whether `seen` is a real calendar day written as YYYY-MM-DD. */
function isDay(seen: string): boolean {
  const m = DATE.exec(seen);
  if (m === null) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const day = new Date(Date.UTC(y, mo - 1, d));
  return day.getUTCFullYear() === y && day.getUTCMonth() === mo - 1 && day.getUTCDate() === d;
}

/**
 * The candidate lines of a file in line order, and the list lines that do not read as one (a line that fits no part of the grammar, or whose seen date is not a day of the
 * calendar) at their line numbers. A BOM and CRLF are read away and a closed HTML comment hides what it covers; a heading and prose are neither.
 */
export function candidateLines(text: string): { lines: CandidateLine[]; problems: CandidateProblem[] } {
  const raw = text.replace(BOM, '').replace(/\r\n?/g, '\n').split('\n');
  const lines: CandidateLine[] = [];
  const problems: CandidateProblem[] = [];
  visibleLines(raw).visible.forEach((visible, i) => {
    const shown = trimLineEnd(visible);
    if (!LIST_LINE.test(shown)) return;
    const line = i + 1;
    const m = CANDIDATE_LINE.exec(shown);
    if (m === null) {
      problems.push({ line, reason: 'the line is not a candidate - fix: write it as - <behaviour> — evidence: <path>[#<symbol>] — seen: <YYYY-MM-DD>' });
      return;
    }
    if (!isDay(m[4])) {
      problems.push({ line, reason: 'the seen date is not a day written as YYYY-MM-DD - fix: write the date the code was read, for example 2026-12-01' });
      return;
    }
    lines.push({
      line,
      text: m[1],
      path: m[2],
      ...(m[3] === undefined ? {} : { symbol: m[3] }),
      seen: m[4],
      ...(m[5] === undefined ? {} : { test: m[5] }),
      ...(m[6] === undefined ? {} : { source: { ticket: m[6], decision: m[7] } }),
    });
  });
  return { lines, problems };
}
