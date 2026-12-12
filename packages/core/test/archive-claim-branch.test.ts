// A claim branch names a ticket that now sits in accord/archive/: the branch reader that asks "is this id a ticket" answers with the shared lookup, so the id is read as known.
import { describe, expect, it } from 'vitest';
import { ARCHIVE_DIR, branchIdOf, knownTicketId, loadSnapshot } from '../src/index.js';
import { CONFIG, laneTicket, P } from '../../../test/helpers/lane.js';
import type { Files } from '../../../test/helpers/lane.js';

const snap = (files: Files, tree: string[]) => loadSnapshot({ files: { 'accord/config.yml': CONFIG, ...files }, tree });
const TEMPLATES = ['t/{id}', 'feat/{id}-{slug}'];

describe('a claim branch of an archived ticket', () => {
  it('risk:regression branchIdOf with knownTicketId reads the id of an archived ticket and, with a slug template, prefers it over a longer guess', () => {
    const snapshot = snap({}, [ARCHIVE_DIR + 'A-1.md']);
    const known = (id: string): boolean => knownTicketId(snapshot, id);
    expect(branchIdOf('t/A-1', TEMPLATES, known, snapshot.config)).toEqual({ id: 'A-1', ambiguous: false });
    expect(branchIdOf('feat/A-1-export-csv', TEMPLATES, known, snapshot.config)).toEqual({ id: 'A-1', ambiguous: false });
  });

  it('risk:regression an id that is in neither folder is still a guess, and a live ticket is still known', () => {
    const snapshot = snap({ [P('L-1')]: laneTicket('L-1') }, [ARCHIVE_DIR + 'A-1.md', P('L-1')]);
    const known = (id: string): boolean => knownTicketId(snapshot, id);
    expect(branchIdOf('t/Z-9', ['t/{id}'], known, snapshot.config)).toEqual({ id: 'Z-9', ambiguous: false });
    expect(known('Z-9')).toBe(false);
    expect(branchIdOf('feat/Z-9-export-csv', TEMPLATES, known, snapshot.config)?.ambiguous).toBe(true);
    expect(branchIdOf('t/L-1', ['t/{id}'], known, snapshot.config)).toEqual({ id: 'L-1', ambiguous: false });
  });
});
