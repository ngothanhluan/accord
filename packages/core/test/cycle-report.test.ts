// The report of a closed cycle: how much of the work claimed within its days served its goals, and the goals carried through two or more cycles.
import { describe, expect, it } from 'vitest';
import { carriedThrough, closeEdits, loadSnapshot, parseCycle, workLine } from '../src/index.js';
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

describe('carriedThrough', () => {
  const epic = (id: string): string => laneTicket(id, { lane: 'S', frontmatter: ['status: open'], body: '## Understood\nExport.\n\n## Done when\nThe team ships it.\n' }).replace('type: story', 'type: epic');
  const child = (id: string, status: string, parent: string): string => laneTicket(id, { frontmatter: [`status: ${status}`, `parent: "${parent}"`] });
  const named = (name: string, goals: string[], start: string, end: string, closed = true) => parseCycle(`accord/cycles/${name}.md`, cycleText(name, goals, start, end) + (closed ? '\n## Report\n\nClosed.\n' : ''));
  const w48 = named('w48', ['E-2', 'E-3'], '2026-11-23', '2026-12-04');
  const w50 = named('w50', ['E-2', 'E-4'], '2026-12-07', '2026-12-18');
  const w52 = named('w52', ['E-2', 'E-3'], '2026-12-21', '2027-01-01', false);
  const files: Files = {
    'accord/config.yml': CONFIG,
    [P('E-2')]: epic('E-2'),
    [P('E-3')]: epic('E-3'),
    [P('S-4')]: child('S-4', 'open', 'E-2'),
    [P('S-5')]: child('S-5', 'draft', 'E-2'),
    [P('S-6')]: child('S-6', 'closed', 'E-2'),
    [P('S-7')]: child('S-7', 'dropped', 'E-2'),
  };
  const def = loadSnapshot({ files, tree: Object.keys(files) });

  it('risk:complex-branching a goal listed by two earlier closed cycles and carried again is named with the cycles by first day and its unfinished children', () => {
    expect(carriedThrough([w52, w48, w50], def, ['E-2'])).toBe('- Carried through two or more cycles: E-2 (w48, w50, w52) with S-4, S-5 unfinished');
  });

  it('risk:complex-branching a goal carried for the first time is not named, a goal carried through two cycles is, and with none the line says none', () => {
    expect(carriedThrough([w48, w50, w52], def, ['E-3'])).toBe('- Carried through two or more cycles: E-3 (w48, w52) with no unfinished tickets');
    expect(carriedThrough([w50, w52], def, ['E-4'])).toBe('- Carried through two or more cycles: none');
    expect(carriedThrough([w52], def, ['E-2'])).toBe('- Carried through two or more cycles: none');
    expect(carriedThrough([w48, w50, w52], def, [])).toBe('- Carried through two or more cycles: none');
  });

  it('risk:complex-branching a child that is done, closed or dropped is not listed, and several goals are separated by a semicolon', () => {
    const line = carriedThrough([w48, w50, w52], def, ['E-2', 'E-3']);
    expect(line).toBe('- Carried through two or more cycles: E-2 (w48, w50, w52) with S-4, S-5 unfinished; E-3 (w48, w52) with no unfinished tickets');
    expect(line).not.toContain('S-6');
    expect(line).not.toContain('S-7');
  });

  it('risk:regression the report order is goals done, carried, dropped, work claimed, carried through two or more cycles', () => {
    const closing = named('w52', ['E-2', 'E-3'], '2026-12-21', '2027-01-01', false);
    const all: Files = { ...files, 'accord/cycles/w52.md': cycleText('w52', ['E-2', 'E-3'], '2026-12-21', '2027-01-01') };
    const snap = loadSnapshot({ files: all, tree: Object.keys(all) });
    const answers = { done: ['E-3'], carry: ['E-2'], drop: {}, next: { name: 'w54', start: '2027-01-04', end: '2027-01-15' }, texts: all };
    const facts = { claims: { 'S-1': { time: at('2026-12-22T09:00:00Z'), parent: 'E-3' } }, cycles: [w48, w50, closing] };
    const lines = closeEdits(snap, closing, answers, '2027-01-01', facts).files['accord/cycles/w52.md'].split('\n').filter((l) => l.startsWith('- '));
    expect(lines.map((l) => l.slice(0, l.indexOf(':')))).toEqual(['- Goals done', '- Goals carried', '- Goals dropped', '- Work claimed from 2026-12-21 to 2027-01-01', '- Carried through two or more cycles']);
    expect(lines[4]).toBe('- Carried through two or more cycles: E-2 (w48, w50, w52) with S-4, S-5 unfinished');
  });

  it('risk:regression only earlier closed cycles count: a later closed cycle that lists the goal, and an open cycle other than the one closing, are left out', () => {
    const closing = named('w50', ['E-2'], '2026-12-07', '2026-12-18', false);
    const all: Files = { ...files, 'accord/cycles/w50.md': cycleText('w50', ['E-2']) };
    const snap = loadSnapshot({ files: all, tree: Object.keys(all) });
    const answers = { done: [], carry: ['E-2'], drop: {}, next: { name: 'w54', start: '2027-01-04', end: '2027-01-15' }, texts: all };
    const later = named('w60', ['E-2'], '2027-02-01', '2027-02-12');
    const open = named('w51', ['E-2'], '2026-12-21', '2027-01-01', false);
    const lines = closeEdits(snap, closing, answers, '2026-12-18', { cycles: [w48, closing, later, open] }).files['accord/cycles/w50.md'].split('\n').filter((l) => l.startsWith('- Carried'));
    expect(lines).toEqual(['- Carried through two or more cycles: E-2 (w48, w50) with S-4, S-5 unfinished']);
  });
});
