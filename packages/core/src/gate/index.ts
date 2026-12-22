// GATE-01/GATE-06 Ready, spec §7 Plan, and GATE-02/GATE-03/GATE-11 Done (D-87, D-89): the ticket-scoped lint findings
// plus the gate table for the gate being run, merged into one sorted list. The verdict is read off that
// list and from nothing else. A team's config may lower an OVERRIDABLE rule (`strictness.levels`, stamped in `run` below), never a LOCKED one: the floor of intent and
// acceptance criteria before code, independent verification before done, and the security and data-loss rules is named in floor.ts, so no config key can produce a
// `pass` while a floor rule has an error finding.
import type { Finding } from '../model/finding.js';
import type { RepoSnapshot } from '../model/snapshot.js';
import { lintSnapshot } from '../lint/index.js';
import { resolveStrictness } from '../config/strictness.js';
import { effectiveLevel, STAGE_OF, stageOff } from './floor.js';
import { doneAtBase, testsNotChecked } from './done.js';
import type { NotChecked } from './done.js';
import { readyHash } from './hash.js';
import { sliceScope } from './slice.js';
import { downgradeMaintain, DONE_R_RULES, DONE_RULES, DONE_S_RULES, PLAN_R_RULES, PLAN_RULES, READY_PROMOTE, READY_RULES } from './rules.js';
import type { GateRule, RunOnce } from './rules.js';
import { laneTicket, workOf } from './work.js';

export interface GateResult {
  gate: 'ready' | 'plan' | 'done';
  ticket: string;
  verdict: 'pass' | 'fail';
  findings: Finding[]; // sorted by file, then line (line-less first), then rule, reason, pointer
  planHash?: string; // gate plan only: the plan's bodyHash, when the ticket has a plan
  acHash?: string; // a lane S ticket: the hash of Understood and Done when. Absent only when the ticket is unknown or carries no `@ac-n` scenario (D-86)
}

// Code-point order, never a locale-aware compare, so the goldens are identical on every host.
const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

export function byFileLineRule(a: Finding, b: Finding): number {
  return (
    cmp(a.file, b.file) ||
    (a.line ?? 0) - (b.line ?? 0) ||
    cmp(a.rule, b.rule) ||
    cmp(a.reason, b.reason) ||
    cmp(a.pointer ?? '', b.pointer ?? '')
  );
}

/**
 * D-89 ticket scope: the ticket file, its folder, and its assets folder. String comparison only — an id
 * may contain `.`, `-`, and `_`, so a regular expression built from it would widen the scope and pull a
 * neighbouring ticket's findings into this result (T-04-01).
 */
export function scoped(findings: Finding[], id: string): Finding[] {
  const file = 'accord/tickets/' + id + '.md';
  const folder = 'accord/tickets/' + id + '/';
  const assets = 'accord/assets/' + id + '/';
  return findings.filter((f) => f.file === file || f.file.startsWith(folder) || f.file.startsWith(assets));
}

/**
 * The shared gate body. One function, so `downgradeMaintain` keeps exactly one call site and every gate
 * inherits the GATE-07 matrix: a second copy is how one gate silently falls out of that matrix the
 * moment GATE-12 flips a level (D-88). `promote` is the D-89 hygiene promotion, which is Ready's alone.
 * Pure: reads the snapshot only, never mutates it, and returns the same result on every call.
 */
function run(
  gate: GateResult['gate'],
  rules: readonly GateRule[],
  promote: readonly string[],
  snapshot: RepoSnapshot,
  id: string,
): GateResult {
  const profile = snapshot.config?.profile ?? 'build';
  const strictness = resolveStrictness(snapshot.config);
  // The one place a gate rule's level is set: the table's, or the team's for an OVERRIDABLE rule; off drops the rule's findings (floor.ts). No check reads the config for its own level.
  // D-08: a rule of a stage the gated ticket's lane turned off is dropped before it runs (stageOff is false for the floor stages, lanes S and R, and an unknown id); the lint findings
  // below arrive from lintSnapshot, which drops the same stages' rules by the ticket their file belongs to.
  // One answer per key for this run only: rows that share a computation read it once, and nothing outlives the run.
  const memo = new Map<string, unknown>();
  const once: RunOnce = <T>(key: string, compute: () => T): T => {
    if (!memo.has(key)) memo.set(key, compute());
    return memo.get(key) as T;
  };
  const gated = rules
    .filter((r) => r.profiles.includes(profile))
    .filter((r) => !Object.hasOwn(STAGE_OF, r.id) || !stageOff(snapshot, id, STAGE_OF[r.id]))
    .flatMap((r) => {
      const level = effectiveLevel(r.id, r.level, strictness);
      return level === 'off' ? [] : r.check(snapshot, id, once).map((d) => ({ ...d, rule: r.id, level }));
    });
  // An unknown id short-circuits: gate.ticket-unknown is already in `gated` on every table, every
  // other check is silent without a ticket, and there is no scenario to hash. A table missing that row
  // would read its verdict off an empty list and pass a ticket that does not exist.
  const known = Object.hasOwn(snapshot.tickets, id);
  // The profile preset and the team's key are one resolved level (strictness.levels), read by downgradeMaintain; READY_PROMOTE comes after it and is Ready's alone, so a team
  // level never takes a promoted hygiene rule past Ready. The two lists are disjoint, so the order of the two passes cannot matter for any other rule.
  const lint = known
    ? downgradeMaintain(scoped(lintSnapshot(snapshot).findings, id), profile, strictness.levels).map((f) =>
        promote.includes(f.rule) ? { ...f, level: 'error' as const } : f,
      )
    : [];
  const findings = [...lint, ...gated].sort(byFileLineRule);
  const hash = known ? readyHash(snapshot.tickets[id]) : undefined;
  return {
    gate,
    ticket: id,
    verdict: findings.some((f) => f.level === 'error') ? 'fail' : 'pass',
    findings,
    ...(hash === undefined ? {} : { acHash: hash }),
  };
}

/** GATE-01: the Ready table plus the three LINT-06 hygiene rules promoted to blocking (D-89). */
export function gateReady(snapshot: RepoSnapshot, id: string): GateResult {
  return run('ready', READY_RULES, READY_PROMOTE, snapshot, id);
}

/** Spec §7: the plan gate plus the ticket-scoped lint findings, which include load findings on plan.md. Lane R runs PLAN_R_RULES. */
export function gatePlan(snapshot: RepoSnapshot, id: string): GateResult {
  // ST-LN-94 D-10: lane R has no plan; its own table refuses it, and it gets no planHash whatever plan.md it holds.
  const lane = Object.hasOwn(snapshot.tickets, id) ? snapshot.tickets[id].frontmatter?.lane : undefined;
  if (lane === 'R') return run('plan', PLAN_R_RULES, [], snapshot, id);
  const result = run('plan', PLAN_RULES, [], snapshot, id);
  const planHash = laneTicket(snapshot, id) === undefined ? undefined : workOf(snapshot, id)?.plan?.bodyHash;
  return planHash === undefined ? result : { ...result, planHash };
}

/** The snapshot a Done run judges: for a slice run, the criteria and tasks of slices 1..n and the slice's number (see slice.ts); the whole ticket otherwise. */
function doneJudged(snapshot: RepoSnapshot, id: string, options: { slice?: number }): RepoSnapshot {
  const scope = options.slice === undefined ? undefined : sliceScope(snapshot, id, options.slice);
  if (scope === undefined || scope.tags === undefined || scope.tags.length === 0 || scope.tasks === undefined) return snapshot;
  return {
    ...snapshot,
    // GitHub #523 (item 3): the criteria of the earlier slices this slice's diff changes the files of are judged again with the slice's own
    doneSlice: { ...snapshot.doneSlice, [id]: [...scope.tags, ...(scope.earlier ?? [])] },
    doneSliceTasks: { ...snapshot.doneSliceTasks, [id]: scope.tasks },
    // Phase 08.9.3 D-13: the slice a run is for, so the record rules ask each repository's group for what its deploy order has merged by then
    doneSliceN: { ...snapshot.doneSliceN, [id]: scope.n },
  };
}

/**
 * GATE-02/GATE-03/GATE-11: the Done table plus every ticket-scoped lint finding at the level lint
 * stamped. No hygiene promotion and no design rule — Done does not re-run Ready (D-89 applied to Done).
 * Phase 15 D-31: with `options.slice` below the plan's last slice, every rule that reads scenarios, evidence blocks or ticks reads only that slice's `covers:` criteria and the ledger rule asks only for the tasks
 * of slices 1..n (see slice.ts and done.ts `inSlice`); every other rule runs whole. The last slice, a number the plan has no slice for, and a ticket with no slices judge the full set: the CLI refuses the last two
 * before it calls (exit 2), so a caller that skipped that check fails closed.
 */
export function gateDone(snapshot: RepoSnapshot, id: string, options: { slice?: number } = {}): GateResult {
  const lane = Object.hasOwn(snapshot.tickets, id) ? snapshot.tickets[id].frontmatter?.lane : undefined;
  // Phase 15 D-23, D-24, D-25: a ticket done at the merge base with the default branch runs the one row that says a done ticket is not edited, and no other: its evidence is history,
  // so no rule resolves a file or a test at HEAD for it. A host that supplied no base fact leaves doneAtBase false and today's tables run.
  if (doneAtBase(snapshot, id)) return run('done', DONE_RULES.filter((r) => r.id === 'gate.done-ticket-edited'), [], snapshot, id);
  const judged = doneJudged(snapshot, id, options);
  // ST-LN-94 D-10: lane R runs its own Done table, so no lane M Done rule reads an R ticket's records.
  return run('done', lane === 'S' ? DONE_S_RULES : lane === 'R' ? DONE_R_RULES : DONE_RULES, [], judged, id);
}

/**
 * The test ids of other repositories that `gateDone` for the same arguments could not look up in any report, by repository: the ones of a repository with no `repos.<name>.report`, in the criteria that run judges.
 * Empty for a lane S or R ticket (their Done tables read no `@test:<name>:<id>`) and for a ticket done at the merge base. A note for the host to print: it is no finding and moves no verdict.
 */
export function doneNotChecked(snapshot: RepoSnapshot, id: string, options: { slice?: number } = {}): NotChecked[] {
  const lane = Object.hasOwn(snapshot.tickets, id) ? snapshot.tickets[id].frontmatter?.lane : undefined;
  if (lane === 'S' || lane === 'R' || doneAtBase(snapshot, id)) return [];
  return testsNotChecked(doneJudged(snapshot, id, options), id);
}
