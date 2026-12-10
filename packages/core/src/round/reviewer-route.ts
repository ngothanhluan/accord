// which model and effort a reviewer dispatch gets. One pure function, read by the printed dispatch lines,
// `accord config explain` and (17-07) the hook guard, so no caller adds lens, lane or trigger fields beside the route lookup.
import { matches } from '../gate/scope.js';
import { AGENT_DEFAULTS } from '../skills/agents.js';
import type { AccordConfig, Effort, ReviewerLeaf, ReviewerRouteConfig, RouteKey } from '../model/snapshot.js';

export type { ReviewerRouteKey } from '../model/snapshot.js';

/**
 * the model and effort a built-in lens is dispatched with, at the lens level of the precedence: above the lane keys, `models.reviewer` and the
 * reviewer default, below a team's own `models.reviewer.lens.<name>` field. The adversarial lens is the critic's stance applied to a diff, so it starts at the
 * critic's own route (opus, high); lowered only after a benchmark shows a lower arm holds quality.
 */
export const LENS_DEFAULTS: Readonly<Record<string, { model: string; effort: Effort }>> = { adversarial: { model: 'opus', effort: 'high' } };

export type ReviewerTrigger = 'security' | 'sensitive';

export interface ReviewerAt {
  route: RouteKey;
  /** A lens name; counts for the `reviewer` route only. */
  lens?: string;
  /** M, L or P; counts for the two reviewer routes only. */
  lane?: string;
  /** The triggers the dispatch carries; `security` is consulted before `sensitive`. Counts for the two reviewer routes only. */
  triggers?: readonly ReviewerTrigger[];
}

type Field = 'model' | 'effort';
type PartialLeaf = { model?: string; effort?: Effort };
interface Level {
  name: string; // what the explain line calls the level
  path: string; // the key path (or the default table) it reads
  whole?: boolean; // path is complete, no `.model` / `.effort` is appended
  leaf: PartialLeaf | undefined;
}

export interface ReviewerPick {
  model: string;
  effort: Effort;
  /** One line per field: `<field>: <level> <key path> = <value>`. */
  why: string[];
  /** Per field, the higher levels consulted first and found unset: `<level> <key path>: not set`. */
  skipped: { model: string[]; effort: string[] };
}

const own = <T>(obj: Record<string, T> | undefined, key: string | undefined): T | undefined =>
  obj !== undefined && key !== undefined && Object.hasOwn(obj, key) ? obj[key] : undefined;

function levelsOf(config: Pick<AccordConfig, 'models'> | undefined, at: ReviewerAt): Level[] {
  const reviewer = at.route === 'reviewer' || at.route === 'reviewer.final';
  const cfg = config?.models?.[at.route] as ReviewerRouteConfig | PartialLeaf | undefined;
  const nested = reviewer ? (cfg as ReviewerRouteConfig | undefined) : undefined;
  const out: Level[] = [];
  if (reviewer) {
    for (const t of ['security', 'sensitive'] as const) {
      if (at.triggers?.includes(t) === true) out.push({ name: 'trigger', path: `models.${at.route}.trigger.${t}`, leaf: own<ReviewerLeaf>(nested?.trigger, t) });
    }
    if (at.lens !== undefined && at.route === 'reviewer') {
      out.push({ name: 'lens', path: `models.reviewer.lens.${at.lens}`, leaf: own<ReviewerLeaf>(nested?.lens, at.lens) });
      out.push({ name: 'built-in lens default', path: `LENS_DEFAULTS.${at.lens}`, leaf: own(LENS_DEFAULTS, at.lens) });
    }
    if (at.lane !== undefined) out.push({ name: 'lane', path: `models.${at.route}.lane.${at.lane}`, leaf: own<ReviewerLeaf>(nested?.lane, at.lane) });
  }
  out.push({ name: 'route', path: `models.${at.route}`, leaf: cfg });
  out.push({ name: 'default', path: `AGENT_DEFAULTS.${at.route}`, whole: true, leaf: AGENT_DEFAULTS[at.route] });
  return out;
}

/**
 * the model and the effort of one dispatch, each resolved separately by the fixed precedence trigger > lens > lane > `models.<route>` > the default,
 * a level that leaves a field unset falling through to the next. With both triggers set `trigger.security` is consulted before `trigger.sensitive`;
 * a lens takes its team key before the built-in default. `why` names, per field, the level and the key path that decided it.
 */
export function reviewerRoute(config: Pick<AccordConfig, 'models'> | undefined, at: ReviewerAt): ReviewerPick {
  const levels = levelsOf(config, at);
  const pick = <F extends Field>(field: F): { value: NonNullable<PartialLeaf[F]>; why: string; skipped: string[] } => {
    const skipped: string[] = [];
    for (const l of levels) {
      const value = l.leaf?.[field];
      const at2 = l.whole === true ? l.path : `${l.path}.${field}`;
      if (value !== undefined) return { value: value as NonNullable<PartialLeaf[F]>, why: `${field}: ${l.name} ${at2} = ${value}`, skipped };
      skipped.push(`${l.name} ${at2}: not set`);
    }
    // unreachable: the last level is AGENT_DEFAULTS, which holds both fields for every route
    throw new Error(`no ${field} for route ${at.route}`);
  };
  const model = pick('model');
  const effort = pick('effort');
  return { model: model.value, effort: effort.value, why: [model.why, effort.why], skipped: { model: model.skipped, effort: effort.skipped } };
}

const NAMEABLE = ['haiku', 'sonnet', 'opus'];

/**
 * the dispatch line printed for a reviewer agent. A model the dispatch cannot name (`inherit`, a `claude-*` id) is not printed: the agent file's own
 * model holds, as in the scout ladder.
 */
export function reviewerDispatchLine(agent: string, pick: { model: string; effort: Effort }): string {
  return NAMEABLE.includes(pick.model) ? `dispatch ${agent} model=${pick.model} effort=${pick.effort}` : `dispatch ${agent} as configured, since its model cannot be named in a dispatch`;
}

/**
 * the triggers one reviewer package carries: `security` as the caller read it (the package's `## Security triggers` names a trigger), and `sensitive` when a changed path of the package matches an entry of
 * `sensitive:` in accord/config.yml, by the matcher gate.sensitive-touched uses. Pure, so the printed package line, the lens fact and the refusals of `accord round` and `accord gate done` all read one answer.
 */
export function packageTriggers(config: Pick<AccordConfig, 'sensitive'> | undefined, changed: readonly string[], security: boolean): { security: boolean; sensitive: boolean } {
  const entries = Object.values(config?.sensitive ?? {}).flat();
  return { security, sensitive: entries.length > 0 && changed.some((p) => entries.some((e) => matches(e, p))) };
}

/** The `ReviewerAt.triggers` list of a package's triggers, `security` first as the resolver consults it. */
export const triggerKeys = (t: { security: boolean; sensitive: boolean }): ReviewerTrigger[] => [...(t.security ? (['security'] as const) : []), ...(t.sensitive ? (['sensitive'] as const) : [])];
