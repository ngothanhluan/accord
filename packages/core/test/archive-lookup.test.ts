// The one lookup for "is this id a ticket": live in accord/tickets/ or archived as a name accord/archive/<id>.md in the tree. Location in the archive means finished, so an archived id
// never reads as unknown and never blocks a dependant, and its content is never part of snapshot.tickets.
import { describe, expect, it } from 'vitest';
import { withheldTicketLine } from '../src/product/lines.js';
import { archivedIds, archivedTicket, ARCHIVE_DIR, epicBlock, isArchivedId, isArchivePath, knownTicketId, lintSnapshot, loadSnapshot, relatedIds, relatedParts, relatedText, similarTickets, statusRows, ticketFacts } from '../src/index.js';
import type { SnapshotInput } from '../src/index.js';
import { CONFIG, laneTicket, P, PLAN } from '../../../test/helpers/lane.js';
import type { Files } from '../../../test/helpers/lane.js';

const A = (id: string): string => ARCHIVE_DIR + id + '.md';
const snap = (files: Files, tree: string[]) => loadSnapshot({ files: { 'accord/config.yml': CONFIG, ...files }, tree } satisfies SnapshotInput);
const dependent = (deps: string[]): Files => ({ [P('B-2')]: laneTicket('B-2', { frontmatter: [`depends_on: [${deps.join(', ')}]`] }) });

describe('the archive lookup', () => {
  it('risk:parsing archivedIds reads accord/archive/<id>.md names from the tree only: a folder path, a deeper md and a non-md are not ids', () => {
    const tree = [A('A-1'), A('A-2'), ARCHIVE_DIR + 'A-3/evidence/x.md', ARCHIVE_DIR + 'A-4/notes.md', ARCHIVE_DIR + 'A-5.txt', 'accord/tickets/A-6.md', 'docs/accord/archive/A-7.md', ARCHIVE_DIR + '.md'];
    expect([...archivedIds(snap({}, tree))].sort()).toEqual(['A-1', 'A-2']);
  });

  it('risk:parsing an id with a live file is not in the archived set, and a live copy wins: knownTicketId is true for live and archived ids only', () => {
    const snapshot = snap({ [P('A-1')]: laneTicket('A-1'), [P('L-1')]: laneTicket('L-1') }, [A('A-1'), A('A-2'), P('A-1'), P('L-1')]);
    expect(isArchivedId(snapshot, 'A-1')).toBe(false);
    expect(isArchivedId(snapshot, 'A-2')).toBe(true);
    for (const id of ['A-1', 'A-2', 'L-1']) expect(knownTicketId(snapshot, id), id).toBe(true);
    for (const id of ['A-3', 'NOPE', '__proto__', 'constructor']) expect(knownTicketId(snapshot, id), id).toBe(false);
  });

  it('risk:parsing isArchivePath is the folder with its slash: a sibling that shares the prefix is not archived', () => {
    expect(isArchivePath(A('A-1'))).toBe(true);
    expect(isArchivePath(ARCHIVE_DIR + 'A-1/evidence/big.bin')).toBe(true);
    for (const p of ['accord/archive', 'accord/archived/A-1.md', 'accord/tickets/A-1.md', 'accord/archive.md']) expect(isArchivePath(p), p).toBe(false);
  });

  it('risk:regression the archived set is memoised per snapshot and never adds a ticket to snapshot.tickets', () => {
    const snapshot = snap({}, [A('A-1')]);
    expect(archivedIds(snapshot)).toBe(archivedIds(snapshot));
    expect(Object.keys(snapshot.tickets)).toEqual([]);
  });
});

describe('depends_on and an archived id', () => {
  const unknown = (files: Files, tree: string[]) => lintSnapshot(snap(files, tree)).findings.filter((f) => f.rule === 'lint.depends-unknown');

  it('risk:regression dependsUnknown gives no finding for an archived id and today\'s finding, word for word, for an id that is neither live nor archived', () => {
    expect(unknown(dependent(['A-1']), [A('A-1')])).toEqual([]);
    const found = unknown(dependent(['A-1', 'NOPE']), [A('A-1')]);
    expect(found.map((f) => [f.pointer, f.reason])).toEqual([['/depends_on/1', 'depends_on names "NOPE", which is not a ticket in accord/tickets/']]);
  });

  it('risk:regression an id named only by a folder under the archive is still unknown', () => {
    expect(unknown(dependent(['A-1']), [ARCHIVE_DIR + 'A-1/notes.md']).map((f) => f.pointer)).toEqual(['/depends_on/0']);
  });

  it('risk:regression statusRows: a row naming an archived id has blockedBy [] and one naming an unknown id still lists it', () => {
    const rows = statusRows(snap(dependent(['A-1', 'NOPE']), [A('A-1')]));
    expect(rows.find((r) => r.id === 'B-2')?.blockedBy).toEqual(['NOPE']);
    expect(statusRows(snap(dependent(['A-1']), [A('A-1')])).find((r) => r.id === 'B-2')?.blockedBy).toEqual([]);
  });

  it('risk:regression a live ticket that is not done still blocks, and an archived status never decides: location does', () => {
    const files: Files = { ...dependent(['L-1']), [P('L-1')]: laneTicket('L-1') };
    expect(statusRows(snap(files, [])).find((r) => r.id === 'B-2')?.blockedBy).toEqual(['L-1']);
  });
});

// A story whose parent epic is archived: the epic's text reaches core only through input.archive, mounted as snapshot.archive and never as a ticket.
const epicText = (id: string, o: { vetoes?: string[]; decisions?: string[] } = {}): string => {
  const body = ['## Intent', 'Group the checkout stories.', '', '## Vetoes', ...(o.vetoes ?? []), '', '## Decisions', ...(o.decisions ?? []), '', '## Corrections', ''].join('\n');
  return laneTicket(id, { lane: 'L', body }).replace('type: story', 'type: epic').replace('title: "Export"', 'title: "Checkout epic"');
};
const story = (id: string, parent: string): string => laneTicket(id, { frontmatter: [`parent: "${parent}"`] });
const withArchive = (files: Files, archive: Record<string, string>, tree: string[]) => loadSnapshot({ files: { 'accord/config.yml': CONFIG, ...files }, tree, archive } satisfies SnapshotInput);

describe('an archived parent epic', () => {
  it('risk:parsing loadSnapshot mounts input.archive as snapshot.archive with the archive path and adds no ticket', () => {
    const snapshot = withArchive({}, { [A('E-1')]: epicText('E-1') }, [A('E-1')]);
    expect(snapshot.archive?.tickets['E-1']?.file).toBe(A('E-1'));
    expect(archivedTicket(snapshot, 'E-1')?.frontmatter?.type).toBe('epic');
    expect(Object.keys(snapshot.tickets)).toEqual([]);
    expect(archivedTicket(snapshot, 'NOPE')).toBeUndefined();
    expect(archivedTicket(snap({}, [A('E-1')]), 'E-1')).toBeUndefined();
  });

  it('risk:regression epicBlock for a story whose parent is only archived prints the epic block built from the archived file', () => {
    const files = { [P('S-3')]: story('S-3', 'E-1') };
    const snapshot = withArchive(files, { [A('E-1')]: epicText('E-1', { vetoes: ['- No new dependency.'], decisions: ['- D-01 One cart — "one cart per user"'] }) }, [A('E-1'), P('S-3')]);
    expect(epicBlock(snapshot, 'S-3')).toBe(
      ['## Epic E-1 "Checkout epic"', '### Vetoes', '- No new dependency.', '### Decisions', '- D-01 One cart — "one cart per user"', '### Epic lessons', '(none)'].join('\n'),
    );
  });
});

describe('the archive mount keeps every record\'s path', () => {
  const VERIFICATION = ['---', 'ticket: "E-1"', 'commit: "abcdef1"', 'reviewed_on: "2026-12-01"', '---', '', '## @ac-1 cart', 'Result: pass', 'Evidence: ran it', ''].join('\n');
  const LEDGER = '## Tasks\n- task 1 done abcdef1\n';

  it('risk:parsing the verification and the work record of an archived ticket keep their accord/archive/ path and no key of the live maps names it', () => {
    const archive = { [A('E-1')]: epicText('E-1'), [ARCHIVE_DIR + 'E-1/verification.md']: VERIFICATION, [ARCHIVE_DIR + 'E-1/ledger.md']: LEDGER, [ARCHIVE_DIR + 'E-1/plan.md']: PLAN };
    const snapshot = withArchive({}, archive, Object.keys(archive));
    expect(snapshot.archive?.verifications['E-1']?.file).toBe(ARCHIVE_DIR + 'E-1/verification.md');
    expect(snapshot.archive?.work?.['E-1']?.ledger?.file).toBe(ARCHIVE_DIR + 'E-1/ledger.md');
    expect(snapshot.archive?.work?.['E-1']?.plan?.file).toBe(ARCHIVE_DIR + 'E-1/plan.md');
    expect(snapshot.archive?.tree.every((p) => p.startsWith(ARCHIVE_DIR))).toBe(true);
    for (const live of [snapshot.files, snapshot.tickets, snapshot.verifications, snapshot.work ?? {}]) {
      expect(Object.keys(live).filter((k) => k.startsWith(ARCHIVE_DIR) || k.includes('E-1'))).toEqual([]);
    }
    expect(snapshot.errors).toEqual([]);
  });

  it('risk:parsing a finding about an archived file names the archive path, never accord/tickets/', () => {
    const archive = { [A('B-1')]: 'no frontmatter at all\n', [ARCHIVE_DIR + 'B-2/verification.md']: VERIFICATION };
    const found = withArchive({}, archive, Object.keys(archive)).archive?.errors ?? [];
    expect(found.length).toBeGreaterThan(0);
    for (const f of found) {
      expect(f.file.startsWith(ARCHIVE_DIR), f.file).toBe(true);
      expect(f.reason).not.toContain('accord/tickets/');
    }
    // no file outside accord/archive/ is read
    expect(withArchive({}, { 'accord/tickets/X-1.md': epicText('X-1') }, []).archive?.tickets).toEqual({});
  });

  it('risk:regression epicBlock over an archived parent withholds a line the line check refuses, naming the archive path', () => {
    const text = epicText('E-1', { vetoes: ['- No new dependency.'], decisions: ['- D-01 One cart \u202e hidden'] });
    const line = text.split('\n').findIndex((l) => l.includes('\u202e')) + 1;
    const snapshot = withArchive({ [P('S-3')]: story('S-3', 'E-1') }, { [A('E-1')]: text }, [A('E-1'), P('S-3')]);
    const block = epicBlock(snapshot, 'S-3') ?? '';
    expect(block).toContain(withheldTicketLine(A('E-1'), line));
    expect(block).toContain('accord/archive/E-1.md');
    expect(block).not.toContain('hidden');
  });

  it('risk:regression a live copy of the parent wins over the archived one', () => {
    const files = { [P('S-3')]: story('S-3', 'E-1'), [P('E-1')]: epicText('E-1', { vetoes: ['- Live veto.'] }) };
    const snapshot = withArchive(files, { [A('E-1')]: epicText('E-1', { vetoes: ['- Archived veto.'] }) }, [P('E-1'), P('S-3')]);
    expect(epicBlock(snapshot, 'S-3')).toContain('- Live veto.');
    expect(epicBlock(snapshot, 'S-3')).not.toContain('Archived veto');
  });
});

// Finished tickets still guard new work: the duplicate check and the related suggestions read the archived tickets the host handed over as snapshot.archive.
const titled = (id: string, title: string, o: { vetoes?: string[]; decisions?: string[]; intent?: string } = {}): string =>
  laneTicket(id, {
    body: ['## Intent', o.intent ?? 'Owners can export their invoices as CSV.', '', '## Vetoes', ...(o.vetoes ?? []), '', '## Decisions', ...(o.decisions ?? []), '', '## Corrections', ''].join('\n'),
  }).replace('title: "Export"', 'title: "' + title + '"');

describe('archived tickets in the duplicate check and the related suggestions', () => {
  const archived = (id: string, text: string) => ({ archive: { [A(id)]: text }, tree: [A(id)] });

  it('risk:regression ticketFacts lists an archived ticket as archived, and a live ticket of the same id wins', () => {
    const files = { [P('B-2')]: titled('B-2', 'Live two') };
    const only = loadSnapshot({ files: { 'accord/config.yml': CONFIG, ...files }, ...archived('A-1', titled('A-1', 'Export invoices to CSV')) });
    expect(ticketFacts(only).map((f) => [f.id, f.status])).toEqual([['A-1', 'archived'], ['B-2', 'open']]);
    const both = loadSnapshot({ files: { 'accord/config.yml': CONFIG, ...files, [P('A-1')]: titled('A-1', 'Live copy') }, archive: { [A('A-1')]: titled('A-1', 'Archived copy') }, tree: [A('A-1'), P('A-1')] });
    expect(ticketFacts(both).find((f) => f.id === 'A-1')).toMatchObject({ title: 'Live copy', status: 'open' });
  });

  it('risk:regression the duplicate check finds an archived ticket that shares words with the request', () => {
    const snapshot = loadSnapshot({ files: { 'accord/config.yml': CONFIG }, ...archived('A-1', titled('A-1', 'Export invoices to CSV')) });
    expect(similarTickets('Export invoices as CSV', ticketFacts(snapshot)).map((t) => [t.id, t.status])).toEqual([['A-1', 'archived']]);
  });

  it('risk:regression relatedIds of a live ticket lists an archived ticket with shared words, and relatedText prints its Vetoes and Decisions as archived', () => {
    const files = { [P('B-2')]: titled('B-2', 'Export invoices as CSV') };
    const text = titled('A-1', 'Export invoices to CSV', { vetoes: ['- No semicolons.'], decisions: ['- D-01 Comma delimiter - "commas only"'] });
    const snapshot = loadSnapshot({ files: { 'accord/config.yml': CONFIG, ...files }, ...archived('A-1', text), tree: [A('A-1'), P('B-2')] });
    expect(relatedIds(snapshot, 'B-2')).toEqual(['A-1']);
    const printed = relatedText(snapshot, 'B-2') ?? '';
    expect(printed).toContain(['## A-1 "Export invoices to CSV" (archived)', '### Vetoes', '- No semicolons.', '### Decisions', '- D-01 Comma delimiter - "commas only"'].join('\n'));
  });

  it('risk:regression an archived id is a ticket of relatedParts and its own related list is built', () => {
    const files = { [P('B-2')]: titled('B-2', 'Export invoices as CSV') };
    const snapshot = loadSnapshot({ files: { 'accord/config.yml': CONFIG, ...files }, ...archived('A-1', titled('A-1', 'Export invoices to CSV')), tree: [A('A-1'), P('B-2')] });
    expect(relatedParts(snapshot, 'A-1')?.lines.join('\n')).toContain('## B-2 "Export invoices as CSV" (open)');
    expect(relatedParts(snapshot, 'NOPE')).toBeUndefined();
  });

  it('risk:security a hostile line of an archived ticket is withheld naming the archive path, and a control character in its title prints as a space', () => {
    const text = titled('A-1', 'Export invoices to\u001b[31m CSV', { vetoes: ['- hidden \u202e text'] });
    const files = { [P('B-2')]: titled('B-2', 'Export invoices as CSV') };
    const snapshot = loadSnapshot({ files: { 'accord/config.yml': CONFIG, ...files }, ...archived('A-1', text), tree: [A('A-1'), P('B-2')] });
    const printed = relatedText(snapshot, 'B-2') ?? '';
    expect(printed).toContain('accord/archive/A-1.md');
    expect(printed).not.toContain('hidden');
    expect(printed).toContain('## A-1 "Export invoices to [31m CSV" (archived)');
  });
});
