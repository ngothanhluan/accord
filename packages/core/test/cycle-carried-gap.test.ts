// cycleCarriedGaps: the one gap per live goal epic that two or more closed cycles list, which `accord audit` prints between cycle closes. It only reminds.
import { describe, expect, it } from 'vitest';
import { cycleCarriedGaps, cyclesOf, loadSnapshot } from '../src/index.js';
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
