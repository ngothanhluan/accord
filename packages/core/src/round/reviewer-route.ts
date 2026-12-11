// which model and effort a reviewer dispatch gets. One pure function, read by the printed dispatch lines,
// `accord config explain` and the hook guard (checkReviewerDispatch), so no caller adds lens, lane or trigger fields beside the route lookup.
import { matches } from '../gate/scope.js';
import { configLists } from '../load/config.js';
import { laneTicket } from '../gate/work.js';
import { AGENT_DEFAULTS, REVIEWER_AGENTS, UI_REVIEWER } from '../skills/agents.js';
import { progressOf } from '../status/stage.js';
import { modelFamily } from './next.js';
import { claimPinBefore, REVIEWER_ROUTE_FROM } from './pin.js';
import type { AccordConfig, Effort, RepoSnapshot, ReviewerLeaf, ReviewerRouteConfig, RouteKey } from '../model/snapshot.js';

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
  /** Per field, whether a trigger, lens or lane level decided it. The agent file is rendered from the route's own model and effort, so only these two levels need the dispatch to carry the value. */
  nested: { model: boolean; effort: boolean };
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
 * a lens takes its team key before the built-in default. A trigger, lens or lane key whose model is `inherit` takes the model of the route (`models.<route>.model`, else the default), skipping the
 * built-in lens default as well, and keeps its own effort. `why` names, per field, the level and the key path that decided it.
 */
export function reviewerRoute(config: Pick<AccordConfig, 'models'> | undefined, at: ReviewerAt): ReviewerPick {
  const levels = levelsOf(config, at);
  const pick = <F extends Field>(field: F): { value: NonNullable<PartialLeaf[F]>; why: string; skipped: string[]; nested: boolean } => {
    const skipped: string[] = [];
    let toRoute = false; // a nested `inherit` was met: only the route and the default are left to decide the model
    for (const l of levels) {
      const nestedLevel = !['route', 'default'].includes(l.name);
      if (toRoute && nestedLevel) continue;
      const value = l.leaf?.[field];
      const at2 = l.whole === true ? l.path : `${l.path}.${field}`;
      if (field === 'model' && value === 'inherit' && nestedLevel) {
        skipped.push(`${l.name} ${at2} = inherit: the route decides`);
        toRoute = true;
        continue;
      }
      if (value !== undefined) return { value: value as NonNullable<PartialLeaf[F]>, why: `${field}: ${l.name} ${at2} = ${value}`, skipped, nested: !['route', 'default'].includes(l.name) };
      skipped.push(`${l.name} ${at2}: not set`);
    }
    // unreachable: the last level is AGENT_DEFAULTS, which holds both fields for every route
    throw new Error(`no ${field} for route ${at.route}`);
  };
  const model = pick('model');
  const effort = pick('effort');
  return { model: model.value, effort: effort.value, why: [model.why, effort.why], nested: { model: model.nested, effort: effort.nested }, skipped: { model: model.skipped, effort: effort.skipped } };
}

const NAMEABLE = ['haiku', 'sonnet', 'opus'];

/**
 * the dispatch line printed for a reviewer agent. A dispatch takes an alias only (`haiku`, `sonnet`, `opus`). A model that is not an alias but is decided by a trigger, lens or lane level is dispatched by its family,
 * since the agent file holds the route's model only; one decided by the route itself (`inherit`, a `claude-*` id) is not printed, the agent file's own model holds, as in the scout ladder. An effort decided
 * by a trigger, lens or lane level is printed in either case, for the same reason. `pick.nested` comes from `reviewerRoute`; a pick without it is read as decided by the route.
 */
export function reviewerDispatchLine(agent: string, pick: { model: string; effort: Effort; nested?: { model: boolean; effort: boolean } }): string {
  if (NAMEABLE.includes(pick.model)) return `dispatch ${agent} model=${pick.model} effort=${pick.effort}`;
  const family = pick.nested?.model === true ? modelFamily(pick.model) : undefined;
  if (family !== undefined) return `dispatch ${agent} model=${family} effort=${pick.effort}`;
  return `dispatch ${agent}${pick.nested?.effort === true ? ` effort=${pick.effort}` : ''} as configured, since its model cannot be named in a dispatch`;
}

/**
 * the triggers one reviewer package carries: `security` as the caller read it (the package's `## Security triggers` names a trigger), and `sensitive` when a changed path of the package matches an entry of
 * `sensitive:` in accord/config.yml, by the matcher gate.sensitive-touched uses. `baseConfig` is the text of accord/config.yml where the branch left the default branch: its entries count with the
 * checked-out ones, as they do for that gate, so a branch cannot lift the trigger from its own diff by deleting an entry. Pure, so the printed package line, the lens fact and the refusals of
 * `accord round` and `accord gate done` all read one answer.
 */
export function packageTriggers(config: Pick<AccordConfig, 'sensitive'> | undefined, changed: readonly string[], security: boolean, baseConfig?: string): { security: boolean; sensitive: boolean } {
  const entries = [...Object.values(config?.sensitive ?? {}).flat(), ...configLists(baseConfig).sensitive.map((e) => e.path)];
  return { security, sensitive: entries.length > 0 && changed.some((p) => entries.some((e) => matches(e, p))) };
}

/** The `ReviewerAt.triggers` list of a package's triggers, `security` first as the resolver consults it. */
export const triggerKeys = (t: { security: boolean; sensitive: boolean }): ReviewerTrigger[] => [...(t.security ? (['security'] as const) : []), ...(t.sensitive ? (['sensitive'] as const) : [])];

const EFFORTS: readonly string[] = ['low', 'medium', 'high', 'xhigh', 'max'];
const TRIGGER_STATES: readonly (readonly ReviewerTrigger[])[] = [[], ['security'], ['sensitive'], ['security', 'sensitive']];

/** One pair a reviewer dispatch may carry, and the first lens and trigger combination that gives it. */
interface Allowed {
  family: string;
  effort: Effort;
  label: string;
}

/** The lens names whose own entry can change a pair: the built-in defaults and every `models.reviewer.lens` key. Every other lens resolves as no lens does. */
const lensNames = (config: Pick<AccordConfig, 'models'> | undefined): string[] => [...new Set([...Object.keys(LENS_DEFAULTS), ...Object.keys(config?.models?.reviewer?.lens ?? {})])];

/**
 * Every pair `accord review-package` can print for a dispatch of `agent` on a ticket of lane `lane`, each listed once with the first lens and trigger combination that gives it. The hook sees neither the lens nor the
 * package's triggers (it reads no git and no prompt), so it allows the whole set: lens none and each lens that has an entry, over the four trigger states. A pair whose model names no family is left out.
 */
function allowedPairs(config: Pick<AccordConfig, 'models'> | undefined, agent: string, lane: string): Allowed[] {
  const final = agent === 'accord-final-reviewer';
  // a pick whose model a trigger, lens or lane key decided and no dispatch can name is printed without a model, so it is dispatched as the agent file's own model: that family
  const file = config?.models?.[final ? 'reviewer.final' : 'reviewer'] as { model?: string } | undefined;
  const fileFamily = modelFamily(file?.model ?? AGENT_DEFAULTS[final ? 'reviewer.final' : 'reviewer'].model);
  const lenses: (string | undefined)[] = final ? [undefined] : agent === UI_REVIEWER ? [undefined, 'ui'] : [undefined, ...lensNames(config)];
  const out: Allowed[] = [];
  for (const lens of lenses) {
    for (const triggers of TRIGGER_STATES) {
      const pick = reviewerRoute(config, { route: final ? 'reviewer.final' : 'reviewer', ...(lens === undefined ? {} : { lens }), lane, triggers });
      const family = modelFamily(pick.model) ?? (pick.nested.model ? fileFamily : undefined);
      if (family === undefined || out.some((a) => a.family === family && a.effort === pick.effort)) continue;
      const parts = [lens === undefined ? 'no lens' : `lens ${lens}`, triggers.length === 0 ? 'no trigger' : `trigger ${triggers.join(' and ')}`];
      out.push({ family, effort: pick.effort, label: parts.join(', ') });
    }
  }
  return out;
}

/**
 * the reason to refuse a reviewer dispatched with `model` and `effort` (undefined when none is given) while `id` is at review; undefined to allow. Only a lane M, L or P ticket claimed at or after REVIEWER_ROUTE_FROM
 * is judged, and only the agents of REVIEWER_AGENTS. A dispatch is allowed when its model family (and, when `checkEffort` is set, its effort) is one of the pairs `allowedPairs` lists; the model or effort of the agent file stands
 * in for one not given. A dispatch whose model names no family, or a ticket with no pair that names one, is allowed: there is nothing to compare. `snapshot` carries the claim pins (withClaimPins).
 */
export function checkReviewerDispatch(snapshot: RepoSnapshot, id: string, agent: string, model?: string, effort?: string, checkEffort = false): string | undefined {
  if (!REVIEWER_AGENTS.includes(agent)) return undefined;
  const ticket = laneTicket(snapshot, id);
  const lane = ticket?.frontmatter?.lane;
  if (ticket === undefined || (lane !== 'M' && lane !== 'L' && lane !== 'P')) return undefined;
  if (progressOf(snapshot, ticket)?.stage !== 'review') return undefined;
  if (claimPinBefore(snapshot, id, REVIEWER_ROUTE_FROM)) return undefined;
  const route: RouteKey = agent === 'accord-final-reviewer' ? 'reviewer.final' : 'reviewer';
  const entry = snapshot.config?.models?.[route] as { model?: string; effort?: Effort } | undefined;
  const fileModel = entry?.model ?? AGENT_DEFAULTS[route].model;
  const fileEffort = entry?.effort ?? AGENT_DEFAULTS[route].effort;
  const dispatchedModel = model === undefined || model === '' ? fileModel : model;
  const family = modelFamily(dispatchedModel);
  if (family === undefined) return undefined;
  const allowed = allowedPairs(snapshot.config, agent, lane);
  if (allowed.length === 0) return undefined;
  const given = effort !== undefined && EFFORTS.includes(effort) ? (effort as Effort) : undefined;
  const dispatchedEffort = checkEffort ? (given ?? (effort === undefined || effort === '' ? fileEffort : undefined)) : undefined;
  // an effort that names no level cannot be compared, as a model that names no family cannot
  if (checkEffort && dispatchedEffort === undefined) return undefined;
  if (allowed.some((a) => a.family === family && (!checkEffort || a.effort === dispatchedEffort))) return undefined;
  const pairs = allowed.map((a) => `model=${a.family} effort=${a.effort} (${a.label})`).join(', ');
  return (
    `accord: ${agent} for ${id} was dispatched with model=${dispatchedModel}${checkEffort ? ` effort=${dispatchedEffort}` : ''}, a pair accord prints for no reviewer of this ticket; ` +
    `dispatch it again with one of: ${pairs}; the reviewer: line of accord review-package names the one for this review`
  );
}
