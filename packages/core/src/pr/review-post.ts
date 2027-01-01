// Which findings a review body names, and what the judges answered about each. A finding stands under its own heading, `### Finding <n>`, and a judge's reply names it by the same number. Whatever cannot be read gives
// no verdict, which the rule of levels.ts never takes for a confirmation. The text outside the findings is not read. Pure: no Node built-in module.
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
const NEXT_SECTION = /^#{1,3}[ \t]/;
const FENCE = /^[ \t]*(?:```|~~~)/;
const MANUAL = /needs (?:a )?manual check/i;
const LABEL = /^[ \t]*(?:[-*][ \t]+)?[`*_]*reviewed at[ \t]+[`*_]*([0-9a-f]{7,64})[`*_.]*[ \t]*$/i;

/** The lines under each finding heading, up to the next heading of its level or above outside a code fence; `problem` when a heading cannot be read or a number stands twice. */
function blocksOf(lines: readonly string[]): { blocks: Map<number, string[]> } | { problem: string } {
  const blocks = new Map<number, string[]>();
  let open: string[] | undefined;
  let fenced = false;
  for (const line of lines) {
    const heading = HEADING.exec(line);
    if (heading !== null) {
      const number = Number(heading[1]);
      if (blocks.has(number)) return { problem: `finding ${number} stands twice in the body` };
      open = [];
      blocks.set(number, open);
      fenced = false;
      continue;
    }
    if (NEAR_HEADING.test(line)) return { problem: 'a finding is headed ### Finding <n> alone, on a line of its own' };
    if (FENCE.test(line)) fenced = !fenced;
    else if (!fenced && NEXT_SECTION.test(line)) open = undefined;
    open?.push(line);
  }
  return { blocks };
}

/**
 * The findings of a review body that was written for the head `judgedHead`, each with its verdicts and with what its block says: that it needs a manual check, and that it is labelled `reviewed at` that commit on a line
 * of its own. `round` is the marker's. `problem` says why the body has not the form a review is posted in.
 */
export function postable(body: string, verdicts: string, judgedHead: string): { round: number; findings: ReviewFinding[] } | { problem: string } {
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
  return { round: marker.round, findings };
}
