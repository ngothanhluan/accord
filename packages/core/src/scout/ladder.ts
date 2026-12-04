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

/** The owner's bound on D-07 (CONTEXT, 2026-12-04): at most this many candidate-answer dispatches go uncounted in one ladder; a later candidate-only failure is a repair. */
export const CANDIDATE_PASSES = 2;

/** What kind of attempt a reply was: the first of a ladder, a repair the previous check printed as `retry n/m`, or the answer to a candidates dispatch (D-07), which is no repair. */
export type AttemptKind = 'first' | 'repair' | 'candidates';

/** The next step a check prints: nothing on a pass, the next dispatch, or the owner's decision after the last repair failed. */
export type LadderStep =
  | { kind: 'pass' }
  | { kind: 'retry'; n: number; of: number; rung: Rung; named: boolean }
  | { kind: 'candidates'; rung: Rung; named: boolean } // D-07: answer the listed candidates; the start rung, and no repair is used
  | { kind: 'ask'; repairs: number };

/** D-02: the first rung, `models.scout` merged field by field over the default (an entry without `effort` keeps the default effort, as `agentTargets` does). */
export function scoutStart(models: AccordConfig['models']): Rung {
  return { ...AGENT_DEFAULTS.scout, ...models?.scout } as Rung;
}

// R1: models rank haiku < sonnet < opus, efforts low < medium < high < xhigh < max. A model is matched to an alias by exact equality; anything else (`inherit`, a `claude-*` id) is off the ladder, since a dispatch can name only an alias.
const MODEL_RANK: readonly string[] = ['haiku', 'sonnet', 'opus'];
const EFFORT_RANK: readonly Effort[] = ['low', 'medium', 'high', 'xhigh', 'max'];

/** True when `rung` is above `start`: its model ranks higher, or the model is the same and its effort ranks higher. */
function above(rung: Rung, start: Rung): boolean {
  const m = MODEL_RANK.indexOf(rung.model) - MODEL_RANK.indexOf(start.model);
  return m !== 0 ? m > 0 : EFFORT_RANK.indexOf(rung.effort) > EFFORT_RANK.indexOf(start.effort);
}

const repeated = (start: Rung): Rung[] => Array.from({ length: MAX_REPAIRS }, () => ({ ...start }));

/**
 * The repairs after the first reply (R1): the `SCOUT_LADDER` rungs strictly above the start, at most `MAX_REPAIRS`. With none above (a start on or above the last rung) the start repeats itself `MAX_REPAIRS` times, named;
 * a start the dispatch cannot name (off the ladder) repeats with `named` false, so its line names no model.
 */
export function repairPlan(start: Rung): { rungs: Rung[]; named: boolean } {
  if (!MODEL_RANK.includes(start.model)) return { rungs: repeated(start), named: false };
  const rungs = SCOUT_LADDER.filter((r) => above(r, start)).slice(0, MAX_REPAIRS).map((r) => ({ ...r }));
  return rungs.length > 0 ? { rungs, named: true } : { rungs: repeated(start), named: true };
}

/**
 * The step after an attempt. `history` holds the kinds of the ladder's attempts so far, the one just judged included (`['first']` after the first reply); `outcome` is whether that attempt passed the check,
 * failed it, or failed it only for unanswered wiring candidates (`candidates`, D-07). A pass closes the ladder. A candidates-only failure gets the candidates step at the start rung while fewer than `CANDIDATE_PASSES` of the
 * history's attempts were themselves answers to a candidates dispatch (each such attempt used one free dispatch), else it counts as any failure. A failure takes the next repair of the plan while one is left, else asks the owner.
 */
export function nextStep(input: { start: Rung; history: readonly AttemptKind[]; outcome: 'pass' | 'fail' | 'candidates' }): LadderStep {
  if (input.outcome === 'pass') return { kind: 'pass' };
  if (input.outcome === 'candidates' && input.history.filter((k) => k === 'candidates').length < CANDIDATE_PASSES) {
    return { kind: 'candidates', rung: { ...input.start }, named: repairPlan(input.start).named };
  }
  const repairs = input.history.filter((k) => k === 'repair').length;
  const plan = repairPlan(input.start);
  const n = repairs + 1;
  if (n > plan.rungs.length) return { kind: 'ask', repairs };
  return { kind: 'retry', n, of: plan.rungs.length, rung: plan.rungs[n - 1], named: plan.named };
}
