// Phase 10 D-11, 10-ac-15: the judge before a review fix. A fresh `accord-judge` checks each NEW Must or Should of a review round before any fix executor is dispatched for it, and the session records the verdict on the finding's own line:
// ` — judge: holds`, ` — judge: unclear` (fixed as before), or the state `dropped by judge: <path>:<line> "<evidence>"` (the finding is shown false: it gets no executor and is not counted open). A finding marked `risk: data-loss` or
// `risk: security` is never dropped on the judge's verdict alone: it keeps blocking until the owner's words are on its line (` — owner: "<words>"`). ONE rule set that `accord round`, `accord brief --fix` and `accord gate done` read.
// Pure: the host supplies the place facts (`places`, as for the planner's `does not hold`), the ledger and the claim pin come with the snapshot. The switch that turns the step off is `review.judge` (D-11), read in judgeOn.
import { stageOff } from '../gate/floor.js';
import { laneTicket, workOf } from '../gate/work.js';
import type { RepoSnapshot, RoundFinding } from '../model/snapshot.js';
import { placeExists, placeKey, riskSet } from './answers.js';
import { JUDGE_FROM, claimPinBefore } from './pin.js';
import { skipped } from './scope.js';

/** One way the review record is wrong about the judge: the line it is about and what to do. */
export interface JudgeProblem {
  line: number;
  reason: string;
}

/**
 * True when the judge rule applies to the ticket: a lane M, L or P ticket (lanes S and R have no fix executor to guard) with a version 2 review record, not skipped (HEAD on the default branch, or the ticket done in the default ref's records,
 * as every review scope rule), whose review stage is on and whose claim pin is not before JUDGE_FROM. A failed claim read is not before it (claimPinBefore fails closed), so the rule applies. `review.judge: off` (D-11) turns the whole rule off for the repository;
 * absent or `on` leaves it applying. A dropped data-loss or security finding still blocks through `classify`, switch or not (T-10-53).
 */
export function judgeOn(snapshot: RepoSnapshot, id: string): boolean {
  if (snapshot.config?.review?.judge === 'off') return false;
  const lane = laneTicket(snapshot, id)?.frontmatter?.lane;
  const rec = workOf(snapshot, id)?.rounds;
  if (lane === undefined || lane === 'S' || lane === 'R' || rec === undefined || rec.version !== 2 || skipped(snapshot, id) || stageOff(snapshot, id, 'review')) return false;
  return !claimPinBefore(snapshot, id, JUDGE_FROM);
}

/** `<round>.<n>`, with ` of cycle <k>` from the second cycle on, as the finding is named in every refusal of this file. */
const nameOf = (cycle: number, p: number, f: RoundFinding): string => `${p}.${f.n ?? '?'}${cycle >= 1 ? ` of cycle ${cycle + 1}` : ''}`;

/**
 * Phase 10 D-11, 10-ac-15: the findings of one cycle (0-based) of the review record that the judge showed false and whose place exists in the working tree: they are closed, leave every count and every stop, and get no executor. A finding
 * marked data-loss or security (own or inherited) is in it only once the owner's words are on its line. Empty when the rule does not apply (judgeOn).
 */
export function judgeDropped(snapshot: RepoSnapshot, id: string, cycle: number): ReadonlySet<RoundFinding> {
  const out = new Set<RoundFinding>();
  const cyc = judgeOn(snapshot, id) ? workOf(snapshot, id)?.rounds?.cycles[cycle] : undefined;
  if (cyc === undefined) return out;
  const risk = riskSet(cyc);
  for (const r of cyc.rounds) {
    for (const f of r.findings) {
      if (f.state === 'dropped' && f.dropped !== undefined && (!risk.has(f) || f.owner !== undefined) && placeExists(snapshot, id, f.dropped.file, f.dropped.line, f.dropped.repo) === true) out.add(f);
    }
  }
  return out;
}

/** One finding that waits for the owner: the finding, its round (1-based), its `<round>.<n>` name and its cycle (0-based). */
export interface JudgeWaiting {
  f: RoundFinding;
  p: number;
  name: string;
  cycle: number;
}

/**
 * Phase 10 D-11, T-10-11: the findings of one cycle (0-based) the judge showed false that are marked `risk: data-loss` or `risk: security` (own mark or inherited, as `classify` reads it) and carry no ` — owner: "<words>"`: the judge's
 * verdict alone never drops such a finding, so it keeps blocking at the stop of `accord round` and at Done until the owner's words are on its line. Empty when the rule does not apply (judgeOn).
 */
export function judgeBlocking(snapshot: RepoSnapshot, id: string, cycle: number): JudgeWaiting[] {
  const cyc = judgeOn(snapshot, id) ? workOf(snapshot, id)?.rounds?.cycles[cycle] : undefined;
  if (cyc === undefined) return [];
  const risk = riskSet(cyc);
  return cyc.rounds.flatMap((r, i) => r.findings.filter((f) => f.state === 'dropped' && risk.has(f) && f.owner === undefined).map((f) => ({ f, p: i + 1, name: nameOf(cycle, i + 1, f), cycle })));
}

/** The sentence that says dropped risk findings wait for the owner. */
export const judgeWaitingReason = (names: readonly string[]): string => {
  const one = names.length === 1;
  return `${names.join(', ')} ${one ? 'was' : 'were'} dropped by the judge and ${one ? 'is' : 'are'} marked risk: data-loss or risk: security: a judge's verdict alone never drops such a finding, so it waits for the owner, whose owner: "<the owner's words>" on its line closes it (D-11)`;
};

/**
 * Phase 10 D-11, 10-ac-15, T-10-12: each way the review record is wrong about the judge, in line order. A new Must or Should of the last cycle with no verdict (no `judge:` mark and not the dropped state): a fresh accord-judge checks it
 * before any fix. A `carried from` finding, one that carries the re-review's `addressed:` or `not addressed:` answer, and one answered `accepted risk` or `ambiguous` are not new and need none. A dropped finding of any cycle whose place the host
 * found missing from the working tree. Empty when the rule does not apply (judgeOn); a place with no host fact is not known to be missing, so only `accord round` and `accord gate done`, which load the facts, refuse on it.
 */
export function judgeProblems(snapshot: RepoSnapshot, id: string): JudgeProblem[] {
  const rec = workOf(snapshot, id)?.rounds;
  if (rec === undefined || !judgeOn(snapshot, id)) return [];
  const out: JudgeProblem[] = [];
  rec.cycles.forEach((cycle, c) => {
    cycle.rounds.forEach((round, i) => {
      for (const f of round.findings) {
        if (f.severity === 'Nice') continue;
        const name = nameOf(c, i + 1, f);
        if (f.state === 'dropped') {
          if (f.dropped !== undefined && placeExists(snapshot, id, f.dropped.file, f.dropped.line, f.dropped.repo) === false) {
            out.push({
              line: f.line,
              reason: `${name} is dropped by judge: ${placeKey(f.dropped.file, f.dropped.line, f.dropped.repo)}, and that place does not exist in the working tree (a relative path inside it with no .., no link, a regular file with at least ${f.dropped.line} lines): a dropped finding names the place that shows it false (D-11)`,
            });
          }
          continue;
        }
        if (c !== rec.cycles.length - 1 || f.judge !== undefined) continue;
        if (f.carried !== undefined || f.addressed !== undefined || f.notAddressed !== undefined || f.state === 'accepted' || f.state === 'ambiguous') continue;
        out.push({ line: f.line, reason: `${name} needs a verdict: a fresh accord-judge checks each new Must or Should before any fix (D-11)` });
      }
    });
  });
  return out.sort((a, b) => a.line - b.line);
}
