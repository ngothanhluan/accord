// The current cycle as a view: which cycle holds today, each goal with its Done when line and the progress of its stories, and the claimed work that serves no goal.
// Unplanned work is only a list: it is never a finding, a gap, a setup item or a change of exit code. Pure: the host supplies the clock in seconds and the status rows.
import { sectionLines } from '../load/sections.js';
import type { RepoSnapshot } from '../model/snapshot.js';
import { isArchivedId } from '../archive/lookup.js';
import { cmpId, epicProgress } from '../status/dashboard.js';
import type { StatusRow } from '../status/rows.js';
import { cyclesOf } from './spec.js';
import type { CycleFile } from './spec.js';

/** A goal epic that is still a live ticket: its title, the first line it says under `## Done when`, and how many of its stories are done of how many there are. */
export interface LiveGoal {
  id: string;
  title: string;
  doneWhen: string;
  done: number;
  total: number;
}

/** A goal epic that moved to the archive: known by its file name alone, so it has no title and no count and nothing under accord/archive/ is read. */
export interface ArchivedGoal {
  id: string;
  archived: true;
}

export type GoalRow = LiveGoal | ArchivedGoal;

export interface CycleView {
  name: string;
  start: string;
  end: string;
  goals: GoalRow[];
  /** The ids of claimed open work whose `parent:` names no goal of this cycle, in id order. */
  unplanned: string[];
}

/** Today as `YYYY-MM-DD` in UTC, the way a cycle file writes its days. */
const dayOf = (now: number): string => new Date(now * 1000).toISOString().slice(0, 10);

/**
 * The one cycle that holds today (start and end inclusive, UTC days) among the cycle files that read cleanly and carry no `## Report`. With two, the earlier start wins and then the name
 * (cyclesOf already orders them so); `accord lint` reports the overlap. A file with any problem has no days and is skipped.
 */
export function currentCycle(snapshot: RepoSnapshot, now: number): CycleFile | undefined {
  const today = dayOf(now);
  return cyclesOf(snapshot).find((c) => c.problems.length === 0 && !c.closed && c.start !== undefined && c.end !== undefined && c.start <= today && today <= c.end);
}

/** The first line under `## Done when` that holds text, with a list marker (`-`, `*`, `+` or `1.`) cut off. */
const doneWhenOf = (snapshot: RepoSnapshot, id: string): string => {
  const first = sectionLines(snapshot.tickets[id].sections, 'Done when')[0] ?? '';
  return first.trim().replace(/^(?:[-*+]|\d+[.)])\s+/, '');
};

/**
 * The view of the current cycle, or undefined when there is none. A goal is shown with the same count as the EPICS block (stories by `parent`, dropped ones left out), a goal that is only in the
 * archive folder's tree shows as archived with no count, and a goal that names no ticket at all is left out because `accord lint` already names it.
 * `inWorkRows` are the claimed open rows the dashboard lists as in progress; the ones whose `parent` is not a goal are the unplanned work, listed and never warned about.
 */
export function cycleView(snapshot: RepoSnapshot, now: number, plain: RepoSnapshot, inWorkRows: StatusRow[]): CycleView | undefined {
  const cycle = currentCycle(snapshot, now);
  if (cycle?.start === undefined || cycle.end === undefined) return undefined;
  const goals: GoalRow[] = cycle.goals.flatMap((id): GoalRow[] => {
    if (Object.hasOwn(snapshot.tickets, id)) return [{ id, title: snapshot.tickets[id].frontmatter?.title ?? '', doneWhen: doneWhenOf(snapshot, id), ...epicProgress(snapshot, plain, id) }];
    return isArchivedId(snapshot, id) ? [{ id, archived: true }] : [];
  });
  const named = new Set(cycle.goals);
  const unplanned = inWorkRows.filter((r) => r.parent === undefined || !named.has(r.parent)).map((r) => r.id).sort(cmpId);
  return { name: cycle.name, start: cycle.start, end: cycle.end, goals, unplanned };
}
