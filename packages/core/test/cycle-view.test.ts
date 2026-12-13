// The current cycle as the dashboard shows it: which cycle is current, each goal with the progress of its stories, and the claimed work that serves no goal. Unplanned work is a list and never a finding.
// Pure: hand-built snapshots, no git, no clock (`now` is passed in seconds).
import { describe, expect, it } from 'vitest';
import { cycleView, currentCycle, dashboard, lintSnapshot, loadSnapshot, statusRows } from '../src/index.js';
import { building, CONFIG, done, ready } from '../../../test/helpers/lane.js';
import type { Files } from '../../../test/helpers/lane.js';
import type { RepoSnapshot } from '../src/index.js';

const VIEWER = 'v@x.io';
/** 2026-12-10 00:00:00 UTC, in seconds. */
const TODAY = Date.UTC(2026, 11, 10) / 1000;

/** An epic with a `## Done when` list line, as a goal of a cycle is. */
const epic = (id: string, doneWhen = '- users download a CSV', title = 'Export'): string =>
  ['---', `id: "${id}"`, `title: "${title}"`, 'type: epic', 'status: open', 'lane: S', '---', '', '## Understood', 'Export for everyone.', '', '## Done when', doneWhen, ''].join('\n');

const cycle = (name: string, goals: string[], start = '2026-12-07', end = '2026-12-18', body = ''): Files => ({
  [`accord/cycles/${name}.md`]: ['---', `name: ${name}`, `start: ${start}`, `end: ${end}`, `goals: [${goals.join(', ')}]`, '---', '', body].join('\n'),
});

/** E-1 with S-1 (done) and S-2 (claimed, in build), and the cycle w50 around TODAY with goal E-1. */
function base(extra: Files = {}): Files {
  const files: Files = { 'accord/config.yml': CONFIG, 'accord/tickets/E-1.md': epic('E-1') };
  done(files, 'S-1', { frontmatter: ['parent: E-1'] });
  building(files, 'S-2', { frontmatter: ['parent: E-1'] });
  return { ...files, ...cycle('w50', ['E-1']), ...extra };
}

const snap = (files: Files, claims: Record<string, string> = { 'S-2': 'a@x.io' }, tree: string[] = []): RepoSnapshot => loadSnapshot({ files, tree: [...Object.keys(files), ...tree], claims });

describe('currentCycle', () => {
  it('risk:complex-branching the current cycle is the open file whose days hold today; with two the earlier start wins, then the name; a closed or malformed file is skipped', () => {
    const files = { ...cycle('w49', ['E-1'], '2026-12-01', '2026-12-09'), ...cycle('w50', ['E-1'], '2026-12-07', '2026-12-18'), ...cycle('w50b', ['E-1'], '2026-12-07', '2026-12-31') };
    expect(currentCycle(snap(base(files)), TODAY)?.name).toBe('w50');
    expect(currentCycle(snap(base(cycle('a', ['E-1'], '2026-12-07', '2026-12-18'))), TODAY)?.name).toBe('a');
    // the inclusive first and last day
    expect(currentCycle(snap(base()), Date.UTC(2026, 11, 7) / 1000)?.name).toBe('w50');
    expect(currentCycle(snap(base()), Date.UTC(2026, 11, 18, 23, 59, 59) / 1000)?.name).toBe('w50');
    expect(currentCycle(snap(base()), Date.UTC(2026, 11, 19) / 1000)).toBeUndefined();
    expect(currentCycle(snap(base()), Date.UTC(2026, 11, 6, 23, 59, 59) / 1000)).toBeUndefined();
    // closed by a Report section
    const closed = base({ ...cycle('w50', ['E-1'], '2026-12-07', '2026-12-18', '## Report\nShipped.\n') });
    expect(currentCycle(snap(closed), TODAY)).toBeUndefined();
    // a file that does not read has no days
    const broken = base({ 'accord/cycles/w51.md': '---\nname: w51\nstart: nope\nend: 2026-12-18\ngoals: [E-1]\n---\n' });
    expect(currentCycle(snap({ ...broken, 'accord/cycles/w50.md': '' }), TODAY)).toBeUndefined();
  });
});

describe('cycleView', () => {
  it('risk:complex-branching a goal epic shows its title, its first Done when line without the list marker and the done and total of its stories', () => {
    const d = dashboard(snap(base()), VIEWER, TODAY);
    expect(d.cycle).toEqual({
      name: 'w50',
      start: '2026-12-07',
      end: '2026-12-18',
      goals: [{ id: 'E-1', title: 'Export', doneWhen: 'users download a CSV', done: 1, total: 2 }],
      unplanned: [],
    });
    // the same count as the EPICS block
    expect(d.epics.rows.find((r) => r.id === 'E-1')).toMatchObject({ done: 1, total: 2 });
  });

  it('risk:complex-branching a numbered Done when line loses its number, a comment line is passed over, and a dropped story is left out of both counts', () => {
    const files = base({ 'accord/tickets/E-1.md': epic('E-1', '<!-- say what done means -->\n1. first line\n2. second line') });
    ready(files, 'S-3', { frontmatter: ['parent: E-1', 'status: dropped'] });
    const goal = dashboard(snap(files), VIEWER, TODAY).cycle?.goals[0];
    expect(goal).toMatchObject({ doneWhen: 'first line', done: 1, total: 2 });
  });

  it('risk:complex-branching claimed open work with no parent, or a parent that is no goal, is unplanned; a story of a goal, an unclaimed draft and a finished ticket are not', () => {
    const files = base({ 'accord/tickets/X-1.md': epic('X-1') });
    building(files, 'B-4', { frontmatter: ['parent: X-1'] });
    building(files, 'A-3');
    ready(files, 'D-7');
    done(files, 'F-9');
    const s = snap(files, { 'S-2': 'a@x.io', 'B-4': 'a@x.io', 'A-3': 'b@x.io', 'F-9': 'a@x.io' });
    expect(dashboard(s, VIEWER, TODAY).cycle?.unplanned).toEqual(['A-3', 'B-4']);
  });

  it('risk:complex-branching a goal that exists only as accord/archive/E-9.md in the tree is archived with no counts, and no archive file is among the files read', () => {
    const files = base({ ...cycle('w50', ['E-1', 'E-9']) });
    const s = snap(files, { 'S-2': 'a@x.io' }, ['accord/archive/E-9.md']);
    const view = dashboard(s, VIEWER, TODAY).cycle;
    expect(view?.goals[1]).toEqual({ id: 'E-9', archived: true });
    expect(Object.keys(s.files).filter((f) => f.startsWith('accord/archive/'))).toEqual([]);
    expect(view?.goals[0]).toMatchObject({ id: 'E-1', total: 2 });
  });

  it('risk:regression a cycle that names no ticket and no archive file leaves that goal out, and the view is undefined with no current cycle', () => {
    const view = dashboard(snap(base({ ...cycle('w50', ['E-1', 'E-404']) })), VIEWER, TODAY).cycle;
    expect(view?.goals.map((g) => g.id)).toEqual(['E-1']);
    expect(cycleView(snap(base()), Date.UTC(2027, 0, 1) / 1000, snap(base()), [])).toBeUndefined();
  });
});

describe('the dashboard without a current cycle', () => {
  it('risk:regression no cycle file, today outside every cycle, a closed cycle or no clock each leave the dashboard with no cycle key and otherwise equal', () => {
    const plain = base();
    delete plain['accord/cycles/w50.md'];
    const without = dashboard(snap(plain), VIEWER, TODAY);
    expect('cycle' in without).toBe(false);
    const later = dashboard(snap(base()), VIEWER, Date.UTC(2027, 0, 1) / 1000);
    expect('cycle' in later).toBe(false);
    expect(later).toEqual(without);
    const closed = dashboard(snap(base(cycle('w50', ['E-1'], '2026-12-07', '2026-12-18', '## Report\nx\n'))), VIEWER, TODAY);
    expect('cycle' in closed).toBe(false);
    expect(closed).toEqual(without);
    expect('cycle' in dashboard(snap(base()), VIEWER)).toBe(false);
  });

  it('risk:regression a current cycle adds no finding and no gap: lint findings and the summary counts are the same with and without the cycle file', () => {
    const plain = base();
    delete plain['accord/cycles/w50.md'];
    const a = snap(base());
    const b = snap(plain);
    expect(lintSnapshot(a).findings).toEqual(lintSnapshot(b).findings);
    const { cycle, ...rest } = dashboard(a, VIEWER, TODAY);
    expect(cycle).toBeDefined();
    expect(rest).toEqual(dashboard(b, VIEWER, TODAY));
    expect(statusRows(a, TODAY)).toEqual(statusRows(b, TODAY));
  });
});
