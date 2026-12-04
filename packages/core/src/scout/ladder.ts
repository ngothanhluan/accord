// Phase 9 D-01, D-02, D-03: the scout's retry ladder as pure data and a pure next step. The CLI keeps the history of a report file and asks `nextStep`; core never reads a file, a clock or a hash.
// D-01: haiku low, haiku high, sonnet medium, opus medium. D-02: the first rung is `models.scout` merged field by field over AGENT_DEFAULTS.scout. D-03: the step is what `accord scout check` prints next.
import { AGENT_DEFAULTS } from '../skills/agents.js';
import type { AccordConfig, Effort } from '../model/snapshot.js';

/** One dispatch of `accord-scout`: the model (an alias on the ladder, or whatever the config names) and the effort. */
export interface Rung {
  model: string;
  effort: Effort;
}

/** D-01: the rungs a failing check climbs, cheapest first. */
export const SCOUT_LADDER: readonly Rung[] = [
  { model: 'haiku', effort: 'low' },
  { model: 'haiku', effort: 'high' },
  { model: 'sonnet', effort: 'medium' },
  { model: 'opus', effort: 'medium' },
];

/** The most repairs a ladder takes after the first reply (D-01). */
export const MAX_REPAIRS = 3;

/** What kind of attempt a reply was: the first of a ladder, or a repair the previous check printed as `retry n/m`. */
export type AttemptKind = 'first' | 'repair';

/** The next step a check prints: nothing on a pass, the next dispatch, or the owner's decision after the last repair failed. */
export type LadderStep =
  | { kind: 'pass' }
  | { kind: 'retry'; n: number; of: number; rung: Rung; named: boolean }
  | { kind: 'ask'; repairs: number };

/** D-02: the first rung, `models.scout` merged field by field over the default (an entry without `effort` keeps the default effort, as `agentTargets` does). */
export function scoutStart(models: AccordConfig['models']): Rung {
  return { ...AGENT_DEFAULTS.scout, ...models?.scout } as Rung;
}

const same = (a: Rung, b: Rung): boolean => a.model === b.model && a.effort === b.effort;

/**
 * The repairs after the first reply: the ladder rungs after the start, at most `MAX_REPAIRS`. A start on the last rung, or off the ladder, repeats itself (`named` says whether a dispatch can name it).
 */
export function repairPlan(start: Rung): { rungs: Rung[]; named: boolean } {
  const at = SCOUT_LADDER.findIndex((r) => same(r, start));
  if (at >= 0) {
    const above = SCOUT_LADDER.slice(at + 1, at + 1 + MAX_REPAIRS);
    if (above.length > 0) return { rungs: [...above], named: true };
    return { rungs: Array.from({ length: MAX_REPAIRS }, () => ({ ...start })), named: true };
  }
  return { rungs: Array.from({ length: MAX_REPAIRS }, () => ({ ...start })), named: false };
}

/**
 * The step after an attempt. `history` holds the kinds of the ladder's attempts so far, the one just judged included (`['first']` after the first reply); `outcome` is whether that attempt passed the check.
 * A pass closes the ladder. A failure takes the next repair of the plan while one is left, else asks the owner.
 */
export function nextStep(input: { start: Rung; history: readonly AttemptKind[]; outcome: 'pass' | 'fail' }): LadderStep {
  if (input.outcome === 'pass') return { kind: 'pass' };
  const repairs = input.history.filter((k) => k === 'repair').length;
  const plan = repairPlan(input.start);
  const n = repairs + 1;
  if (n > plan.rungs.length) return { kind: 'ask', repairs };
  return { kind: 'retry', n, of: plan.rungs.length, rung: plan.rungs[n - 1], named: plan.named };
}
