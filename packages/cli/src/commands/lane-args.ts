// The argument checks every workflow-layer command shares, so each refuses a bad task number or a
// non-lane ticket with the same words and exit 2.
import { isArchivedId, SAFE_ID } from '@accord-dev/accord-core';
import type { RepoSnapshot, Ticket } from '@accord-dev/accord-core';
import { archivedView, readArchived } from '../load/archive-facts.js';
import { UsageError } from '../load/fs.js';
import type { CommandContext } from '../run.js';

const TASK = /^[1-9][0-9]*$/;

/** A plan task number as the user typed it: a positive integer with no sign, point, or leading zero. */
export function taskNumber(arg: string): number {
  if (!TASK.test(arg)) throw new UsageError('not a task number: ' + arg);
  return Number(arg);
}

/** The ticket when the snapshot holds it; a UsageError otherwise. */
export function requireTicket(snapshot: RepoSnapshot, id: string): Ticket {
  // `Object.hasOwn`, never `in`: the id is caller-supplied.
  if (!Object.hasOwn(snapshot.tickets, id)) throw new UsageError('no ticket ' + id + ' in accord/tickets/');
  return snapshot.tickets[id];
}

/** A ticket found live or archived, and the snapshot a reader of that ticket reads it from. */
export interface FoundTicket {
  ticket: Ticket;
  /** The context's own snapshot for a live ticket; for an archived one that snapshot with the ticket and its records laid over it. */
  snapshot: RepoSnapshot;
  archived: boolean;
}

/**
 * The ticket `id` from the live tickets, else from accord/archive/ (its file and its folder, read once through readArchived); a UsageError naming both folders otherwise. Only the readers that name an
 * archived ticket call this; every other command keeps requireTicket and never opens the archive. An id that fails SAFE_ID is never turned into a path.
 */
export function requireTicketOrArchived(ctx: CommandContext, id: string): FoundTicket {
  if (Object.hasOwn(ctx.snapshot.tickets, id)) return { ticket: ctx.snapshot.tickets[id], snapshot: ctx.snapshot, archived: false };
  if (SAFE_ID.test(id) && isArchivedId(ctx.snapshot, id)) {
    const snapshot = archivedView(ctx.snapshot, readArchived(ctx.root, [id], { folders: true }));
    // The id has no live ticket, so the ticket the overlay holds under it is the archived one.
    if (Object.hasOwn(snapshot.tickets, id)) return { ticket: snapshot.tickets[id], snapshot, archived: true };
  }
  throw new UsageError('no ticket ' + id + ' in accord/tickets/ or accord/archive/');
}

/**
 * ST-LN-94 D-10: the refusal of a command that has nothing for a lane R ticket; `what` names what lane R lacks. Run before any work.
 */
export function refuseLaneR(ticket: Ticket, id: string, what: string): void {
  if (ticket.frontmatter?.lane === 'R') {
    throw new UsageError('lane R has no ' + what + ': a research ticket ends in a record under accord/research/; see accord gate done ' + id);
  }
}

/**
 * The ticket when it exists, its id is a valid ticket id, its frontmatter loaded, and it carries `lane:`; a UsageError otherwise.
 * T-04-12, review WR-03: a lane command builds paths under accord/tickets/<id>/ from the id, and a ticket file `accord/tickets/...md` loads under the key `..`;
 * the id is checked after the lookup, so an unknown id keeps its `no ticket` refusal.
 */
export function requireLaneTicket(ctx: CommandContext, id: string): Ticket {
  const ticket = requireTicket(ctx.snapshot, id);
  if (!SAFE_ID.test(id)) throw new UsageError('not a valid ticket id: ' + id);
  if (ticket.frontmatter === undefined) {
    throw new UsageError(ticket.file + ' has frontmatter errors; run accord lint');
  }
  if (ticket.frontmatter.lane === undefined) {
    throw new UsageError(ticket.file + ' has no lane:, and this command applies to lane tickets only');
  }
  return ticket;
}
