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
 * The tickets of `def` (the default branch as the host read it) that move, each with the reason, and the tickets held back with theirs, both in ticket-number order.
 * Location means finished: a draft or open ticket done by its records moves with the status its file says and no line is edited. An epic is never done by records, so
 * only its status selects it. A ticket is held, the first of these reasons naming it:
 * - its frontmatter did not load (`run accord lint`), or its archive file already exists in the tree (an archived ticket is never overwritten);
 * - a proposal in its records is unanswered in the ledger, so knowledge is answered before it leaves the live folders (a ticket finished before proposals existed holds none and passes);
 * - it has a live parent epic that is not yet closed, archived or dropped: an epic and its finished children leave in the same commit, and an unfinished child stays and is not listed;
 * - it is dropped and an unfinished live ticket still names it in depends_on, because location means finished and moving it would silently unblock that ticket.
 * The unfinished ticket is one that is no candidate at all: a candidate that stays held is finished and no longer waits on anything. When the cycle-close pull request selects
 * from the state after its own edits, a goal epic it closed or dropped reads as closed or dropped here and moves with its finished children.
 */
export function selectArchive(def: RepoSnapshot): { move: ArchiveMove[]; held: ArchiveHeld[] } {
  const ids = Object.keys(def.tickets).sort(cmpId);
  const held: ArchiveHeld[] = [];
  const candidates = new Map<string, ArchiveWhy>();
  for (const id of ids) {
    const fm = def.tickets[id].frontmatter;
    if (fm === undefined) {
      held.push({ id, reason: 'run accord lint' });
      continue;
    }
    const status = fm.status;
    const why: ArchiveWhy | undefined =
      status === 'dropped' ? 'dropped'
      : status === 'archived' ? 'archived'
      : isClosedStatus(status) ? 'closed'
      : fm.type !== 'epic' && isDone(def, id) ? 'done'
      : undefined;
    if (why !== undefined) candidates.set(id, why);
  }
  const inArchive = new Set(def.tree);
  const staying = ids.filter((id) => def.tickets[id].frontmatter !== undefined && !candidates.has(id));

  const move: ArchiveMove[] = [];
  for (const [id, why] of candidates) {
    const fm = def.tickets[id].frontmatter;
    const reason = ((): string | undefined => {
      if (inArchive.has(ARCHIVE_DIR + id + '.md')) return `${ARCHIVE_DIR}${id}.md already exists`;
      const open = proposalAnswers(def, id).open[0];
      if (open !== undefined) return `accord/tickets/${id}/${open.from === 'verification' ? 'verification' : 'review'}.md: unanswered "${open.text}"`;
      const parent = fm?.parent;
      const epic = parent !== undefined && parent !== id && Object.hasOwn(def.tickets, parent) ? def.tickets[parent].frontmatter : undefined;
      if (parent !== undefined && epic !== undefined && !isTerminalStatus(epic.status)) return `its epic ${parent} is not closed or dropped`;
      if (why === 'dropped') {
        const dependant = staying.find((other) => def.tickets[other].frontmatter?.depends_on?.includes(id) === true);
        if (dependant !== undefined) return `${id}: dropped, and ${dependant} still depends on it - re-plan ${dependant} first`;
      }
      return undefined;
    })();
    if (reason === undefined) move.push({ id, why });
    else held.push({ id, reason });
  }
  return { move, held: held.sort((a, b) => cmpId(a.id, b.id)) };
}
