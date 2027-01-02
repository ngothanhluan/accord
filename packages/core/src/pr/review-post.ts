// Which findings a review body names, and what the judges answered about each. A finding stands under its own heading, `### Finding <n>`, and a judge's reply names it by the same number. Whatever cannot be read gives
// no verdict, which the rule of levels.ts never takes for a confirmation. A line outside every finding was given to no judge, and is named so that the rule can hold it. Pure: no Node built-in module.
import { parseMarker } from '../review/marker.js';
import type { ReviewFinding } from './levels.js';
import { REPLY_MAX } from './work.js';

/** What the judges' replies say of one finding. */
export type FindingVerdicts = Pick<ReviewFinding, 'verdict' | 'dup'>;

/** One block's first line, `item <n>: <kind> — <rest>`, read with a bullet, backticks or bold before it, as judges write them. */
const ITEM = /^\s*(?:[-*]\s+)?[`*_]*item\s+([0-9]{1,4})\s*:\s*([A-Za-z]+)\s*[—–-]+\s*(.*)$/i;
const KINDS = new Set(['bug', 'code', 'style', 'scope']);
const VERDICT = /^(holds|does not hold|unclear)\b/i;
const DUP = /^(new|extends|resolved|deferred|answered|already raised)\b/i;
/** From the least to the most doubtful. */
const DOUBT = ['holds', 'unclear', 'does not hold'];

const normal = (text: string): string[] => text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split('\n');

/** The verdicts by finding number. Where a number has two replies the more doubtful counts: any `does not hold` over `unclear` over `holds`, and any repeat over `new`. */
export function verdictsOf(text: string): Map<number, FindingVerdicts> {
  const found = new Map<number, FindingVerdicts>();
  for (const line of normal(text)) {
    const m = ITEM.exec(line);
    if (m === null) continue;
    const kind = m[2].toLowerCase();
    const word = (kind === 'dup' ? DUP : KINDS.has(kind) ? VERDICT : undefined)?.exec(m[3])?.[1].toLowerCase();
    if (word === undefined) continue;
    const had = found.get(Number(m[1])) ?? {};
    if (kind !== 'dup') {
      if (had.verdict === undefined || DOUBT.indexOf(word) > DOUBT.indexOf(had.verdict)) found.set(Number(m[1]), { ...had, verdict: word });
    } else if (had.dup === undefined || had.dup === 'new') found.set(Number(m[1]), { ...had, dup: word });
  }
  return found;
}

const HEADING = /^###[ \t]+Finding[ \t]+([1-9][0-9]{0,3})[ \t]*$/;
/** A heading that speaks of a finding in another form: what stands under it would be posted without a verdict. */
const NEAR_HEADING = /^[ \t]{0,3}#{1,6}[ \t]*finding\b/i;
const NEXT_SECTION = /^ {0,3}#{1,3}(?:[ \t]|$)/;
/** Under a line of text this makes that line a heading. */
const UNDERLINE = /^ {0,3}(?:=+|-+)[ \t]*$/;
/** The line that opens a code block: three or more backticks with no further one on the line, which would make it a code span, or three or more tildes. */
const FENCE_OPEN = /^ {0,3}(?:(`{3,})[^`]*|(~{3,}).*)$/;
const FENCE_CLOSE = /^ {0,3}(`{3,}|~{3,})[ \t]*$/;
/** A line of a closing round's list, in the two forms the threads reviewer answers in. */
const CLOSING = /^(?:[-*][ \t]+)?(?:ADDRESSED[ \t]+`?[^\s`]+:[0-9]+`?|NOT ADDRESSED[ \t]+`?[^\s`]+:[0-9]+`?[ \t]+—[ \t]+\S.*?)[ \t]*$/;
const MANUAL = /needs (?:a )?manual check/i;
const LABEL = /^[ \t]*(?:[-*][ \t]+)?[`*_]*reviewed at[ \t]+[`*_]*([0-9a-f]{7,64})[`*_.]*[ \t]*$/i;

/**
 * The lines under each finding heading, up to the next heading of its level or above outside a code block, and the numbers of the lines that stand under none; `problem` when a finding heading cannot be read or a number
 * stands twice. Where a line could be read either way it ends the section, since what is outside one is held.
 */
function blocksOf(lines: readonly string[]): { blocks: Map<number, string[]>; outside: number[] } | { problem: string } {
  const blocks = new Map<number, string[]>();
  const outside: number[] = [];
  let open: string[] | undefined;
  let fence: string | undefined;
  for (const [at, line] of lines.entries()) {
    const heading = HEADING.exec(line);
    if (heading !== null) {
      const number = Number(heading[1]);
      if (blocks.has(number)) return { problem: `finding ${number} stands twice in the body` };
      open = [];
      blocks.set(number, open);
      fence = undefined;
      continue;
    }
    if (NEAR_HEADING.test(line)) return { problem: 'a finding is headed ### Finding <n> alone, on a line of its own' };
    if (fence !== undefined) {
      if (FENCE_CLOSE.exec(line)?.[1].startsWith(fence) === true) fence = undefined;
    } else {
      const opened = FENCE_OPEN.exec(line);
      if (opened !== null) fence = opened[1] ?? opened[2];
      else if (NEXT_SECTION.test(line)) open = undefined;
      else if (open !== undefined && UNDERLINE.test(line) && (lines[at - 1] ?? '').trim() !== '') {
        open = undefined;
        outside.push(at - 1);
      }
    }
    if (open === undefined) outside.push(at);
    else open.push(line);
  }
  return { blocks, outside };
}

/**
 * The findings of a review body that was written for the head `judgedHead`, each with its verdicts and with what its block says: that it needs a manual check, and that it is labelled `reviewed at` that commit on a line
 * of its own. `round` is the marker's. `stray` is the number of the first line after the marker that stands outside every finding and is not blank, 0 when there is none; from the second round on the lines of the
 * closing round's list are not counted. `problem` says why the body has not the form a review is posted in.
 */
export function postable(body: string, verdicts: string, judgedHead: string): { round: number; findings: ReviewFinding[]; stray: number } | { problem: string } {
  const lines = normal(body);
  const marker = parseMarker(lines[0]);
  if (marker?.head === undefined) return { problem: 'the body does not start with the marker: line that accord review-rounds printed' };
  if (marker.head !== judgedHead) return { problem: `the marker line names ${marker.head}, and the judged head is ${judgedHead}` };
  if (body.length > REPLY_MAX) return { problem: `the body holds more than ${REPLY_MAX} characters` };
  const read = blocksOf(lines);
  if ('problem' in read) return read;
  const judged = verdictsOf(verdicts);
  const findings = [...read.blocks].map(([number, block]): ReviewFinding => ({
    number,
    ...judged.get(number),
    manual: block.some((line) => MANUAL.test(line)),
    labelled: block.some((line) => {
      const at = LABEL.exec(line)?.[1].toLowerCase();
      return at !== undefined && judgedHead.startsWith(at);
    }),
  }));
  // the marker itself is the first line
  const stray = read.outside.find((at) => at > 0 && lines[at].trim() !== '' && !(marker.round >= 2 && CLOSING.test(lines[at])));
  return { round: marker.round, findings, stray: stray === undefined ? 0 : stray + 1 };
}
