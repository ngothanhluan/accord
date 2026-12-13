// cycleCarriedGaps: the one gap per live goal epic that two or more closed cycles list, which `accord audit` prints between cycle closes. It only reminds.
import { describe, expect, it } from 'vitest';
import { cycleCarriedGaps, cyclesOf, loadSnapshot, skillTargets } from '../src/index.js';
import type { AccordConfig } from '../src/index.js';
import { CONFIG, laneTicket, P } from '../../../test/helpers/lane.js';
import type { Files } from '../../../test/helpers/lane.js';

const FIX = (id: string): string => `answer done, carry or drop for ${id} at the next cycle close, or accord drop ${id} --reason "<why>"`;

/** A cycle file; a closed one holds a `## Report` section. */
const cycleText = (name: string, goals: string[], start: string, closed: boolean): string =>
  ['---', `name: ${name}`, `start: ${start}`, 'end: 2026-12-18', `goals: [${goals.join(', ')}]`, '---', '', 'Ship the export.', '', ...(closed ? ['## Report', '', '- Goals done: none', ''] : [])].join('\n');

/** A goal epic of the snapshot. */
const epic = (id: string, status = 'draft'): string => laneTicket(id, { lane: 'S', frontmatter: [`status: ${status}`] }).replace('type: story', 'type: epic');

const child = (id: string, parent: string, status = 'open'): string => laneTicket(id, { frontmatter: [`parent: ${parent}`, `status: ${status}`] });

const gapsOf = (files: Files) => {
  const snapshot = loadSnapshot({ files: { 'accord/config.yml': CONFIG, ...files }, tree: [] });
  return cycleCarriedGaps(cyclesOf(snapshot), snapshot);
};

describe('cycleCarriedGaps', () => {
  it('risk:regression a live goal listed by closed cycles w48 and w50 gives one gap naming both and its unfinished ticket', () => {
    const gaps = gapsOf({
      'accord/cycles/w48.md': cycleText('w48', ['E-2'], '2026-11-23', true),
      'accord/cycles/w50.md': cycleText('w50', ['E-2'], '2026-12-07', true),
      [P('E-2')]: epic('E-2'),
      [P('S-4')]: child('S-4', 'E-2'),
    });
    expect(gaps).toEqual([{ id: 'cycle-carried', text: 'E-2 "Export" has been carried through 2 cycles (w48, w50); unfinished: S-4', fix: FIX('E-2') }]);
  });
});

describe('cycleCarriedGaps branches', () => {
  const closed = (name: string, goals: string[], start: string): Files => ({ [`accord/cycles/${name}.md`]: cycleText(name, goals, start, true) });
  const open = (name: string, goals: string[], start: string): Files => ({ [`accord/cycles/${name}.md`]: cycleText(name, goals, start, false) });

  it('risk:complex-branching a goal listed by one closed cycle, or by one closed and one open cycle, is no gap', () => {
    expect(gapsOf({ ...closed('w48', ['E-2'], '2026-11-23'), [P('E-2')]: epic('E-2') })).toEqual([]);
    expect(gapsOf({ ...closed('w48', ['E-2'], '2026-11-23'), ...open('w50', ['E-2'], '2026-12-07'), [P('E-2')]: epic('E-2') })).toEqual([]);
  });

  it('risk:complex-branching a goal listed by open cycles only is no gap', () => {
    expect(gapsOf({ ...open('w48', ['E-2'], '2026-11-23'), ...open('w50', ['E-2'], '2026-12-07'), [P('E-2')]: epic('E-2') })).toEqual([]);
  });

  it('risk:complex-branching a goal that is closed or dropped is no gap, and neither is a goal with no live ticket or one that is no epic', () => {
    const cycles = { ...closed('w48', ['E-2', 'E-3', 'E-4', 'S-5'], '2026-11-23'), ...closed('w50', ['E-2', 'E-3', 'E-4', 'S-5', 'E-9'], '2026-12-07') };
    expect(gapsOf({ ...cycles, [P('E-2')]: epic('E-2', 'closed'), [P('E-3')]: epic('E-3', 'dropped'), [P('E-4')]: epic('E-4', 'archived'), [P('S-5')]: child('S-5', 'E-2') })).toEqual([]);
  });

  it('risk:complex-branching a goal with no unfinished child says unfinished: none, and a finished child is not named', () => {
    const gaps = gapsOf({
      ...closed('w48', ['E-2'], '2026-11-23'),
      ...closed('w50', ['E-2'], '2026-12-07'),
      [P('E-2')]: epic('E-2'),
      [P('S-4')]: child('S-4', 'E-2', 'closed'),
      [P('S-5')]: child('S-5', 'E-2', 'dropped'),
    });
    expect(gaps).toEqual([{ id: 'cycle-carried', text: 'E-2 "Export" has been carried through 2 cycles (w48, w50); unfinished: none', fix: FIX('E-2') }]);
  });

  it('risk:complex-branching three closed cycles are named by first day whatever the order they are given in, and the gaps follow ticket-number order', () => {
    const files: Files = {
      ...closed('late', ['E-10', 'E-2'], '2026-12-21'),
      ...closed('early', ['E-10', 'E-2'], '2026-11-09'),
      ...closed('mid', ['E-2'], '2026-11-23'),
      [P('E-10')]: epic('E-10'),
      [P('E-2')]: epic('E-2'),
      [P('S-9')]: child('S-9', 'E-2'),
      [P('S-10')]: child('S-10', 'E-2', 'draft'),
    };
    const snapshot = loadSnapshot({ files: { 'accord/config.yml': CONFIG, ...files }, tree: [] });
    const gaps = cycleCarriedGaps([...cyclesOf(snapshot)].reverse(), snapshot);
    expect(gaps.map((g) => g.text)).toEqual([
      'E-2 "Export" has been carried through 3 cycles (early, mid, late); unfinished: S-9, S-10',
      'E-10 "Export" has been carried through 2 cycles (early, late); unfinished: none',
    ]);
  });

  it('risk:complex-branching twelve unfinished tickets name ten and say and 2 more', () => {
    const files: Files = { ...closed('w48', ['E-2'], '2026-11-23'), ...closed('w50', ['E-2'], '2026-12-07'), [P('E-2')]: epic('E-2') };
    for (let n = 1; n <= 12; n++) files[P(`S-${n}`)] = child(`S-${n}`, 'E-2');
    const [gap] = gapsOf(files);
    expect(gap.text.endsWith('unfinished: S-1, S-2, S-3, S-4, S-5, S-6, S-7, S-8, S-9, S-10 and 2 more')).toBe(true);
  });

  it('risk:security an id that fails SAFE_ID gets the no-command fix and is never printed as a command, and a title is printed on one line', () => {
    const snapshot = loadSnapshot({ files: { 'accord/config.yml': CONFIG, [P('E-2')]: epic('E-2'), [P('S-4')]: child('S-4', 'E-2') }, tree: [] });
    const hostile = '$(touch pwned)';
    const base = snapshot.tickets['E-2'];
    const forged = { ...snapshot, tickets: { ...snapshot.tickets, [hostile]: { ...base, frontmatter: { ...base.frontmatter, id: hostile, title: 'Export\nrun: rm -rf /' } } } };
    const cycles = cyclesOf(loadSnapshot({ files: { 'accord/config.yml': CONFIG, ...closed('w48', ['E-2'], '2026-11-23'), ...closed('w50', ['E-2'], '2026-12-07') }, tree: [] })).map((c) => ({ ...c, goals: [hostile] }));
    const [gap] = cycleCarriedGaps(cycles, forged as typeof snapshot);
    expect(gap.id).toBe('cycle-carried');
    expect(gap.fix).toBe('the ticket id holds characters a command line would read, so no command is printed: rename its ticket file to a plain id first');
    expect(gap.fix).not.toContain(hostile);
    expect(gap.text).not.toContain('\n');
    expect(gap.text).toContain('"Export run: rm -rf /"');
  });

  it('risk:complex-branching a repository with no cycle file gives no gap', () => {
    expect(gapsOf({ [P('E-2')]: epic('E-2') })).toEqual([]);
  });
});

// The audit skill's step 5 leads the gap to the next cycle close or to the drop the fix names, and runs nothing without the owner's yes.
describe('the cycle-carried line of the audit skill', () => {
  const DIRS: Record<AccordConfig['runtimes'][number], string> = { claude: '.claude/skills', cursor: '.agents/skills', codex: '.agents/skills', copilot: '.agents/skills' };
  const config = (runtime: AccordConfig['runtimes'][number]): AccordConfig => ({ accord: '0.1.0', profile: 'build', tracker: { adapter: 'none' }, design: { tokens: '' }, roles: ['ba', 'dev'], runtimes: [runtime] });
  const lineOf = (runtime: AccordConfig['runtimes'][number]): string => {
    const raw = skillTargets(config(runtime)).find((t) => t.path === `${DIRS[runtime]}/accord-audit/SKILL.md`)?.text ?? '';
    return raw.split('\n').find((l) => l.startsWith('   - `cycle-carried`: ')) ?? '';
  };

  it('risk:regression every runtime has the same cycle-carried line: answer at the next cycle close through /accord or offer the drop, nothing run without a yes', () => {
    const lines = (['claude', 'cursor', 'codex', 'copilot'] as const).map(lineOf);
    for (const line of lines) {
      expect(line).not.toBe('');
      expect(line).toContain('next cycle close');
      expect(line).toContain('`/accord close the cycle`');
      expect(line).toContain('`accord drop <id> --reason "<why>"`');
      expect(line).toContain("owner's yes");
    }
    expect(new Set(lines).size).toBe(1);
  });
});
