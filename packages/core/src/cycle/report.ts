// The lines a closed cycle's report holds beyond the answers: how much of the work claimed within the cycle's days served its goals, and the goals that keep being carried. Pure: the host reads
// the claim times from git and passes them in.
import type { RepoSnapshot } from '../model/snapshot.js';
import { isTerminalStatus } from '../status/closed.js';
import { cmpId } from '../status/dashboard.js';
import { isDone } from '../status/stage.js';
import type { CycleFile } from './spec.js';

/** What the report reads of one ticket claimed on the default branch: when (the claim commit's author time, unix seconds) and the two keys that place it. */
export interface ClaimedWork {
  time: number;
  parent?: string;
  type?: string;
}

/** The most ids a report line names before it says how many more there are. */
const LISTED = 10;

/** `ids` as a line fragment: the first ten, then `and <k> more`. */
const listed = (ids: readonly string[]): string => (ids.length <= LISTED ? ids.join(', ') : `${ids.slice(0, LISTED).join(', ')}, and ${ids.length - LISTED} more`);

/** Whether a claim made at `time` falls within the days of `cycle`, UTC, the first and the last day both included. A time that is no number, or a cycle with no readable days, is never within. */
export function claimedWithin(cycle: CycleFile, time: number): boolean {
  if (cycle.start === undefined || cycle.end === undefined || !Number.isFinite(time)) return false;
  const day = new Date(time * 1000);
  if (Number.isNaN(day.getTime())) return false;
  const iso = day.toISOString().slice(0, 10);
  return iso >= cycle.start && iso <= cycle.end;
}

/**
 * The report line for the work of a cycle: the tickets claimed within its days that are no epic, how many sit under one of the cycle's goals (their `parent:` names it) and which do not,
 * with the unplanned ids in ticket-number order (ten at most). A cycle with no such ticket says `none`. Work claimed between two cycles is in no cycle's report. The cycle must have readable days.
 */
export function workLine(cycle: CycleFile, claims: Record<string, ClaimedWork>): string {
  const goals = new Set(cycle.goals);
  const counted = Object.keys(claims).filter((id) => claims[id].type !== 'epic' && claimedWithin(cycle, claims[id].time));
  const head = `- Work claimed from ${cycle.start} to ${cycle.end}:`;
  if (counted.length === 0) return `${head} none`;
  const unplanned = counted.filter((id) => !goals.has(claims[id].parent ?? '')).sort(cmpId);
  const under = counted.length - unplanned.length;
  const share = Math.round((under / counted.length) * 100);
  return `${head} ${counted.length} tickets, ${under} under goals (${share}%), ${unplanned.length} unplanned${unplanned.length === 0 ? '' : ` (${listed(unplanned)})`}`;
}

/**
 * The live children of `goal` (tickets whose `parent:` names it) that are neither done by their records nor of a finished status (closed, the older archived, dropped), each with its status, in
 * ticket-number order. Dropping a goal at close edits none of them: each keeps its status, stays in accord/tickets/ and belongs to no goal of the next cycle, so a command that closes a cycle
 * prints them to keep work still in flight visible.
 */
export function unfinishedChildren(def: RepoSnapshot, goal: string): { id: string; status: string }[] {
  return Object.keys(def.tickets)
    .filter((id) => {
      const fm = def.tickets[id].frontmatter;
      return fm !== undefined && fm.parent === goal && id !== goal && !isTerminalStatus(fm.status) && !isDone(def, id);
    })
    .sort(cmpId)
    .map((id) => ({ id, status: def.tickets[id].frontmatter?.status as string }));
}

/** Code point order of the first day, then of the name, so the order is the same on every runtime; a cycle with no readable days comes last. */
const byStart = (a: CycleFile, b: CycleFile): number => {
  const x = a.start ?? '\uffff';
  const y = b.start ?? '\uffff';
  return x < y ? -1 : x > y ? 1 : a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
};

/**
 * The report line for the goals carried at this close that have already gone through an earlier cycle. `cycles` holds the cycles to look in: the earlier closed ones and the one being closed.
 * A goal is named when two or more of them list it, with their names by first day and the live tickets still unfinished under it; a goal carried for the first time is not named. With no such
 * goal the line says `none`. Several goals are separated by a semicolon, since each holds commas of its own.
 */
export function carriedThrough(cycles: readonly CycleFile[], def: RepoSnapshot, carried: readonly string[]): string {
  const ordered = [...cycles].sort(byStart);
  const rows = carried.flatMap((goal) => {
    const names = ordered.filter((c) => c.goals.includes(goal)).map((c) => c.name);
    if (names.length < 2) return [];
    const open = unfinishedChildren(def, goal).map((c) => c.id);
    return [`${goal} (${names.join(', ')}) with ${open.length === 0 ? 'no unfinished tickets' : `${listed(open)} unfinished`}`];
  });
  return `- Carried through two or more cycles: ${rows.length === 0 ? 'none' : rows.join('; ')}`;
}
