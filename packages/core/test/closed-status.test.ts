// The ticket status `closed`: the schema accepts it, the legacy `archived` is read as closed, and every reader that decides by status alone
// treats a closed ticket like an archived or dropped one while the readers that also read records keep their behaviour.
import { describe, expect, it } from 'vitest';
import { afterMergeMismatches, dashboard, isClosedStatus, isOpenWork, isTerminalStatus, lintSnapshot, loadSnapshot, nextRows, ruleIndex, ruleLineHash, sessionLine, statusRows } from '../src/index.js';
import type { SnapshotInput } from '../src/index.js';
import { CONFIG, done, laneTicket, LANE_BODY, P, PLAN, ready } from '../../../test/helpers/lane.js';
import { templates } from '../src/generated/templates.js';
import { stableJson } from './helpers/fixture.js';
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

describe('closed status: readers where status alone decides', () => {
  it('risk:regression lifts: a closed or archived dependent adds no priority weight to its dependency, an open one does', () => {
    const order = (dependentStatus: string): string[] => {
      const files: Files = {};
      ready(files, 'A-1', { frontmatter: ['priority: low'] });
      ready(files, 'C-1', { frontmatter: ['priority: medium'] });
      files[P('B-1')] = withStatus(laneTicket('B-1', { frontmatter: ['priority: high', 'depends_on: ["A-1"]'] }), dependentStatus);
      return dashboard(snap(files), 'me@example.test').ready.rows.map((r) => r.id);
    };
    expect(order('open')).toEqual(['A-1', 'C-1']); // lifted from low to high by its open dependent
    expect(order('closed')).toEqual(['C-1', 'A-1']);
    expect(order('archived')).toEqual(['C-1', 'A-1']);
  });

  it('risk:regression statusRows: a closed row has no idleDays however old its last activity, an open one has', () => {
    const now = 1_000_000_000;
    const old = now - 400 * 86400;
    const files: Files = { [P('O-1')]: laneTicket('O-1'), [P('C-1')]: withStatus(laneTicket('C-1'), 'closed') };
    const rows = statusRows(loadSnapshot({ ...input(files), lastActivity: { 'O-1': old, 'C-1': old } }), now);
    expect(rows.find((r) => r.id === 'O-1')?.idleDays).toBe(400);
    expect(rows.find((r) => r.id === 'C-1')).not.toHaveProperty('idleDays');
  });

  it('risk:regression nextRows offers a ticket that passed Ready and never one with status closed', () => {
    const offered = (status: string): string[] => {
      const files: Files = {};
      ready(files, 'R-1', { frontmatter: [`status: ${status}`] });
      return nextRows(statusRows(snap(files))).map((r) => r.id);
    };
    expect(offered('open')).toEqual(['R-1']);
    expect(offered('closed')).toEqual([]);
  });

  it('risk:regression dependsDropped: a closed ticket naming a dropped ticket gets no finding, an open one still does', () => {
    const findingsFor = (status: string): string[] => {
      const files: Files = {
        [P('D-1')]: laneTicket('D-1', { frontmatter: ['status: dropped'], body: LANE_BODY + '\n## Dropped\nNot needed.\n' }),
        [P('A-1')]: laneTicket('A-1', { frontmatter: [`status: ${status}`, 'depends_on: ["D-1"]'] }),
      };
      return lintSnapshot(snap(files)).findings.filter((f) => f.reason.includes('is dropped')).map((f) => f.file);
    };
    expect(findingsFor('open')).toEqual([P('A-1')]);
    expect(findingsFor('closed')).toEqual([]);
  });
});

describe('closed status: readers kept as they are, each pinned', () => {
  const closedDone = (): Files => {
    const files: Files = {};
    done(files, 'C-1', { frontmatter: ['status: closed'] });
    return files;
  };

  it('risk:regression a closed ticket done on the default ref counts under done and is not open work', () => {
    const onRef: Files = { 'accord/config.yml': CONFIG };
    done(onRef, 'C-1');
    const checkout = { ...snap(closedDone()), defaultRef: { ref: 'refs/remotes/origin/main', snapshot: loadSnapshot({ files: onRef, tree: [] }) } };
    const d = dashboard(checkout, 'me@example.test');
    expect(d.summary.done).toBe(1);
    expect(d.yours.rows.concat(d.team.rows, d.ready.rows, d.upNext.rows, d.mergedWaiting.rows)).toEqual([]);
    expect(statusRows(checkout).filter(isOpenWork(checkout))).toEqual([]);
  });

  it('risk:regression a ticket whose working copy says closed while the default ref does not hold it done is still open work', () => {
    const onRef: Files = { 'accord/config.yml': CONFIG, [P('C-1')]: laneTicket('C-1') };
    const checkout = { ...snap(closedDone()), defaultRef: { ref: 'refs/remotes/origin/main', snapshot: loadSnapshot({ files: onRef, tree: [] }) } };
    const d = dashboard(checkout, 'me@example.test');
    expect(d.summary.done).toBe(0);
    expect(statusRows(checkout).filter(isOpenWork(checkout)).map((r) => r.id)).toEqual(['C-1']);
  });

  it('risk:regression sessionLine counts a closed lane row as a lane ticket and an archived one as none', () => {
    const line = (status: string) => sessionLine(statusRows(snap({ [P('C-1')]: withStatus(laneTicket('C-1'), status) })));
    expect(line('closed')).not.toContain('no lane tickets yet');
    expect(line('archived')).toContain('no lane tickets yet');
  });

  it('risk:regression afterMergeMismatches still lists a closed done ticket whose rule text changed after its merge and skips an archived one', () => {
    const rules = 'accord/product/business-rules.md';
    const v1 = '- T-9.r1 money: a refund keeps the rounding of the sale';
    const v2 = '- T-9.r1 money: a refund is rounded half up';
    const text = (line: string): string => `# Business rules\n\n${line}\n`;
    const mismatches = (status: string, now: string) => {
      const files: Files = { 'accord/config.yml': CONFIG, [rules]: text(v1) };
      done(files, 'T-1', { frontmatter: [`status: ${status}`] });
      files['accord/tickets/T-1/plan.md'] = PLAN + 'Respects rule T-9.r1.\n';
      const hash = ruleLineHash(ruleIndex(text(v1))[0]);
      files['accord/tickets/T-1/review.md'] = `Round record: 2\n\n## Round 1 head ${'a'.repeat(40)}\n\nNo findings\n\nDelivered: T-9.r1 ${hash}\n\nverdict: converged\n`;
      const base = loadSnapshot({ files, tree: Object.keys(files) });
      return afterMergeMismatches({ ...base, claimPins: { 'T-1': { pin: '0.32.0' } } }, text(now));
    };
    expect(mismatches('open', v2)).toEqual([{ id: 'T-1', rule: 'T-9.r1' }]);
    expect(mismatches('closed', v2)).toEqual([{ id: 'T-1', rule: 'T-9.r1' }]);
    expect(mismatches('closed', v1)).toEqual([]);
    expect(mismatches('archived', v2)).toEqual([]);
  });
});

describe('closed status: the status rows golden', () => {
  it('risk:regression the rows of a repository holding one closed done ticket match the golden', async () => {
    const files = closedOnly();
    const rows = statusRows(snap(files));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: 'C-1', status: 'closed', stage: 'done' });
    await expect(stableJson(rows)).toMatchFileSnapshot('./__golden__/closed.status.json');
  });
});

describe('closed status: the ticket templates name the five values', () => {
  const COMMENT = '# draft | open | closed | dropped (archived, an older value, is read as closed). Document lifecycle only; work status stays in the tracker';
  const statusLine = (name: keyof typeof templates): string => templates[name].split('\n').find((l) => l.startsWith('status:')) ?? '';

  it('risk:regression a ticket written from the build template carries the five-value status comment', () => {
    expect(statusLine('ticket-build.md')).toContain(COMMENT);
  });

  for (const name of ['epic.md', 'epic-lane.md', 'ticket-build.md', 'ticket-lane.md', 'ticket-lane-r.md', 'ticket-lane-s.md', 'ticket-maintain.md'] as const) {
    it(`risk:regression ${name} status line holds the five-value comment and not the old four-value list`, () => {
      expect(statusLine(name)).toContain(COMMENT);
      expect(statusLine(name)).not.toContain('draft | open | archived | dropped');
    });
  }
});

function closedOnly(): Files {
  const files: Files = {};
  done(files, 'C-1', { frontmatter: ['status: closed'] });
  return files;
}
