// Phase 08.7 D-04: one ticket's review rounds counted for the flightdeck pane, so the pane counts nothing. The count is per round and per severity, and, from Phase 10 (999.60, plan 10-09's lens mark), per lens as well:
// a finding with no lens mark counts under `(none)`, and a finding the judge dropped counts as `dropped`, except one marked data-loss or security that has no owner words on its line: the judge's verdict alone never closes it,
// so it counts open until the owner answers, as `accord round` and Done read it. Only names of lenses (the lens name rule: lower case letters, digits and hyphens),
// numbers and closed values leave this file: no finding text reaches the JSON (T-08.7-23, T-10-27).
// A finding that an answer closes (answersClosed: an accepted risk with its Ruling, an ambiguous criterion) is not open. It counts as `deferred`, not `dropped`: an accepted risk is true, while `dropped` says the judge found the claim false.
import { VERDICTS, workOf } from '../gate/work.js';
import type { RepoSnapshot, Severity } from '../model/snapshot.js';
import { answersClosed } from '../round/answers.js';
import { judgeBlocking } from '../round/judge.js';
import { capRulesOf } from '../round/next.js';

export interface FindingTally { open: number; fixed: number; deferred: number; dropped: number }
export interface ReviewRoundSummary {
  n: number; // the round's 1-based place in its cycle
  findings: Record<Severity, FindingTally>;
  final?: true;
  added?: true;
  security?: 'ran' | 'none';
  lenses: Record<string, FindingTally>; // by lens name, names in code point order and `(none)` last; empty for a round with no finding
}
export interface ReviewSummary {
  cycle: number; // the number of cycles; a return from verify opens the next one
  round: number; // the rounds the last cycle holds (0 right after a return from verify)
  cap: number; // capRulesOf(snapshot, id, 'review').cap, the one seam the cap is read through
  verdict?: string; // the last cycle's verdict when it follows the last round and Done accepts it
  rounds: ReviewRoundSummary[]; // the last cycle's rounds
}

const SEVERITIES: readonly Severity[] = ['Must', 'Should', 'Nice'];
/** The key of the findings that carry no lens mark. */
const NO_LENS = '(none)';
const tally = (): FindingTally => ({ open: 0, fixed: 0, deferred: 0, dropped: 0 });

/** undefined unless the ticket has a review record holding at least one round. Optional keys are omitted, never undefined. */
export function reviewSummary(snapshot: RepoSnapshot, id: string): ReviewSummary | undefined {
  const record = workOf(snapshot, id)?.rounds;
  if (record === undefined || !record.cycles.some((c) => c.rounds.length > 0)) return undefined;
  const last = record.cycles[record.cycles.length - 1];
  // judgeBlocking returns nothing when the judge rule does not apply to the ticket
  const waiting = new Set(judgeBlocking(snapshot, id, record.cycles.length - 1).map((w) => w.f));
  const closed = answersClosed(snapshot, id, 'review', record.cycles.length - 1);
  const rounds = last.rounds.map((r, i): ReviewRoundSummary => {
    const findings = Object.fromEntries(SEVERITIES.map((s) => [s, tally()])) as Record<Severity, FindingTally>;
    // a Map, so a lens named like an inherited property (`constructor`) is a key of its own
    const byLens = new Map<string, FindingTally>();
    for (const f of r.findings) {
      // a version 1 record writes no state, and an unknown state counts open; a finding the judge dropped is counted dropped (10-ac-15)
      const state = waiting.has(f) ? 'open' : closed.has(f) ? 'deferred' : f.state === 'fixed' || f.state === 'deferred' || f.state === 'dropped' ? f.state : 'open';
      findings[f.severity][state]++;
      const lens = f.lens ?? NO_LENS;
      const own = byLens.get(lens) ?? tally();
      own[state]++;
      byLens.set(lens, own);
    }
    const names = [...byLens.keys()].filter((k) => k !== NO_LENS).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    const lenses = Object.fromEntries([...names, ...(byLens.has(NO_LENS) ? [NO_LENS] : [])].map((k) => [k, byLens.get(k) as FindingTally]));
    return { n: i + 1, findings, lenses, ...(r.final === true ? { final: true as const } : {}), ...(r.added === true ? { added: true as const } : {}), ...(r.security === undefined ? {} : { security: r.security }) };
  });
  const lastRound = last.rounds[last.rounds.length - 1];
  const verdict = last.verdicts[last.verdicts.length - 1];
  const shown = lastRound !== undefined && verdict !== undefined && verdict.line > lastRound.line && VERDICTS.includes(verdict.value) ? verdict.value : undefined;
  return {
    cycle: record.cycles.length,
    round: rounds.length,
    cap: capRulesOf(snapshot, id, 'review').cap,
    ...(shown === undefined ? {} : { verdict: shown }),
    rounds,
  };
}
