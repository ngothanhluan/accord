// The report of a closed cycle: how much of the work claimed within its days served its goals, and the goals carried through two or more cycles.
import { describe, expect, it } from 'vitest';
import { closeEdits, loadSnapshot, parseCycle, workLine } from '../src/index.js';
import type { ClaimedWork } from '../src/index.js';
import { CONFIG, laneTicket, P } from '../../../test/helpers/lane.js';
import type { Files } from '../../../test/helpers/lane.js';

const CYCLE = 'accord/cycles/w50.md';

const cycleText = (name: string, goals: string[], start = '2026-12-07', end = '2026-12-18'): string => ['---', `name: ${name}`, `start: ${start}`, `end: ${end}`, `goals: [${goals.join(', ')}]`, '---', '', 'Ship the export.', ''].join('\n');
const cycleOf = (goals: string[]) => parseCycle(CYCLE, cycleText('w50', goals));

/** The unix seconds of a UTC moment. */
const at = (iso: string): number => Date.parse(iso) / 1000;

describe('workLine', () => {
  const cycle = cycleOf(['E-1']);
  const claims: Record<string, ClaimedWork> = {
    'S-1': { time: at('2026-12-08T09:00:00Z'), parent: 'E-1', type: 'story' },
    'U-1': { time: at('2026-12-18T23:00:00Z'), type: 'story' },
    'X-1': { time: at('2026-12-19T00:00:00Z'), type: 'story' },
    'E-1': { time: at('2026-12-07T00:00:00Z'), type: 'epic' },
  };

  it('risk:calculation the tickets claimed within the days, both days included and no epic, are counted and split by whether the parent is a goal', () => {
    expect(workLine(cycle, claims)).toBe('- Work claimed from 2026-12-07 to 2026-12-18: 2 tickets, 1 under goals (50%), 1 unplanned (U-1)');
  });

  it('risk:calculation the day before the first day and the day after the last are outside, to the second', () => {
    const edge: Record<string, ClaimedWork> = {
      'A-1': { time: at('2026-12-06T23:59:59Z'), type: 'story' },
      'A-2': { time: at('2026-12-07T00:00:00Z'), type: 'story' },
      'A-3': { time: at('2026-12-18T23:59:59Z'), type: 'story' },
      'A-4': { time: at('2026-12-19T00:00:00Z'), type: 'story' },
    };
    expect(workLine(cycle, edge)).toBe('- Work claimed from 2026-12-07 to 2026-12-18: 2 tickets, 0 under goals (0%), 2 unplanned (A-2, A-3)');
  });

  it('risk:calculation with no claim in range the line says none, and a goal of another cycle does not count as a goal of this one', () => {
    expect(workLine(cycle, { 'X-1': claims['X-1'] })).toBe('- Work claimed from 2026-12-07 to 2026-12-18: none');
    expect(workLine(cycle, {})).toBe('- Work claimed from 2026-12-07 to 2026-12-18: none');
    expect(workLine(cycle, { 'S-9': { time: at('2026-12-10T00:00:00Z'), parent: 'E-9' } })).toBe('- Work claimed from 2026-12-07 to 2026-12-18: 1 tickets, 0 under goals (0%), 1 unplanned (S-9)');
  });

  it('risk:calculation only the first ten unplanned ids are listed, in ticket-number order, then how many more', () => {
    const many: Record<string, ClaimedWork> = {};
    for (let n = 12; n >= 1; n--) many[`U-${n}`] = { time: at('2026-12-10T00:00:00Z') };
    const line = workLine(cycle, many);
    expect(line).toBe('- Work claimed from 2026-12-07 to 2026-12-18: 12 tickets, 0 under goals (0%), 12 unplanned (U-1, U-2, U-3, U-4, U-5, U-6, U-7, U-8, U-9, U-10, and 2 more)');
  });

  it('risk:calculation the percentage is rounded to a whole number', () => {
    const three: Record<string, ClaimedWork> = {
      'S-1': { time: at('2026-12-10T00:00:00Z'), parent: 'E-1' },
      'S-2': { time: at('2026-12-10T00:00:00Z'), parent: 'E-1' },
      'U-1': { time: at('2026-12-10T00:00:00Z') },
    };
    expect(workLine(cycle, three)).toBe('- Work claimed from 2026-12-07 to 2026-12-18: 3 tickets, 2 under goals (67%), 1 unplanned (U-1)');
  });

  it('risk:security a claim time that is no number is not counted and never throws', () => {
    expect(workLine(cycle, { 'S-1': { time: Number.NaN, parent: 'E-1' }, 'S-2': { time: Infinity } })).toBe('- Work claimed from 2026-12-07 to 2026-12-18: none');
  });
});

describe('closeEdits report', () => {
  const epic = (id: string): string => laneTicket(id, { lane: 'S', frontmatter: ['status: open'], body: '## Understood\nExport.\n\n## Done when\nThe team ships it.\n' }).replace('type: story', 'type: epic');
  const files: Files = { 'accord/config.yml': CONFIG, [CYCLE]: cycleText('w50', ['E-1']), [P('E-1')]: epic('E-1') };
  const def = loadSnapshot({ files, tree: Object.keys(files) });
  const cycle = cycleOf(['E-1']);
  const answers = { done: ['E-1'], carry: [], drop: {}, texts: files };

  it('risk:regression with no facts the report holds the goal lines only, as before', () => {
    const report = closeEdits(def, cycle, answers, '2026-12-18').files[CYCLE];
    expect(report).not.toContain('Work claimed');
    expect(report).toContain('- Goals dropped: none\n');
  });

  it('risk:regression the work line follows the goal lines', () => {
    const claims = { 'S-1': { time: at('2026-12-08T09:00:00Z'), parent: 'E-1', type: 'story' } };
    const lines = closeEdits(def, cycle, answers, '2026-12-18', { claims }).files[CYCLE].split('\n').filter((l) => l.startsWith('- '));
    expect(lines).toEqual([
      '- Goals done: E-1 "Export"',
      '- Goals carried: none',
      '- Goals dropped: none',
      '- Work claimed from 2026-12-07 to 2026-12-18: 1 tickets, 1 under goals (100%), 0 unplanned',
    ]);
  });
});
