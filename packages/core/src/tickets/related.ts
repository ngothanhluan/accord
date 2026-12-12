// ST-LN-22 D-09: what the scout at intent and the critic at approach are given about the tickets related to one ticket: the
// Vetoes and Decisions those tickets hold. Built here, by the CLI's `accord related <id>`, so no skill sends an agent to
// open other tickets. Pure: no node import, no filesystem; the CLI hands it the snapshot it loaded (working tree plus default branch).
import { archivedTicket } from '../archive/lookup.js';
import { headingKey } from '../load/sections.js';
import type { RepoSnapshot, Ticket } from '../model/snapshot.js';
import { glossaryBlock, rulesBlock } from '../product/assemble.js';
import type { ProductRead, RelatedParts } from '../product/assemble.js';
import { CONVENTIONS_FILE, printable, ticketLines } from '../product/lines.js';
import { rejectedLines } from '../product/rejected.js';
import { BUSINESS_RULES_FILE } from '../product/rules.js';
import { similarTickets, ticketFacts } from './similar.js';

/** The sections of a related ticket that are printed, in this order. */
const SECTIONS = ['Vetoes', 'Decisions'];

/**
 * The ticket as the working tree holds it, else as the default branch does (the choice `ticketFacts` makes: a copy that fails the schema
 * gives way to one that passes), else the archived one the host handed over. A ticket that fails the schema everywhere is still returned, so the caller can tell it from no ticket.
 */
function copyOf(snapshot: RepoSnapshot, id: string): Ticket | undefined {
  const onDefault = snapshot.defaultRef?.snapshot.tickets;
  const copies = [snapshot.tickets, onDefault ?? {}].filter((tickets) => Object.hasOwn(tickets, id)).map((tickets) => tickets[id]);
  return copies.find((t) => t.frontmatter !== undefined) ?? copies[0] ?? archivedTicket(snapshot, id);
}

/**
 * The ids of the tickets related to `id`, at most `limit`: first the ids its `related:` list names that are tickets of the working tree, the
 * default branch or the archive, in the order written, then the tickets the similarity search finds for its title and Intent, best first, with the
 * ticket itself and the ids already listed left out. A ticket that fails the schema has no status to print and is never listed. An id that
 * is no ticket gives an empty list.
 */
export function relatedIds(snapshot: RepoSnapshot, id: string, limit = 5): string[] {
  const own = copyOf(snapshot, id);
  if (own === undefined) return [];
  const facts = ticketFacts(snapshot);
  const known = new Set(facts.map((f) => f.id));
  const ids: string[] = [];
  for (const rid of own.frontmatter?.related ?? []) if (rid !== id && known.has(rid) && !ids.includes(rid)) ids.push(rid);
  const self = facts.find((f) => f.id === id);
  if (self !== undefined) {
    // the search is asked for every ticket: the ticket itself and the linked ones are dropped below, before the cut
    for (const hit of similarTickets([self.title, ...self.text].join('\n'), facts, facts.length)) {
      if (hit.id !== id && !ids.includes(hit.id)) ids.push(hit.id);
    }
  }
  return ids.slice(0, limit);
}

/**
 * The non-blank lines of one section of `ticket`, closed comments removed and each line as written; `(none)` when there are none. Phase 08.8 D-05: every line passes the line check of
 * product/lines.ts at TICKET_MAX_LINE first, and a refused line, or one that opens a comment that never closes, prints `withheldTicketLine(ticket.file, <its line>)` in its place.
 */
function sectionLines(ticket: Ticket, name: string): string[] {
  const section = ticket.sections.find((s) => headingKey(s.heading) === headingKey(name));
  const lines = section === undefined ? [] : ticketLines(section.lines, ticket.file);
  return lines.length === 0 ? ['(none)'] : lines;
}

/**
 * What `relatedText` and the related block of `productBlocks` share: the lines under `# Related tickets of <id>`, one block `## <id> "<title>" (<status>)` per related
 * ticket with a blank line between two, or `(none)`. undefined when `id` is no ticket of the snapshot. Phase 08.8 D-05: the Vetoes and Decisions lines are checked (`sectionLines`) and a title has its
 * control, format and separator characters replaced by spaces, so a hostile line of a related ticket reaches no subagent's brief.
 */
export function relatedParts(snapshot: RepoSnapshot, id: string): RelatedParts | undefined {
  if (copyOf(snapshot, id) === undefined) return undefined;
  const lines: string[] = [];
  const ids = relatedIds(snapshot, id);
  if (ids.length === 0) lines.push('(none)');
  ids.forEach((rid, k) => {
    const ticket = copyOf(snapshot, rid) as Ticket;
    const fm = ticket.frontmatter as NonNullable<Ticket['frontmatter']>;
    if (k > 0) lines.push('');
    // Location in the archive means finished, so an archived ticket prints `archived` whatever status its file says.
    const status = ticket === archivedTicket(snapshot, rid) ? 'archived' : fm.status;
    lines.push(`## ${rid} "${printable(fm.title)}" (${status})`);
    for (const name of SECTIONS) lines.push(`### ${name}`, ...sectionLines(ticket, name));
  });
  return { id, lines };
}

/** The glossary and the business rules a ticket claimed at or after the release that delivers them is given beside its related tickets; a ticket claimed earlier gets neither, and its text is the one it always had. */
export interface RelatedProduct {
  glossary?: ProductRead;
  rules?: ProductRead;
}

/** The conventions as a read that names its file, so a withheld line says which file it came from. */
function conventionsRead(conventions: string | ProductRead | undefined): ProductRead {
  if (conventions === undefined) return { kind: 'absent', copy: 'working', file: CONVENTIONS_FILE };
  if (typeof conventions === 'string') return { kind: 'text', copy: 'working', text: conventions, file: CONVENTIONS_FILE };
  return { ...conventions, file: conventions.file ?? CONVENTIONS_FILE };
}

/**
 * The text `accord related <id>` prints: `# Related tickets of <id>`, then for each of `relatedIds` a block `## <id> "<title>" (<status>)` with
 * its `### Vetoes` and `### Decisions` lines as written (each checked), or `(none)` under the header when nothing is related, then `## Rejected` with every
 * `Rejected:` line of `conventions` (the text of accord/product/conventions.md, or what the CLI read of it; absent when there is no file)
 * as written, or `(none)`. undefined when `id` is no ticket of the snapshot.
 * With `product` the glossary block and the business rules block follow the related tickets, and the Rejected lines of business-rules.md follow those of conventions.md; without it the text is the
 * one a ticket claimed before the business rules were delivered gets, byte for byte. The rules block holds the rule index only, never a Rejected line or a retired rule (rulesBlock).
 */
export function relatedText(snapshot: RepoSnapshot, id: string, conventions?: string | ProductRead, product: RelatedProduct = {}): string | undefined {
  const parts = relatedParts(snapshot, id);
  if (parts === undefined) return undefined;
  const blocks = [...(product.glossary === undefined ? [] : [glossaryBlock(product.glossary)]), ...(product.rules === undefined ? [] : [rulesBlock(product.rules, 'main-session')])];
  const rejected = rejectedLines(product.rules === undefined ? conventions : [conventionsRead(conventions), { ...product.rules, file: product.rules.file ?? BUSINESS_RULES_FILE }]);
  return [`# Related tickets of ${id}`, '', ...parts.lines, '', ...blocks.flatMap((block) => [block, '']), '## Rejected', ...(rejected.length === 0 ? ['(none)'] : rejected)].join('\n') + '\n';
}

export { rejectedLines };
