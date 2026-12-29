// Which tickets of the default branch's snapshot `accord archive` moves into accord/archive/. Pure: the caller reads the snapshot and does the moving.
import { isDone } from '../status/stage.js';
import { cmpId } from '../status/dashboard.js';
import { isClosedStatus, isTerminalStatus } from '../status/closed.js';
import { proposalAnswers } from '../product/proposed.js';
import { ARCHIVE_DIR } from './lookup.js';
import type { RepoSnapshot } from '../model/snapshot.js';

/** What made a ticket a candidate: the finished status its file says, or `done` when its records say so under an open or draft status. */
export type ArchiveWhy = 'closed' | 'dropped' | 'archived' | 'done';

export interface ArchiveMove {
  id: string;
  why: ArchiveWhy;
}

export interface ArchiveHeld {
  id: string;
  reason: string;
}

/**
 * Whether ticket `id` of `def` is finished, and what says so: the status its file carries (dropped, the legacy archived, closed), or `done` when its records say so under an
 * open or draft status. An epic is never done by records. A ticket whose frontmatter did not load is not finished. `selectArchive` and the CI check of an archive move both ask it,
 * so a move is judged by the rule that chose it.
 */
export function finishedWhy(def: RepoSnapshot, id: string): ArchiveWhy | undefined {
  if (!Object.hasOwn(def.tickets, id)) return undefined;
  const fm = def.tickets[id].frontmatter;
  if (fm === undefined) return undefined;
  const status = fm.status;
  return status === 'dropped' ? 'dropped'
    : status === 'archived' ? 'archived'
    : isClosedStatus(status) ? 'closed'
    : fm.type !== 'epic' && isDone(def, id) ? 'done'
    : undefined;
}

/**
 * The tickets of `def` (the default branch as the host read it) that move, each with the reason, and the tickets held back with theirs, both in ticket-number order.
 * Location means finished: a draft or open ticket done by its records moves with the status its file says and no line is edited. An epic is never done by records, so
 * only its status selects it. A ticket is held, the first of these reasons naming it:
 * - its frontmatter did not load (`run accord lint`), or its archive file already exists in the tree (an archived ticket is never overwritten);
 * - the caller listed it in `stay` with a reason, for a fact only the host can read (a file name in its folder that the pull request check would read as another path);
 * - a proposal in its records is unanswered in the ledger, so knowledge is answered before it leaves the live folders (a ticket finished before proposals existed holds none and passes);
 * - it has a live parent epic that is not yet closed, archived or dropped: an epic and its finished children leave in the same commit, and an unfinished child stays and is not listed;
 * - it is dropped and an unfinished live ticket still names it in depends_on, because location means finished and moving it would silently unblock that ticket;
 * - it is closed, is no epic, its records do not say done and an unfinished live ticket still names it in depends_on: moving it would unblock that ticket although nothing was finished. An epic
 *   is left out because it is never done by records, so a hold would make the epic and the ticket that depends on it wait for each other.
 * The unfinished ticket that waits is one that is no candidate at all, or a closed one of the last kind that a waiting ticket names: the hold follows a chain of them to its end, so none is
 * unblocked by one that was put away unfinished. A candidate held for another reason is not waited for on its account. When the cycle-close pull request selects
 * from the state after its own edits, a goal epic it closed or dropped reads as closed or dropped here and moves with its finished children.
 */
export function selectArchive(def: RepoSnapshot, stay: ReadonlyMap<string, string> = new Map()): { move: ArchiveMove[]; held: ArchiveHeld[] } {
  const ids = Object.keys(def.tickets).sort(cmpId);
  const held: ArchiveHeld[] = [];
  const candidates = new Map<string, ArchiveWhy>();
  for (const id of ids) {
    if (def.tickets[id].frontmatter === undefined) {
      held.push({ id, reason: 'run accord lint' });
      continue;
    }
    const why = finishedWhy(def, id);
    if (why !== undefined) candidates.set(id, why);
  }
  const inArchive = new Set(def.tree);
  const unfinished = (id: string): boolean => candidates.get(id) === 'closed' && def.tickets[id].frontmatter?.type !== 'epic' && !isDone(def, id);
  // The tickets that are no candidate come first, so an open dependant is the one a line names. The list grows while it is walked, so a chain is followed to its end, and no id is added twice, so a cycle ends.
  const staying = ids.filter((id) => def.tickets[id].frontmatter !== undefined && !candidates.has(id));
  for (const id of staying) {
    for (const dep of def.tickets[id].frontmatter?.depends_on ?? []) if (unfinished(dep) && !staying.includes(dep)) staying.push(dep);
  }

  const move: ArchiveMove[] = [];
  for (const [id, why] of candidates) {
    const fm = def.tickets[id].frontmatter;
    const reason = ((): string | undefined => {
      if (inArchive.has(ARCHIVE_DIR + id + '.md')) return `${ARCHIVE_DIR}${id}.md already exists`;
      const stays = stay.get(id);
      if (stays !== undefined) return stays;
      const open = proposalAnswers(def, id).open[0];
      if (open !== undefined) return `accord/tickets/${id}/${open.from === 'verification' ? 'verification' : 'review'}.md: unanswered "${open.text}"`;
      const parent = fm?.parent;
      const epic = parent !== undefined && parent !== id && Object.hasOwn(def.tickets, parent) ? def.tickets[parent].frontmatter : undefined;
      if (parent !== undefined && epic !== undefined && !isTerminalStatus(epic.status)) return `its epic ${parent} is not closed or dropped`;
      if (why !== 'dropped' && !unfinished(id)) return undefined;
      const dependant = staying.find((other) => def.tickets[other].frontmatter?.depends_on?.includes(id) === true);
      if (dependant === undefined) return undefined;
      return why === 'dropped'
        ? `${id}: dropped, and ${dependant} still depends on it - re-plan ${dependant} first`
        : `closed, but its records do not say done, and ${dependant} still depends on it - finish its records, or reopen it`;
    })();
    if (reason === undefined) move.push({ id, why });
    else held.push({ id, reason });
  }
  return { move, held: held.sort((a, b) => cmpId(a.id, b.id)) };
}
