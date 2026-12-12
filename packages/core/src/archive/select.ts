// Which tickets of the default branch's snapshot `accord archive` moves into accord/archive/. Pure: the caller reads the snapshot and does the moving.
import { isDone } from '../status/stage.js';
import { cmpId } from '../status/dashboard.js';
import { isClosedStatus } from '../status/closed.js';
import { proposalAnswers } from '../product/proposed.js';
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
 * The tickets of `def` (the default branch as the host read it) that move, each with the reason, and the candidates held back with theirs, both in ticket-number order.
 * Location means finished: a draft or open ticket done by its records moves with the status its file says and no line is edited. An epic is never done by records, so
 * only its status selects it.
 */
export function selectArchive(def: RepoSnapshot): { move: ArchiveMove[]; held: ArchiveHeld[] } {
  const move: ArchiveMove[] = [];
  const held: ArchiveHeld[] = [];
  for (const id of Object.keys(def.tickets).sort(cmpId)) {
    const fm = def.tickets[id].frontmatter;
    if (fm === undefined) continue;
    const status = fm.status;
    const why: ArchiveWhy | undefined =
      status === 'dropped' ? 'dropped'
      : status === 'archived' ? 'archived'
      : isClosedStatus(status) ? 'closed'
      : fm.type !== 'epic' && isDone(def, id) ? 'done'
      : undefined;
    if (why === undefined) continue;
    // knowledge is answered before it leaves the live folders: a proposal in the ticket's records that the ledger answers neither yes nor no holds the ticket. Tickets finished before
    // proposals existed hold none and pass.
    const open = proposalAnswers(def, id).open[0];
    if (open !== undefined) {
      held.push({ id, reason: `accord/tickets/${id}/${open.from === 'verification' ? 'verification' : 'review'}.md: unanswered "${open.text}"` });
      continue;
    }
    move.push({ id, why });
  }
  return { move, held };
}
