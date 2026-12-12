// The ticket status `closed`: the schema accepts it, the legacy `archived` is read as closed, and every reader that decides by status alone
// treats a closed ticket like an archived or dropped one while the readers that also read records keep their behaviour.
import { describe, expect, it } from 'vitest';
import { dashboard, isClosedStatus, isTerminalStatus, lintSnapshot, loadSnapshot } from '../src/index.js';
import type { SnapshotInput } from '../src/index.js';
import { CONFIG, done, laneTicket, P } from '../../../test/helpers/lane.js';
import type { Files } from '../../../test/helpers/lane.js';

/** `file` with its `status:` line replaced by `status`. */
const withStatus = (file: string, status: string): string => file.replace(/^status: .*$/m, `status: ${status}`);
const asEpic = (file: string): string => file.replace(/^type: .*$/m, 'type: epic');
const input = (files: Files): SnapshotInput => ({ files: { 'accord/config.yml': CONFIG, ...files }, tree: [] });
const snap = (files: Files) => loadSnapshot(input(files));

describe('closed status: schema and lint (the status enum has five values)', () => {
  it('risk:regression a done story with status closed loads and lints with no finding about its status', () => {
    const files: Files = {};
    done(files, 'C-1');
    const open = snap(files);
    files[P('C-1')] = withStatus(files[P('C-1')], 'closed');
    const closed = snap(files);
    expect(closed.tickets['C-1'].frontmatter?.status).toBe('closed');
    const findings = lintSnapshot(closed).findings;
    expect(findings.filter((f) => f.pointer?.startsWith('/status'))).toEqual([]);
    // the same ticket saying open lints to the same reasons, so closed adds nothing at all
    expect(findings.map((f) => f.reason)).toEqual(lintSnapshot(open).findings.map((f) => f.reason));
  });

  it('risk:regression a ticket with the legacy status archived loads and lints with no finding, no warning either', () => {
    const files: Files = {};
    done(files, 'C-1');
    files[P('C-1')] = withStatus(files[P('C-1')], 'archived');
    const archived = snap(files);
    expect(archived.tickets['C-1'].frontmatter?.status).toBe('archived');
    expect(lintSnapshot(archived).findings.filter((f) => f.pointer?.startsWith('/status'))).toEqual([]);
    const open = snap({ [P('C-1')]: files[P('C-1')].replace('status: archived', 'status: open') });
    expect(lintSnapshot(archived).findings.map((f) => f.reason)).toEqual(lintSnapshot(open).findings.map((f) => f.reason));
  });
});

describe('closed status: the helpers', () => {
  it('risk:parsing isClosedStatus reads closed and the legacy archived as closed, nothing else', () => {
    expect(isClosedStatus('closed')).toBe(true);
    expect(isClosedStatus('archived')).toBe(true);
    for (const s of ['draft', 'open', 'dropped', undefined]) expect(isClosedStatus(s)).toBe(false);
  });

  it('risk:parsing isTerminalStatus adds dropped to the closed statuses', () => {
    for (const s of ['closed', 'archived', 'dropped']) expect(isTerminalStatus(s)).toBe(true);
    for (const s of ['draft', 'open', undefined]) expect(isTerminalStatus(s)).toBe(false);
  });
});

describe('closed status: the dashboard epics list', () => {
  it('risk:regression an open epic is listed and an epic with status closed or archived is left out', () => {
    const epic = (id: string, status: string) => asEpic(withStatus(laneTicket(id, { lane: '' }), status));
    const files: Files = { [P('E-OPEN')]: epic('E-OPEN', 'open'), [P('E-CLOSED')]: epic('E-CLOSED', 'closed'), [P('E-ARCH')]: epic('E-ARCH', 'archived') };
    const snapshot = snap(files);
    // a closed epic that failed the schema would leave the list for the wrong reason, so the status must have loaded
    expect(snapshot.tickets['E-CLOSED'].frontmatter?.status).toBe('closed');
    expect(dashboard(snapshot, 'me@example.test').epics.rows.map((r) => r.id)).toEqual(['E-OPEN']);
  });
});
