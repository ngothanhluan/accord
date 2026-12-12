// The CYCLE block of `accord dashboard` and the cycle line of `accord status`: a current cycle shows its goals and the unplanned work; with no current cycle both outputs are as they were.
import { describe, expect, it } from 'vitest';
import { dashboard, loadSnapshot } from '@accord-dev/accord-core';
import type { CycleView, Dashboard } from '@accord-dev/accord-core';
import { building, CONFIG, done } from '../../../test/helpers/lane.js';
import type { Files } from '../../../test/helpers/lane.js';
import { renderDashboard } from '../src/render/dashboard.js';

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
