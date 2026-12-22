// ST-LN-2 `accord dashboard`: the sections and the rank, computed once so every runtime and the
// panel show the same thing (D-02, D-06). Pure: reads the snapshot, returns data, no display text.
import type { Lane, RepoSnapshot } from '../model/snapshot.js';
import { cycleView } from '../cycle/view.js';
import type { CycleView } from '../cycle/view.js';
import { isTerminalStatus } from './closed.js';
import { nextRows, statusRows } from './rows.js';
import type { StatusRow } from './rows.js';
import { doneOnDefault, isDone, nextStep } from './stage.js';

export interface DashboardSection {
  rows: StatusRow[];
  more: number; // always 0 since ST-LN-61 lifted the caps; kept so the JSON shape and the panel stay as they were
}
export interface DashboardSummary {
  inProgress: number;
  ready: number;
  blocked: number;
  backlog: number;
  done: number;
  withoutLane: number;
  withSchemaErrors: number;
  mergedWaiting: number; // Phase 15 D-29: tickets whose code merged and whose verify is still to do
}
export interface EpicRow {
  id: string;
  lane?: Lane;
  title: string;
  done: number;
  total: number;
}
export interface Dashboard {
  yours: DashboardSection;
  team: DashboardSection;
  ready: DashboardSection;
  upNext: DashboardSection & { suggest?: { action: 'pick-up'; id: string } };
  mergedWaiting: DashboardSection; // Phase 15 D-29: code merged into the default ref, not done there; the next step is verify, and it is never ready, a pick-up or yours or the team's
  epics: { rows: EpicRow[]; more: number };
  summary: DashboardSummary;
  // The current cycle's goals and the claimed work that serves none; absent when no cycle file is current, so a repository without cycles keeps the shape it had.
  cycle?: CycleView;
}

// A row saying `closed` is not read here on purpose: a closed ticket is done by its records and counts under done once the default ref holds it done, and until then it is still the owner's open work.
const closed = (r: StatusRow) => r.status === 'archived' || r.status === 'dropped';
const isWork = (r: StatusRow) => r.lane !== undefined && r.type !== 'epic';
const blocked = (r: StatusRow) => (r.blockedBy ?? []).length > 0;

// BUG-LN-13 D-01: with a default ref read, a row counts as done exactly when it is done there; with none, its own stage.
const finishedIn = (snapshot: RepoSnapshot) => (r: StatusRow) => (snapshot.defaultRef === undefined ? r.stage === 'done' : isDone(snapshot.defaultRef.snapshot, r.id));

/**
 * Phase 8.2 D-01: the one definition of open work, shared by the dashboard and `accord audit`: a lane ticket that is not an epic, not archived or dropped, and not done
 * (on the default ref when the host read one). A claimed row of it is what the dashboard lists under YOURS and TEAM.
 */
export function isOpenWork(snapshot: RepoSnapshot): (r: StatusRow) => boolean {
  const finished = finishedIn(snapshot);
  return (r) => isWork(r) && !closed(r) && !finished(r);
}

/** Whether a row's code merged and its verify is still to do: the host's `mergedClaims` and a stage of review or verify. A merged slice of a plan still being built stays at its own stage. */
const awaitsVerifyIn = (snapshot: RepoSnapshot): ((r: StatusRow) => boolean) => {
  const merged = new Set(snapshot.mergedClaims ?? []);
  return (r) => merged.has(r.id) && (r.stage === 'review' || r.stage === 'verify');
};

/** The claimed open work of `rows` that waits for no verify: what the dashboard lists under YOURS and TEAM and counts as in progress. `accord status` reads it for its cycle line. */
export function inWork(snapshot: RepoSnapshot, rows: StatusRow[]): StatusRow[] {
  const isOpen = isOpenWork(snapshot);
  const awaits = awaitsVerifyIn(snapshot);
  return rows.filter((r) => isOpen(r) && !awaits(r) && r.claimedBy !== undefined);
}

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
// Digit runs by value (leading zeros stripped, shorter is smaller), anything else in code-point order.
function cmpRun(a: string, b: string): number {
  if (/^\d/.test(a) && /^\d/.test(b)) {
    const x = a.replace(/^0+/, '');
    const y = b.replace(/^0+/, '');
    return x.length - y.length || cmp(x, y);
  }
  return cmp(a, b);
}
export function cmpId(a: string, b: string): number {
  const ra = a.match(/\d+|\D+/g) ?? [];
  const rb = b.match(/\d+|\D+/g) ?? [];
  for (let i = 0; i < Math.min(ra.length, rb.length); i++) {
    const c = cmpRun(ra[i], rb[i]);
    if (c !== 0) return c;
  }
  return ra.length - rb.length || cmp(a, b);
}

const WEIGHT: Record<string, number> = { high: 3, medium: 2, low: 1 };

// Highest own priority among a ticket and everything that depends on it, directly or not. A closed or done
// dependent adds no weight of its own but the walk passes through it. Visited set ends cycles.
function effectivePriorities(snapshot: RepoSnapshot, plain: RepoSnapshot): Map<string, number> {
  const own = (id: string) => WEIGHT[snapshot.tickets[id]?.frontmatter?.priority ?? 'medium'] ?? 2;
  const dependents = new Map<string, string[]>();
  for (const [id, t] of Object.entries(snapshot.tickets))
    for (const dep of t.frontmatter?.depends_on ?? []) dependents.set(dep, [...(dependents.get(dep) ?? []), id]);
  const lifts = (id: string) => {
    const fm = snapshot.tickets[id]?.frontmatter;
    return !isTerminalStatus(fm?.status) && !doneOnDefault(snapshot, id, plain);
  };
  const out = new Map<string, number>();
  for (const id of Object.keys(snapshot.tickets)) {
    let best = own(id);
    const seen = new Set([id]);
    const stack = [id];
    while (stack.length) {
      for (const d of dependents.get(stack.pop() as string) ?? []) {
        if (seen.has(d)) continue;
        seen.add(d);
        if (lifts(d)) best = Math.max(best, own(d));
        stack.push(d);
      }
    }
    out.set(id, best);
  }
  return out;
}

function section(rows: StatusRow[], prio: Map<string, number>): DashboardSection {
  const p = (r: StatusRow) => prio.get(r.id) ?? 2;
  const rank = (a: StatusRow, b: StatusRow): number =>
    p(b) - p(a) || Number(blocked(a)) - Number(blocked(b)) || cmpId(a.id, b.id);
  return { rows: [...rows].sort(rank), more: 0 };
}

/** The one counting rule for an epic's progress: children by frontmatter `parent`, dropped children left out of both counts, done as the default ref says. The EPICS block and a cycle's goals both use it. */
export function epicProgress(snapshot: RepoSnapshot, plain: RepoSnapshot, id: string): { done: number; total: number } {
  const kids = Object.entries(snapshot.tickets).filter(([, k]) => k.frontmatter?.parent === id && k.frontmatter.status !== 'dropped');
  return { done: kids.filter(([k]) => doneOnDefault(snapshot, k, plain)).length, total: kids.length };
}

// Unfinished epics first.
function epicsSection(snapshot: RepoSnapshot, plain: RepoSnapshot): Dashboard['epics'] {
  const tickets = Object.entries(snapshot.tickets);
  const rows: EpicRow[] = tickets
    .filter(([, t]) => t.frontmatter?.type === 'epic' && !isTerminalStatus(t.frontmatter.status))
    .map(([id, t]) => ({ id, ...(t.frontmatter?.lane === undefined ? {} : { lane: t.frontmatter.lane }), title: t.frontmatter?.title ?? '', ...epicProgress(snapshot, plain, id) }))
    .sort((a, b) => Number(a.total > 0 && a.done === a.total) - Number(b.total > 0 && b.done === b.total) || cmpId(a.id, b.id));
  return { rows, more: 0 };
}

export function dashboard(snapshot: RepoSnapshot, viewer: string, now?: number, plainSnapshot?: RepoSnapshot): Dashboard {
  const plain = plainSnapshot ?? snapshot;
  const finished = finishedIn(snapshot);
  const isOpen = isOpenWork(snapshot);
  // Phase 15 D-22: a ticket done on its claim branch and not on the default ref is a pull request waiting for its merge; `waitingSince` is the newest activity git already gave the loader, never a `gh` answer.
  const all = statusRows(snapshot, now, plain).map((r) => {
    if (!(isWork(r) && !closed(r) && r.stage === 'done' && !finished(r))) return r;
    const last = snapshot.lastActivity?.[r.id];
    // A-IN-07: a branch that is on no remote has no pull request yet; an id the loader said nothing about keeps today's row
    const pushed = snapshot.claimOnOrigin !== undefined && Object.hasOwn(snapshot.claimOnOrigin, r.id) ? snapshot.claimOnOrigin[r.id] : undefined;
    return { ...r, next: nextStep(snapshot.tickets[r.id], 'done'), ...(last === undefined ? {} : { waitingSince: new Date(last * 1000).toISOString() }), ...(last === undefined || pushed === undefined ? {} : { claimPushed: pushed }) };
  });
  const prio = effectivePriorities(snapshot, plain);
  // Phase 15 D-29: a ticket whose code merged (the host's `mergedClaims`) and that is not done on the default ref waits for verify; it leaves every other group and the pick-up suggestion.
  // A-WR-01, C-WR-01: only when its stage is review or verify. The plan's tasks cover every slice, so a ticket whose claim branch (slice 1, or the newest slice cut so far) merged while later slices
  // are not built is still at plan or build and stays in its own group: "merged" there means one pull request merged, not that the work is.
  const openAll = all.filter(isOpen);
  const awaitsVerify = awaitsVerifyIn(snapshot);
  const open = openAll.filter((r) => !awaitsVerify(r));
  const waiting = openAll
    .filter(awaitsVerify)
    .map((r) => (r.lane === 'M' || r.lane === 'L' || r.lane === 'P' ? { ...r, next: nextStep(snapshot.tickets[r.id], 'verify') } : r));
  const mine = (r: StatusRow) => r.claimedBy !== undefined && r.claimedBy.toLowerCase() === viewer.toLowerCase();
  const claimed = open.filter((r) => r.claimedBy !== undefined);
  const readyAll = nextRows(open);
  const unclaimed = open.filter((r) => r.claimedBy === undefined);
  const yours = section(claimed.filter(mine), prio);
  const ready = section(readyAll, prio);
  // D-03, D-04: always present; every ready ticket is READY's, so UP NEXT is the backlog and the blocked.
  const rest = section(unclaimed.filter((r) => !readyAll.includes(r)), prio).rows;
  const first = rest.find((r) => !blocked(r) && r.stage !== 'done');
  const cycle = now === undefined ? undefined : cycleView(snapshot, now, plain, claimed);
  return {
    yours,
    team: section(claimed.filter((r) => !mine(r)), prio),
    ready,
    upNext: { rows: rest, more: 0, ...(first ? { suggest: { action: 'pick-up' as const, id: first.id } } : {}) },
    mergedWaiting: section(waiting, prio),
    epics: epicsSection(snapshot, plain),
    summary: {
      inProgress: claimed.length,
      ready: readyAll.length,
      blocked: unclaimed.filter(blocked).length,
      backlog: unclaimed.filter((r) => !blocked(r) && !readyAll.includes(r)).length,
      done: all.filter((r) => isWork(r) && !closed(r) && finished(r)).length,
      withoutLane: all.filter((r) => r.type !== undefined && r.type !== 'epic' && r.lane === undefined && !closed(r) && !doneOnDefault(snapshot, r.id, plain)).length,
      withSchemaErrors: all.filter((r) => r.type === undefined).length,
      mergedWaiting: waiting.length,
    },
    ...(cycle === undefined ? {} : { cycle }),
  };
}
