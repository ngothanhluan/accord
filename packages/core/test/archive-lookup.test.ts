// The one lookup for "is this id a ticket": live in accord/tickets/ or archived as a name accord/archive/<id>.md in the tree. Location in the archive means finished, so an archived id
// never reads as unknown and never blocks a dependant, and its content is never part of snapshot.tickets.
import { describe, expect, it } from 'vitest';
import { archivedIds, ARCHIVE_DIR, isArchivedId, isArchivePath, knownTicketId, lintSnapshot, loadSnapshot, statusRows } from '../src/index.js';
import type { SnapshotInput } from '../src/index.js';
import { CONFIG, laneTicket, P } from '../../../test/helpers/lane.js';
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
