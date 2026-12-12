// Closing a cycle as edits: the owner answers each goal of the cycle done, and what has to change in the repository is worked out here as new file texts. Pure: the host reads the texts
// of the files that change (CloseAnswers.texts) and writes the result. A ticket carries no cycle key and the cycle file lists no ticket, so only goal epics and cycle files are ever edited.
import { SAFE_ID } from '../audit/hygiene.js';
import { isArchivedId } from '../archive/lookup.js';
import type { RepoSnapshot } from '../model/snapshot.js';
import { isClosedStatus } from '../status/closed.js';
import { setFrontmatterKey } from '../write/frontmatter.js';
import { CYCLE_DIR, shown } from './spec.js';
import type { CycleFile } from './spec.js';

const TICKETS = 'accord/tickets/';

/** One answer for each goal of the cycle: the ids done, the ids carried to the next cycle and, per id, the one-line reason a goal is dropped. */
export interface CloseAnswers {
  done: string[];
  carry: string[];
  drop: Record<string, string>;
  /** The cycle the carried goals go to. */
  next?: { name: string; start?: string; end?: string; text?: string };
  /** The text on the default branch of each file an edit changes, keyed by repo-relative path: a goal epic and, when it is not in the snapshot, the cycle file. */
  texts?: Record<string, string>;
}

export interface CloseResult {
  /** The new text of each changed file, keyed by repo-relative path. A goal that needs no edit has no entry. */
  files: Record<string, string>;
  /** The goals this close set to closed, in the cycle's order. */
  closed: string[];
  carried: string[];
  dropped: string[];
  next?: { path: string; isNew: boolean };
}

const cyclePath = (cycle: CycleFile): string => CYCLE_DIR + cycle.name + '.md';
const epicPath = (id: string): string => TICKETS + id + '.md';

/** Every reason the answers cannot be applied to this cycle, each naming the goal and the fix; none when closeEdits may run. */
export function closeProblems(def: RepoSnapshot, cycle: CycleFile, answers: CloseAnswers): string[] {
  const problems: string[] = [];
  if (cycle.closed) problems.push(`the cycle ${shown(cycle.name)} is already closed: its file has a ## Report`);
  const given = [...answers.done, ...Object.keys(answers.drop)];
  const seen = new Set<string>();
  const twice = new Set<string>();
  for (const id of [...given, ...answers.carry]) (seen.has(id) ? twice : seen).add(id);
  const goals = new Set(cycle.goals);
  for (const id of seen) {
    if (!SAFE_ID.test(id)) problems.push(`${shown(id)} is not a safe ticket id; name a goal of the cycle by its id`);
    else if (!goals.has(id)) problems.push(`${id} is no goal of the cycle ${shown(cycle.name)}; its goals are ${cycle.goals.join(', ')}`);
    else if (twice.has(id)) problems.push(`${id} is answered twice; answer each goal once`);
  }
  for (const id of cycle.goals) {
    if (!seen.has(id)) problems.push(`${id} has no answer; answer it done, carry or drop`);
  }
  for (const id of answers.done) {
    if (goals.has(id) && !Object.hasOwn(def.tickets, id) && !isArchivedId(def, id)) problems.push(`${id} has no ticket on the default branch, so it cannot be closed`);
  }
  return problems;
}

/** A goal as the report names it: its id and, when the ticket is live, its title as one escaped, quoted line. */
const named = (def: RepoSnapshot, id: string): string => {
  const title = Object.hasOwn(def.tickets, id) ? def.tickets[id].frontmatter?.title : undefined;
  return title === undefined || title === '' ? id : `${id} ${shown(title)}`;
};

/** The report section appended to the closed cycle's file: the day, then each answer group on one line, `none` when a group is empty. */
function reportOf(def: RepoSnapshot, date: string, groups: { label: string; ids: string[]; note: (id: string) => string }[]): string {
  const rows = groups.map(({ label, ids, note }) => `- ${label}: ${ids.length === 0 ? 'none' : ids.map((id) => named(def, id) + note(id)).join(', ')}`);
  return ['## Report', '', `Closed on ${date} by accord cycle close.`, '', ...rows, ''].join('\n');
}

/** `text` with `section` after one blank line, in the line ending the file already uses. */
function appended(text: string, section: string): string {
  const crlf = text.includes('\r\n');
  const out = text.trimEnd() + '\n\n' + section;
  return crlf ? out.replace(/\r?\n/g, '\r\n') : out;
}

/**
 * The edits that close `cycle` once `closeProblems` names none: each goal answered done gets `status: closed` through setFrontmatterKey (a goal already closed on the default branch is left
 * as it is), and the cycle file gets its `## Report` at its end. `date` is the UTC close day as `YYYY-MM-DD`. A goal epic's default-branch text comes from `answers.texts`.
 */
export function closeEdits(def: RepoSnapshot, cycle: CycleFile, answers: CloseAnswers, date: string): CloseResult {
  const problems = closeProblems(def, cycle, answers);
  if (problems.length > 0) throw new Error('closeEdits: ' + problems.join('; '));
  const files: Record<string, string> = {};
  const inOrder = (ids: readonly string[]): string[] => cycle.goals.filter((id) => ids.includes(id));
  const done = inOrder(answers.done);
  const closed: string[] = [];
  for (const id of done) {
    if (!Object.hasOwn(def.tickets, id) || isClosedStatus(def.tickets[id].frontmatter?.status)) continue;
    const text = answers.texts?.[epicPath(id)];
    if (text === undefined) throw new Error(`closeEdits: no text of ${epicPath(id)} was given`);
    files[epicPath(id)] = setFrontmatterKey(text, 'status', 'closed');
    closed.push(id);
  }
  const own = answers.texts?.[cyclePath(cycle)] ?? def.files[cyclePath(cycle)];
  if (own === undefined) throw new Error(`closeEdits: no text of ${cyclePath(cycle)} was given`);
  files[cyclePath(cycle)] = appended(
    own,
    reportOf(def, date, [
      { label: 'Goals done', ids: done, note: () => '' },
      { label: 'Goals carried', ids: [], note: () => '' },
      { label: 'Goals dropped', ids: [], note: () => '' },
    ]),
  );
  return { files, closed, carried: [], dropped: [] };
}
