// Whether the next plan critique round reads the whole plan or only the change to it. `accord round <id> --plan` prints the answer and `accord record round` writes it into the round's heading, both from this one rule
// over the record, so the two never tell two kinds.
import type { RoundCycle, RoundFinding } from '../model/snapshot.js';

export type PlanKind = 'whole' | 'diff';

/** True when the finding's own line reads open: no state, `open` (which `unverified` reads as), or an answer, which closes it only when accord can confirm it (round/answers.ts and round/judge.ts). */
export const readsOpen = (f: RoundFinding): boolean =>
  f.state === undefined || f.state === 'open' || f.state === 'notHeld' || f.state === 'accepted' || f.state === 'ambiguous' || f.state === 'dropped';

/**
 * `cycle` is the last cycle of the plan record and `closed` its findings an answer closed. Whole at round 1; after a round that reported a Must, whatever became of it; and while a Must of an earlier round still
 * reads open and no answer closed it. Diff in every other case.
 */
export function planRoundKind(cycle: RoundCycle | undefined, closed: ReadonlySet<RoundFinding>): PlanKind {
  const rounds = cycle?.rounds ?? [];
  const last = rounds.at(-1);
  if (last === undefined || last.findings.some((f) => f.severity === 'Must')) return 'whole';
  return rounds.some((r) => r.findings.some((f) => f.severity === 'Must' && readsOpen(f) && !closed.has(f))) ? 'whole' : 'diff';
}
