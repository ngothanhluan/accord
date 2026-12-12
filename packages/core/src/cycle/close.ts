// Closing a cycle as edits: the owner answers each goal of the cycle done, carried or dropped, and what has to change in the repository is worked out here as new file texts. Pure: the host reads
// the texts of the files that change (CloseAnswers.texts) and writes the result. A ticket carries no cycle key and the cycle file lists no ticket, so carrying a goal over edits no ticket:
// only goal epics, the closed cycle's file and the next cycle's file are ever edited.
import { SAFE_ID } from '../audit/hygiene.js';
import { isArchivedId } from '../archive/lookup.js';
import type { RepoSnapshot } from '../model/snapshot.js';
import { isClosedStatus } from '../status/closed.js';
import { cmpId } from '../status/dashboard.js';
import { markDropped } from '../write/dropped.js';
import { setFrontmatterKey } from '../write/frontmatter.js';
import { carriedThrough, workLine } from './report.js';
import type { ClaimedWork } from './report.js';
import { CYCLE_DIR, CYCLE_NAME, parseCycle, shown } from './spec.js';
import type { CycleFile } from './spec.js';

export { unfinishedChildren } from './report.js';

const TICKETS = 'accord/tickets/';
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** One answer for each goal of the cycle: the ids done, the ids carried to the next cycle and, per id, the one-line reason a goal is dropped. */
export interface CloseAnswers {
  done: string[];
  carry: string[];
  drop: Record<string, string>;
  /**
   * The cycle the carried goals go to. `text` is the next cycle file's text on the default branch, absent when there is none: a next cycle without `text` is a new one and needs `start` and `end`,
   * and one with `text` keeps its own days.
   */
  next?: { name: string; start?: string; end?: string; text?: string };
  /** The text on the default branch of each file an edit changes, keyed by repo-relative path: a goal epic and, when it is not in the snapshot, the cycle file. */
  texts?: Record<string, string>;
}

/** What the host read from git for the report: the claims of the tickets, and the cycle files of the default branch. Either absent leaves its line out of the report. */
export interface CloseFacts {
  claims?: Record<string, ClaimedWork>;
  cycles?: readonly CycleFile[];
}

export interface CloseResult {
  /** The new text of each changed file, keyed by repo-relative path. A goal that needs no edit has no entry. */
  files: Record<string, string>;
  /** The goals this close set to closed, in the cycle's order. */
  closed: string[];
  /** The goals carried and the goals dropped, in the cycle's order. */
  carried: string[];
  dropped: string[];
  next?: { path: string; isNew: boolean };
}

const cyclePath = (cycle: CycleFile): string => CYCLE_DIR + cycle.name + '.md';
const epicPath = (id: string): string => TICKETS + id + '.md';
const nextPath = (name: string): string => CYCLE_DIR + name + '.md';
const statusOf = (def: RepoSnapshot, id: string): string | undefined => (Object.hasOwn(def.tickets, id) ? def.tickets[id].frontmatter?.status : undefined);
const reasonOf = (answers: CloseAnswers, id: string): string => (Object.hasOwn(answers.drop, id) ? answers.drop[id] : '');

/** What is wrong with the cycle a close carries goals to, each reason naming the cycle and the fix. */
function nextProblems(next: NonNullable<CloseAnswers['next']>, cycle: CycleFile): string[] {
  if (next.name === cycle.name) return [`the next cycle is ${shown(next.name)}, the cycle being closed; name another cycle`];
  if (!CYCLE_NAME.test(next.name)) return [`the next cycle name ${shown(next.name)} must match ^[a-z0-9][a-z0-9-]*$: lower-case letters, digits and dashes`];
  const path = nextPath(next.name);
  if (next.text !== undefined) {
    const found = parseCycle(path, next.text);
    if (found.problems.length > 0) return [`the next cycle file ${path} does not read: ${found.problems.map((p) => p.reason).join('; ')}`];
    const problems: string[] = [];
    if (found.closed) problems.push(`the next cycle ${next.name} is already closed: its file has a ## Report; carry the goals to an open cycle`);
    if (next.start !== undefined || next.end !== undefined) problems.push(`the next cycle ${next.name} already exists with its own days; leave --next-start and --next-end out`);
    return problems;
  }
  if (next.start === undefined || next.end === undefined) return [`a new next cycle needs --next-start and --next-end, each a day written YYYY-MM-DD`];
  const problems = [
    ...(['start', 'end'] as const).filter((k) => !DAY.test(next[k] as string)).map((k) => `--next-${k} ${shown(next[k] as string)} must be a day written YYYY-MM-DD, for example 2026-12-07`),
  ];
  // only two values of the YYYY-MM-DD shape are put into the file that is read back, so no other text can reach it
  if (problems.length > 0) return problems;
  return parseCycle(path, newCycleText(next.name, next.start, next.end, [])).problems.map((p) => p.reason);
}

/** The text of a new cycle file: its name, days and goals as frontmatter, in that order, and no body. Every value has passed its rule, so none needs quoting. */
const newCycleText = (name: string, start: string, end: string, goals: readonly string[]): string => `---\nname: ${name}\nstart: ${start}\nend: ${end}\ngoals: [${goals.join(', ')}]\n---\n`;

/** Every reason the answers cannot be applied to this cycle, each naming the goal and the fix; none when closeEdits may run. */
export function closeProblems(def: RepoSnapshot, cycle: CycleFile, answers: CloseAnswers): string[] {
  const problems: string[] = [];
  if (cycle.closed) problems.push(`the cycle ${shown(cycle.name)} is already closed: its file has a ## Report`);
  const dropIds = Object.keys(answers.drop);
  const seen = new Set<string>();
  const twice = new Set<string>();
  for (const id of [...answers.done, ...answers.carry, ...dropIds]) (seen.has(id) ? twice : seen).add(id);
  const goals = new Set(cycle.goals);
  for (const id of seen) {
    if (!SAFE_ID.test(id)) problems.push(`${shown(id)} is not a safe ticket id; name a goal of the cycle by its id`);
    else if (!goals.has(id)) problems.push(`${id} is no goal of the cycle ${shown(cycle.name)}; its goals are ${cycle.goals.join(', ')}`);
    else if (twice.has(id)) problems.push(`${id} is answered twice; answer each goal once`);
  }
  for (const id of cycle.goals) {
    if (!seen.has(id)) problems.push(`${id} has no answer; answer it done, carry or drop`);
  }
  const live = (id: string): boolean => Object.hasOwn(def.tickets, id);
  for (const id of [...answers.done, ...answers.carry]) {
    if (goals.has(id) && statusOf(def, id) === 'dropped') problems.push(`${id} is already dropped on the default branch, so it cannot be answered done or carried`);
  }
  for (const id of answers.done) {
    if (goals.has(id) && !live(id) && !isArchivedId(def, id)) problems.push(`${id} has no ticket on the default branch, so it cannot be closed`);
  }
  for (const id of dropIds) {
    if (!goals.has(id) || !SAFE_ID.test(id)) continue;
    const reason = reasonOf(answers, id);
    // a reason is written as one line under the epic's `## Dropped` heading, so it may not break the line, hold a control character or open a heading of its own
    if (reason.trim() === '' || /[\p{Cc}\p{Zl}\p{Zp}]/u.test(reason) || reason.trim().startsWith('#')) {
      problems.push(`the reason for dropping ${id} must be one line of plain text that does not start with #: ${shown(reason)}`);
    }
    if (!live(id)) problems.push(`${id} has no ticket on the default branch, so it cannot be dropped`);
    else if (isClosedStatus(statusOf(def, id))) problems.push(`${id} is already closed on the default branch, so it cannot be dropped; answer it done`);
  }
  if (answers.carry.length > 0 && answers.next === undefined) problems.push(`${answers.carry.join(', ')} ${answers.carry.length === 1 ? 'is' : 'are'} carried but no next cycle is named; name it with --next`);
  if (answers.next !== undefined) problems.push(...nextProblems(answers.next, cycle));
  return problems;
}

/** A goal as the report names it: its id and, when the ticket is live, its title as one escaped, quoted line. */
const named = (def: RepoSnapshot, id: string): string => {
  const title = Object.hasOwn(def.tickets, id) ? def.tickets[id].frontmatter?.title : undefined;
  return title === undefined || title === '' ? id : `${id} ${shown(title)}`;
};

/** The report section appended to the closed cycle's file: the day, then each answer group on one line, `none` when a group is empty, then the lines `more` that the facts of git add. */
function reportOf(def: RepoSnapshot, date: string, groups: { label: string; ids: string[]; note: (id: string) => string }[], more: readonly string[]): string {
  const rows = [...groups.map(({ label, ids, note }) => `- ${label}: ${ids.length === 0 ? 'none' : ids.map((id) => named(def, id) + note(id)).join(', ')}`), ...more];
  return ['## Report', '', `Closed on ${date} by accord cycle close.`, '', ...rows, ''].join('\n');
}

/** `text` with `section` after one blank line, in the line ending the file already uses. */
function appended(text: string, section: string): string {
  const crlf = text.includes('\r\n');
  const out = text.trimEnd() + '\n\n' + section;
  return crlf ? out.replace(/\r?\n/g, '\r\n') : out;
}

/**
 * The edits that close `cycle` once `closeProblems` names none, `date` being the UTC close day as `YYYY-MM-DD`. A goal answered done gets `status: closed` through setFrontmatterKey and a goal
 * answered drop goes through markDropped with its one-line reason; a goal already closed or dropped on the default branch is left as it is. A carry edits no ticket: the carried ids join `goals`
 * of the next cycle's file (an existing file gains each id once, a new file holds name, start, end and the carried goals). The cycle's own file gets its `## Report` at its end. The children of a
 * goal are never in `files`. A goal epic's default-branch text comes from `answers.texts`. `facts` adds the report's lines that git answers: with `facts.claims` the work claimed within the cycle's days, with `facts.cycles` the goals carried through two or more cycles.
 */
export function closeEdits(def: RepoSnapshot, cycle: CycleFile, answers: CloseAnswers, date: string, facts?: CloseFacts): CloseResult {
  const problems = closeProblems(def, cycle, answers);
  if (problems.length > 0) throw new Error('closeEdits: ' + problems.join('; '));
  const files: Record<string, string> = {};
  const inOrder = (ids: readonly string[]): string[] => cycle.goals.filter((id) => ids.includes(id));
  const textOf = (path: string): string => {
    const text = answers.texts?.[path];
    if (text === undefined) throw new Error(`closeEdits: no text of ${path} was given`);
    return text;
  };
  const done = inOrder(answers.done);
  const carried = inOrder(answers.carry);
  const dropped = inOrder(Object.keys(answers.drop));
  const closed: string[] = [];
  for (const id of done) {
    if (!Object.hasOwn(def.tickets, id) || isClosedStatus(statusOf(def, id))) continue;
    files[epicPath(id)] = setFrontmatterKey(textOf(epicPath(id)), 'status', 'closed');
    closed.push(id);
  }
  for (const id of dropped) {
    if (statusOf(def, id) === 'dropped') continue;
    const text = markDropped(textOf(epicPath(id)), reasonOf(answers, id).trim());
    if (text === undefined) throw new Error(`closeEdits: ${epicPath(id)} could not be marked dropped`);
    files[epicPath(id)] = text;
  }
  let next: CloseResult['next'];
  if (answers.next !== undefined) {
    const path = nextPath(answers.next.name);
    if (answers.next.text === undefined) {
      files[path] = newCycleText(answers.next.name, answers.next.start as string, answers.next.end as string, carried);
    } else {
      const listed = parseCycle(path, answers.next.text).goals;
      const added = carried.filter((id) => !listed.includes(id));
      if (added.length > 0) files[path] = setFrontmatterKey(answers.next.text, 'goals', [...listed, ...added]);
    }
    next = { path, isNew: answers.next.text === undefined };
  }
  const own = answers.texts?.[cyclePath(cycle)] ?? def.files[cyclePath(cycle)];
  if (own === undefined) throw new Error(`closeEdits: no text of ${cyclePath(cycle)} was given`);
  const to = answers.next?.name ?? '';
  // the work line needs the cycle's days; a cycle whose days did not read has none to count within
  const more: string[] = facts?.claims !== undefined && cycle.start !== undefined && cycle.end !== undefined ? [workLine(cycle, facts.claims)] : [];
  if (facts?.cycles !== undefined) {
    // the cycles to look in: this one and the closed ones that began before it, so a later cycle or a different open one never makes a goal look carried
    const earlier = facts.cycles.filter((c) => c.closed && c.name !== cycle.name && c.start !== undefined && cycle.start !== undefined && c.start < cycle.start);
    more.push(carriedThrough([...earlier, cycle], def, carried));
  }
  files[cyclePath(cycle)] = appended(
    own,
    reportOf(def, date, [
      { label: 'Goals done', ids: done, note: () => '' },
      { label: 'Goals carried', ids: carried, note: () => ` (to ${to})` },
      { label: 'Goals dropped', ids: dropped, note: (id) => ` (${reasonOf(answers, id).trim()})` },
    ], more),
  );
  return { files, closed, carried, dropped, ...(next === undefined ? {} : { next }) };
}

/** The keys of a goal epic that the deletion check of the pull request guards: a ticket carrying one may not be removed from accord/tickets/ together with a change to its text. */
const GUARDED_KEYS = ['approved_hash', 'verified', 'ac_hash'] as const;

/**
 * Each of the edited goal epics `edited` whose default-branch frontmatter carries `approved_hash`, `verified` or `ac_hash` (any value), with the first such key in that order, in ticket-number
 * order. A close leaves these in accord/tickets/ for the next archive: the check that guards a ticket with such a key compares its text before and after, so an epic edited and moved in the same
 * pull request would be refused there. Any value counts, which is a superset of what the check protects, so nothing it would refuse is ever moved edited.
 */
export function leftAtClose(def: RepoSnapshot, edited: readonly string[]): { id: string; key: string }[] {
  const out: { id: string; key: string }[] = [];
  for (const id of [...new Set(edited)].sort(cmpId)) {
    const fm = Object.hasOwn(def.tickets, id) ? (def.tickets[id].frontmatter as Record<string, unknown> | undefined) : undefined;
    const key = fm === undefined ? undefined : GUARDED_KEYS.find((k) => fm[k] !== undefined);
    if (key !== undefined) out.push({ id, key });
  }
  return out;
}
