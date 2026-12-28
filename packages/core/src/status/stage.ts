// Spec §6: where a lane ticket stands, read from its records. A trace, never a verdict (D-91): only
// `gate ready` decides Ready and only `gate done` decides Done.
import { handMade, shaEqual } from '../gate/done.js';
import { stageOff } from '../gate/floor.js';
import { acHash, approvedHash, laneRHash, laneSHash } from '../gate/hash.js';
import { hasOwnSpentRecord } from '../gate/lane-r.js';
import { VERDICTS, workOf } from '../gate/work.js';
import { headingKey, stripHtmlComments } from '../load/sections.js';
import { cycleOpen } from '../round/record.js';
import { matchesSubject } from '../commits/subjects.js';
import { mapLayoutOf, mapPathOf } from '../product/map.js';
import type { AfterVerifyCommit, RepoSnapshot, Ticket } from '../model/snapshot.js';

// ST-LN-94 D-10: 'research' is lane R's own stage, between Ready and its record.
export type Stage = 'intent' | 'plan' | 'build' | 'review' | 'verify' | 'done' | 'research';

export interface Progress {
  stage: Stage;
  tasksDone: number;
  tasksTotal: number;
  next?: number; // the lowest task number without a completion line, during build
  base?: string; // during review of changes made after verify: the commit before the first hand-made one
}

const ticksBound = (ticket: Ticket): boolean => {
  const fm = ticket.frontmatter;
  const hash = acHash(ticket.scenarios);
  return fm !== undefined && (fm.verified ?? []).length > 0 && hash !== undefined && fm.verified_hash === hash;
};

// ST-LN-50 D-06: the subject is compared exactly against the current and the legacy plan_ready templates.
const planReady = (snapshot: RepoSnapshot, facts: NonNullable<RepoSnapshot['planFacts']>, id: string): boolean =>
  Object.hasOwn(facts, id) && facts[id].clean && facts[id].subject !== undefined && matchesSubject(snapshot.config, 'plan_ready', id, facts[id].subject);

/**
 * Phase 08.8.1 D-02: true exactly when `progressOf`'s BUG-LN-2 line holds a ticket whose plan.md carries a `plan_hash` (accord gate plan passed at least once) at plan, because plan.md is dirty or its last commit's subject is not the
 * `plan_ready` subject. Display only: it reads the same facts the same way and calls `planReady` itself, so the CLI and the pane say the same stage and the stage rule is not touched. A body that differs from its plan_hash under a
 * clean plan-ready commit is not this (and, WR-01, neither is the first gate plan pass, whose plan_hash matches the body): the stage reads build, and `accord task-done` refuses the next task (gate/task.ts: plan.md changed since its plan_hash was recorded).
 */
export function planChanged(snapshot: RepoSnapshot, id: string): boolean {
  const ticket = Object.hasOwn(snapshot.tickets, id) ? snapshot.tickets[id] : undefined;
  const fm = ticket?.frontmatter;
  if (ticket === undefined || fm?.lane === undefined || fm.lane === 'S' || fm.lane === 'R') return false;
  if (fm.approved_hash === undefined || fm.approved_hash !== approvedHash(ticket)) return false;
  if (stageOff(snapshot, id, 'plan') || snapshot.planFacts === undefined) return false;
  const work = workOf(snapshot, id);
  if (work?.plan?.planHash === undefined) return false;
  const done = work.ledger?.done ?? {};
  if (!work.plan.tasks.some((t) => !Object.hasOwn(done, String(t.n))) || planReady(snapshot, snapshot.planFacts, id)) return false;
  // Phase 08.8.1 review WR-01: the first `gate plan` pass writes plan_hash into a plan.md that is dirty or committed under another subject, and that is the normal end of the plan stage, not a change. It is a change when the body no
  // longer matches the recorded plan_hash, or when the plan was committed as ready before (its last commit subject is the plan_ready subject) and is dirty again.
  const fact = Object.hasOwn(snapshot.planFacts, id) ? snapshot.planFacts[id] : undefined;
  const wasReady = fact?.subject !== undefined && matchesSubject(snapshot.config, 'plan_ready', id, fact.subject);
  return work.plan.bodyHash !== work.plan.planHash || wasReady;
}

/**
 * Issue #464 OD-1: display only. True when the plan stage is held at plan for one reason: plan.md matches its plan_hash (accord gate plan passed on it), its plan critique has a round and no open cycle, and the commit that changes plan.md with
 * the plan_ready subject is missing (or is not the newest plan.md commit). `anchorText` then names that subject. It reads the facts the host supplies and does not touch `planReady`, `progressOf` or `nextStep` (OD-3). A ticket with no closed critique,
 * with an open round, or with a changed body is not this: `planChanged` or the old next step says what to do first (T-464-01).
 */
export function planReadyDue(snapshot: RepoSnapshot, id: string): boolean {
  const ticket = Object.hasOwn(snapshot.tickets, id) ? snapshot.tickets[id] : undefined;
  const fm = ticket?.frontmatter;
  if (ticket === undefined || fm?.lane === undefined || fm.lane === 'S' || fm.lane === 'R') return false;
  if (fm.approved_hash === undefined || fm.approved_hash !== approvedHash(ticket)) return false;
  if (stageOff(snapshot, id, 'plan') || snapshot.planFacts === undefined) return false;
  const work = workOf(snapshot, id);
  if (work?.plan?.planHash === undefined || work.plan.planHash !== work.plan.bodyHash) return false;
  const done = work.ledger?.done ?? {};
  if (!work.plan.tasks.some((t) => !Object.hasOwn(done, String(t.n)))) return false;
  if (planReady(snapshot, snapshot.planFacts, id) || planChanged(snapshot, id)) return false;
  const cycles = work.planRounds?.cycles;
  const last = cycles?.[cycles.length - 1];
  return cycles !== undefined && last !== undefined && cycles.some((c) => c.rounds.length > 0) && !cycleOpen(last);
}

const NEXT: Record<Exclude<Stage, 'build' | 'intent' | 'research'>, string> = {
  plan: 'write the plan and pass accord gate plan',
  review: 'review to convergence',
  verify: "verification and the owner's tick",
  done: 'the pull request; run accord gate done',
};

/** Spec §6: what comes after `stage`. An unwritten intent (no Intent text, or only the template's scenario) points to the interview. */
export function nextStep(ticket: Ticket, stage: Exclude<Stage, 'build'>): string {
  if (ticket.frontmatter?.lane === 'S') return laneSNext(stage as LaneSStage);
  if (ticket.frontmatter?.lane === 'R') return laneRNext(stage as LaneRStage, ticket.id);
  if (stage === 'research') return laneRNext(stage, ticket.id); // unreachable: only lane R has it
  if (stage !== 'intent') return NEXT[stage];
  return intentWritten(ticket) ? 'the owner approves the ticket (accord approve)' : 'the intent interview (intent.md)';
}

/** The ticket holds Intent text and a scenario of its own, not only the template's. */
export function intentWritten(ticket: Ticket): boolean {
  const intent = ticket.sections.find((s) => headingKey(s.heading) === 'intent');
  const written = intent !== undefined && stripHtmlComments(intent.lines).some((l) => l.text.trim() !== '');
  const scenario = ticket.scenarios.some((s) => s.name !== '<observable outcome>');
  return written && scenario;
}

/** The parent of the first hand-made commit after the last recorded review round; undefined when none is unreviewed. */
function reviewBase(snapshot: RepoSnapshot, id: string, after: AfterVerifyCommit[]): string | undefined {
  const work = workOf(snapshot, id);
  const recorded = snapshot.verifications[id]?.frontmatter?.commit;
  const at = recorded === undefined ? -1 : after.findIndex((c) => shaEqual(c.sha, recorded));
  let first: AfterVerifyCommit | undefined;
  const isMap = mapPathOf(mapLayoutOf(snapshot));
  for (const c of after.slice(at + 1)) {
    if (handMade(id, c, isMap)) first ??= c;
    if (work?.review?.trailing !== true && c.files?.includes(`accord/tickets/${id}/review.md`)) first = undefined;
  }
  return first?.parents[0];
}

export type LaneSStage = 'intent' | 'build' | 'review' | 'done';

const LANE_S_NEXT: Record<LaneSStage, string> = {
  intent: 'write ## Understood and ## Done when, then pass accord gate ready (lane-s.md)',
  build: 'the change and the tests.affected command (lane-s.md)',
  review: 'the next review round, numbered after the last ## Round in review.md (lane-s.md)',
  done: 'the pull request; run accord gate done (lane-s.md)',
};

export const laneSNext = (stage: LaneSStage): string => LANE_S_NEXT[stage];

function laneSStage(snapshot: RepoSnapshot, ticket: Ticket): LaneSStage {
  if (ticket.frontmatter?.ac_hash !== laneSHash(ticket)) return 'intent';
  const review = workOf(snapshot, ticket.id)?.review;
  if (review === undefined) return 'build';
  const after = snapshot.afterVerify !== undefined && Object.hasOwn(snapshot.afterVerify, ticket.id) ? snapshot.afterVerify[ticket.id] : [];
  const closed = VERDICTS.includes(review.verdict ?? '') && review.trailing !== true && !after.some((c) => handMade(ticket.id, c, mapPathOf(mapLayoutOf(snapshot))));
  return closed ? 'done' : 'review';
}

// ST-LN-94 D-10, 94-ac-5: lane R is intent until gate ready recorded ac_hash over its three sections, research until a record its
// research: lists, added or changed since the claim (CR-01) and holding a Spent line, is in the snapshot, then done. It has no plan and no review, so it never reaches build, review or verify.
export type LaneRStage = 'intent' | 'research' | 'done';

export const LANE_R_NEXT: Record<Exclude<LaneRStage, 'research'>, string> = {
  intent: 'write ## Question, ask the owner to set ## Timebox and ## Token budget and quote the answer under ## Decisions, then pass accord gate ready (lane-r.md)',
  done: 'the pull request; run accord gate done (lane-r.md)',
};

/** The next step of lane R; the research stage's names ticket `id` in the command it asks for, so the line can be run as it stands. */
export const laneRNext = (stage: LaneRStage, id: string): string =>
  stage === 'research' ? `the research, accord budget ${id} between steps, and the record under accord/research/ listed in research: (lane-r.md)` : LANE_R_NEXT[stage];

function laneRStage(snapshot: RepoSnapshot, ticket: Ticket): LaneRStage {
  if (ticket.frontmatter?.ac_hash !== laneRHash(ticket)) return 'intent';
  // T-03-33, CR-01: only a Markdown record under accord/research/ that the branch added or changed since the claim commit, with a Spent line,
  // makes it done; an older record listed as evidence never does, and with no research fact from the host the stage stays research.
  return hasOwnSpentRecord(snapshot, ticket) ? 'done' : 'research';
}

/** undefined for a ticket without lane, or whose frontmatter failed the schema. */
export function progressOf(snapshot: RepoSnapshot, ticket: Ticket): Progress | undefined {
  const fm = ticket.frontmatter;
  if (fm?.lane === undefined) return undefined;
  if (fm.lane === 'S') return { stage: laneSStage(snapshot, ticket), tasksDone: 0, tasksTotal: 0 };
  if (fm.lane === 'R') return { stage: laneRStage(snapshot, ticket), tasksDone: 0, tasksTotal: 0 };
  const work = workOf(snapshot, ticket.id);
  // ST-LN-50 D-08 Ruling: with the plan stage off the build is one task, task 1, the whole ticket, whatever plan.md holds, and nothing holds it at plan.
  const planOff = stageOff(snapshot, ticket.id, 'plan');
  const tasks: { n: number }[] = planOff ? [{ n: 1 }] : [...(work?.plan?.tasks ?? [])].sort((a, b) => a.n - b.n);
  const done = work?.ledger?.done ?? {};
  const open = tasks.filter((t) => !Object.hasOwn(done, String(t.n)));
  const counts = { tasksDone: tasks.length - open.length, tasksTotal: tasks.length };
  if (fm.approved_hash === undefined || fm.approved_hash !== approvedHash(ticket)) return { stage: 'intent', ...counts };
  if (tasks.length === 0) return { stage: 'plan', ...counts };
  // BUG-LN-2: a host that supplies plan facts holds the ticket at plan until plan.md's ready commit.
  if (!planOff && open.length > 0 && snapshot.planFacts !== undefined && !planReady(snapshot, snapshot.planFacts, ticket.id)) return { stage: 'plan', ...counts };
  if (open.length > 0) return { stage: 'build', ...counts, next: open[0].n };
  // ST-LN-50 D-08: a team may turn review off for this lane; the ticket then goes from its last task to verify, as if a verdict existed, and no review record puts it back at review.
  const reviewOff = stageOff(snapshot, ticket.id, 'review');
  if (!reviewOff && !VERDICTS.includes(work?.review?.verdict ?? '')) return { stage: 'review', ...counts };
  // ST-LN-17: a versioned record that ends in an open cycle is at review, whatever the after-verify window reads.
  const midCycle = !reviewOff && work?.rounds?.versioned === true && cycleOpen(work.rounds.cycles[work.rounds.cycles.length - 1]);
  const after = snapshot.afterVerify !== undefined && Object.hasOwn(snapshot.afterVerify, ticket.id) ? snapshot.afterVerify[ticket.id] : undefined;
  if (after !== undefined && after.some((c) => c.parents.length > 1 || handMade(ticket.id, c, mapPathOf(mapLayoutOf(snapshot))))) {
    const base = reviewOff ? undefined : reviewBase(snapshot, ticket.id, after);
    return base === undefined ? { stage: midCycle ? 'review' : 'verify', ...counts } : { stage: 'review', ...counts, base };
  }
  if (midCycle) return { stage: 'review', ...counts };
  return { stage: ticksBound(ticket) ? 'done' : 'verify', ...counts };
}

/**
 * Issue #454: where the slice in work of a sliced lane M ticket stands while the whole ticket is still at build (a task of a later slice is open): `build` while a task of the slice is open, then `review` until
 * review.md is closed with a verdict for the slice, then `verify`, read as `progressOf` reads the whole ticket (a verdict of VERDICTS and no open cycle in a versioned record; review turned off for the lane goes
 * from the last task to verify). `claim` says the slice is the one the claim branch holds in a plan with no slice in another repository, so every round of review.md on that branch is the slice's own. For a
 * later slice, review.md starts with the rounds of the slices before it: a record with no round is not reviewed yet, and otherwise the host's `sliceRounds` fact must show a round of the slice's own, after its
 * start; with no such fact (git could not say, or the host did not read it) the answer is undefined and the caller keeps the whole ticket's stage. `after` is the host's list of the commits on the branch after
 * the last commit that changed review.md (the window `afterVerify` holds for a ticket with no open task, which the loader does not read while a later slice's task is open): a hand-made one among them sends the
 * slice back to review, and without the list a reviewed slice's stage is undefined. No gate reads it: `accord anchor` names the stage file from it, and `accord worktree sync` runs on the claim branch once it
 * says verify.
 */
export function sliceStage(
  snapshot: RepoSnapshot,
  id: string,
  slice: { tasks: readonly number[]; claim?: boolean; after?: readonly AfterVerifyCommit[] },
): 'build' | 'review' | 'verify' | undefined {
  if (!Object.hasOwn(snapshot.tickets, id) || slice.tasks.length === 0) return undefined;
  const work = workOf(snapshot, id);
  const done = work?.ledger?.done ?? {};
  if (slice.tasks.some((n) => !Object.hasOwn(done, String(n)))) return 'build';
  if (stageOff(snapshot, id, 'review')) return 'verify';
  const rec = work?.rounds;
  if (slice.claim !== true) {
    const total = rec === undefined ? 0 : rec.cycles.reduce((k, c) => k + c.rounds.length, 0);
    if (total === 0) return 'review';
    const fact = Object.hasOwn(snapshot.sliceRounds ?? {}, id) ? snapshot.sliceRounds![id] : undefined;
    if (fact === undefined || 'error' in fact) return undefined;
    if (total - fact.before <= 0) return 'review';
  }
  const midCycle = rec?.versioned === true && rec.cycles.length > 0 && cycleOpen(rec.cycles[rec.cycles.length - 1]);
  if (!VERDICTS.includes(work?.review?.verdict ?? '') || midCycle) return 'review';
  // PR #460 review: a hand-made commit after the last change to review.md sends the slice back to review, as `reviewBase` does for the whole ticket; with no such fact from the host the stage is not known
  const after = slice.after;
  if (after === undefined) return undefined;
  if (after.some((c) => c.parents.length > 1 || handMade(id, c, mapPathOf(mapLayoutOf(snapshot)))) && reviewBase(snapshot, id, [...after]) !== undefined) return 'review';
  return 'verify';
}

/** A dependency is satisfied when its records say done; a ticket without lane counts when its ticks are bound. */
export function isDone(snapshot: RepoSnapshot, id: string): boolean {
  if (!Object.hasOwn(snapshot.tickets, id)) return false;
  const ticket = snapshot.tickets[id];
  if (ticket.frontmatter?.status === 'dropped') return false;
  const progress = progressOf(snapshot, ticket);
  return progress === undefined ? ticksBound(ticket) : progress.stage === 'done';
}

/** BUG-LN-13 D-01, D-04: done for the dashboard and for dependants: on the default ref the host read, else in `fallback` (BUG-LN-2 D-04). */
export function doneOnDefault(snapshot: RepoSnapshot, id: string, fallback: RepoSnapshot = snapshot): boolean {
  return isDone(snapshot.defaultRef?.snapshot ?? fallback, id);
}
