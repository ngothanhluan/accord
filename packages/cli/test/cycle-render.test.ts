// The CYCLE block of `accord dashboard` and the cycle line of `accord status`: a current cycle shows its goals and the unplanned work; with no current cycle both outputs are as they were.
import { describe, expect, it } from 'vitest';
import { dashboard, loadSnapshot } from '@accord-dev/accord-core';
import type { CycleView, Dashboard } from '@accord-dev/accord-core';
import { building, CONFIG, done } from '../../../test/helpers/lane.js';
import type { Files } from '../../../test/helpers/lane.js';
import { renderDashboard } from '../src/render/dashboard.js';
import { cleanup, commitAll, gitRun, makeLaneRepo, run, writeFiles } from './helpers/repo.js';

/** 2026-12-10, in seconds. */
const TODAY = Date.UTC(2026, 11, 10) / 1000;

const epic = (id: string, doneWhen: string): string =>
  ['---', `id: "${id}"`, 'title: "Export"', 'type: epic', 'status: open', 'lane: S', '---', '', '## Understood', 'Export for everyone.', '', '## Done when', doneWhen, ''].join('\n');

const CYCLE = ['---', 'name: w50', 'start: 2026-12-07', 'end: 2026-12-18', 'goals: [E-1]', '---', ''].join('\n');

/** E-1 with S-1 done and S-2 claimed in build, and the cycle w50 around TODAY with goal E-1; `withCycle` false leaves the cycle file out. */
function board(withCycle: boolean): Dashboard {
  const files: Files = { 'accord/config.yml': CONFIG, 'accord/tickets/E-1.md': epic('E-1', '- users download a CSV') };
  done(files, 'S-1', { frontmatter: ['parent: E-1'] });
  building(files, 'S-2', { frontmatter: ['parent: E-1'] });
  if (withCycle) files['accord/cycles/w50.md'] = CYCLE;
  return dashboard(loadSnapshot({ files, tree: Object.keys(files), claims: { 'S-2': 'a@x.io' } }), 'v@x.io', TODAY);
}

describe('the CYCLE block of accord dashboard', () => {
  it('risk:regression a current cycle prints CYCLE after the EPICS block with a row per goal and the line unplanned in work: none', () => {
    const text = renderDashboard(board(true));
    const lines = text.split('\n');
    const head = lines.findIndex((l) => l === 'CYCLE w50 (2026-12-07 to 2026-12-18)');
    expect(head).toBeGreaterThan(lines.indexOf('EPICS'));
    expect(lines[head + 2]).toMatch(/^ {2}E-1 +Export +users download a CSV +1\/2 done$/);
    expect(lines[head + 3]).toBe('  unplanned in work: none');
    expect(lines.slice(head + 4)[0]).toBe('');
  });

  it('risk:regression with no current cycle the text is byte-identical to the dashboard without the cycle file', () => {
    const text = renderDashboard(board(false));
    expect(text).not.toContain('CYCLE');
    expect(text).toBe(renderDashboard({ ...board(true), cycle: undefined }));
  });

  it('risk:security a control or bidi character in a title or a Done when line is printed as a space, and an archived goal shows archived with no count', () => {
    const cycle: CycleView = {
      name: 'w50',
      start: '2026-12-07',
      end: '2026-12-18',
      goals: [
        { id: 'E-1', title: 'Ex\u001b[31mport‮', doneWhen: 'users download', done: 1, total: 2 },
        { id: 'E-9', archived: true },
      ],
      unplanned: ['A-3', 'B-4'],
    };
    const text = renderDashboard({ ...board(false), cycle });
    for (const ch of text) {
      const cp = ch.codePointAt(0) as number;
      if (cp !== 0x0a) expect(cp).toBeGreaterThanOrEqual(0x20);
      expect([0x1b, 0x202e, 0x2028]).not.toContain(cp);
    }
    expect(text).toContain('Ex [31mport');
    expect(text).toContain('users download');
    expect(text).toMatch(/E-9 +- +- +archived\n/);
    expect(text).toContain('  unplanned in work: A-3, B-4\n');
  });
});

/** The UTC day `offset` days from now, as a cycle file writes it. */
const day = (offset: number): string => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

describe('the cycle line of accord status', () => {
  /** A sandbox with goal E-1 (story S-2 claimed under it), a claimed A-3 with no parent, a claimed B-4 under X-1 (no goal), and the cycle w50 around today; `withCycle` false leaves the cycle file out. */
  function sandbox(withCycle: boolean): string {
    const files: Files = { 'accord/tickets/E-1.md': epic('E-1', '- users download a CSV'), 'accord/tickets/X-1.md': epic('X-1', '- other') };
    building(files, 'S-2', { frontmatter: ['parent: E-1'] });
    building(files, 'A-3');
    building(files, 'B-4', { frontmatter: ['parent: X-1'] });
    if (withCycle) files['accord/cycles/w50.md'] = ['---', 'name: w50', `start: ${day(-3)}`, `end: ${day(7)}`, 'goals: [E-1]', '---', ''].join('\n');
    const repo = makeLaneRepo(files);
    gitRun(repo, 'config', 'user.email', 'an@example.com');
    gitRun(repo, 'config', 'user.name', 'an');
    commitAll(repo);
    for (const id of ['S-2', 'A-3', 'B-4']) gitRun(repo, 'branch', 't/' + id);
    return repo;
  }

  it('risk:regression a current cycle prints one line with its days, its goals and the unplanned tickets in work before the summary line, and status --json is byte-identical without the file', async () => {
    const withCycle = sandbox(true);
    const without = sandbox(false);
    try {
      const text = await run(['status'], withCycle);
      expect(text.code).toBe(0);
      const lines = text.out.split('\n');
      const at = lines.indexOf(`cycle w50 (${day(-3)} to ${day(7)}): 1 goal, 2 unplanned tickets in work`);
      expect(at).toBeGreaterThan(0);
      expect(lines[at + 1]).toMatch(/ tickets? shown, /);
      expect((await run(['status'], without)).out).not.toContain('cycle ');
      const a = await run(['status', '--json'], withCycle);
      const b = await run(['status', '--json'], without);
      expect(a.out).toBe(b.out);
      expect(a.code).toBe(b.code);
    } finally {
      cleanup(withCycle);
      cleanup(without);
    }
  }, 120_000);

  it('risk:complex-branching one unplanned ticket reads as the singular, and no unplanned ticket reads 0 unplanned tickets in work with exit 0', async () => {
    const repo = sandbox(true);
    try {
      gitRun(repo, 'branch', '-q', '-D', 't/B-4');
      expect((await run(['status'], repo)).out).toContain(': 1 goal, 1 unplanned ticket in work\n');
      gitRun(repo, 'branch', '-q', '-D', 't/A-3');
      const none = await run(['status'], repo);
      expect(none.code).toBe(0);
      expect(none.out).toContain(': 1 goal, 0 unplanned tickets in work\n');
      writeFiles(repo, { 'accord/cycles/w50.md': ['---', 'name: w50', `start: ${day(-30)}`, `end: ${day(-20)}`, 'goals: [E-1]', '---', ''].join('\n') });
      expect((await run(['status'], repo)).out).not.toContain('cycle ');
    } finally {
      cleanup(repo);
    }
  }, 120_000);
});
