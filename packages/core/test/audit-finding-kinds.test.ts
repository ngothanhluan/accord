// The kinds of review findings counted across finished tickets (12-ac-10, D-13, D-19, D-20): `countedKinds` reads one ticket's review record, `repeatedKinds` finds the kinds that two or more tickets hold, and
// `kindGaps` turns them into audit gaps, and `existingKinds` leaves out a lens: or slop: kind that names nothing. All four are pure.
import { expect, it } from 'vitest';
import { countedKinds, existingKinds, kindGaps, repeatedKinds } from '../src/index.js';
import { facts, scopeSnapshot, v2Review } from '../../../test/helpers/review-v2.js';

const line = (severity: 'Must' | 'Should' | 'Nice', n: number, state: string, ...marks: string[]): string => `${severity} ${n}: a query is built from a string — src/db/x.ts:3 — ${state} — rests on: ac-1${marks.map((m) => ` — ${m}`).join('')}`;
const DROP = 'dropped by judge: src/a.ts:1 "the caller trims it"';

const counted = (lines: string[]): ReturnType<typeof countedKinds> => countedKinds(scopeSnapshot({ review: v2Review([[{ lines }]]), facts: facts([[]]) }), 'T-1');

it('risk:regression countedKinds leaves out a Nice, a dropped finding and kind other from the kinds, and counts other and the not dropped Must and Should (12-ac-10, D-13)', () => {
  const got = counted([
    line('Must', 1, 'open', 'kind: quality:bypass'),
    line('Should', 2, 'open', 'kind: quality:bypass'),
    line('Should', 3, 'open', 'kind: other'),
    line('Nice', 4, 'open', 'kind: quality:ordering'),
    line('Must', 5, DROP, 'kind: quality:fail-open'),
    line('Should', 6, 'fixed in abc1234', 'kind: smell:dead-code'),
  ]);
  expect(got.kinds).toEqual(['quality:bypass', 'smell:dead-code']);
  expect(got.findings).toBe(4);
  expect(got.other).toBe(1);
});

it('risk:regression countedKinds of a ticket with no review record, or a finding with no kind, is empty or leaves that finding out of the kinds (D-13)', () => {
  expect(countedKinds(scopeSnapshot({ review: v2Review([[{ lines: [] }]]), facts: facts([[]]) }), 'T-1')).toEqual({ kinds: [], findings: 0, other: 0 });
  expect(countedKinds(scopeSnapshot({ review: v2Review([[{ lines: [] }]]), facts: facts([[]]) }), 'NOPE-1')).toEqual({ kinds: [], findings: 0, other: 0 });
  const got = counted([line('Must', 1, 'open')]);
  expect(got).toEqual({ kinds: [], findings: 1, other: 0 });
});

it('risk:regression a risk mark is never read as a kind: a Must of kind quality:data-loss with risk: data-loss counts as quality:data-loss (D-20)', () => {
  const got = counted([line('Must', 1, 'open', 'risk: data-loss', 'kind: quality:data-loss')]);
  expect(got.kinds).toEqual(['quality:data-loss']);
});

it('risk:regression repeatedKinds returns the kind two tickets hold with both ids, and no kind that one ticket holds (12-ac-10, D-13)', () => {
  const got = repeatedKinds([
    { id: 'D-2', kinds: ['quality:bypass', 'quality:ordering'] },
    { id: 'D-1', kinds: ['quality:bypass'] },
    { id: 'D-3', kinds: ['quality:fail-open'] },
  ]);
  expect(got).toEqual([{ kind: 'quality:bypass', ids: ['D-1', 'D-2'] }]);
});

it('risk:regression a kind named twice by one ticket is counted once, and repeated kinds are in code-point order (D-13)', () => {
  const got = repeatedKinds([
    { id: 'D-1', kinds: ['quality:ordering', 'quality:bypass', 'quality:bypass'] },
    { id: 'D-2', kinds: ['quality:bypass', 'quality:ordering'] },
  ]);
  expect(got.map((r) => r.kind)).toEqual(['quality:bypass', 'quality:ordering']);
  expect(repeatedKinds([{ id: 'D-1', kinds: ['quality:bypass', 'quality:bypass'] }])).toEqual([]);
});

it('risk:regression kindGaps names the first five ids and "and 2 more" for a kind in seven tickets, with the draft-ticket fix (12-ac-10, D-13)', () => {
  const ids = ['D-1', 'D-2', 'D-3', 'D-4', 'D-5', 'D-6', 'D-7'];
  const [gap, ...rest] = kindGaps([{ kind: 'quality:bypass', ids }]);
  expect(rest).toEqual([]);
  expect(gap.id).toBe('finding-kind-repeated');
  expect(gap.text).toBe('quality:bypass was reported in 7 done tickets: D-1, D-2, D-3, D-4, D-5 and 2 more');
  expect(gap.fix).toContain('/accord queue <idea>');
  expect(gap.fix).toContain('conventions.md line for quality:bypass');
  expect(kindGaps([{ kind: 'quality:bypass', ids: ['D-1', 'D-2'] }])[0].text).toBe('quality:bypass was reported in 2 done tickets: D-1, D-2');
});

it('risk:security kindGaps prints no id that holds characters a command line would read, and no gap when fewer than two printable tickets remain (D-13)', () => {
  const [gap] = kindGaps([{ kind: 'quality:bypass', ids: ['D-1', 'D-2', 'D-3;rm'] }]);
  expect(gap.text).toBe('quality:bypass was reported in 2 done tickets: D-1, D-2');
  expect(kindGaps([{ kind: 'quality:bypass', ids: ['D-1', 'D-3;rm'] }])).toEqual([]);
});

it('risk:regression existingKinds keeps every kind that is no lens: or slop: kind without asking, keeps the family kinds that exist and moves the others to skipped with their ticket ids (RVT-04)', () => {
  const asked: string[] = [];
  const exists = (family: 'lens' | 'slop', name: string): boolean => {
    asked.push(family + ':' + name);
    return (family === 'lens' && name === 'db') || (family === 'slop' && name === 'empty-catch');
  };
  const got = existingKinds(
    [
      { id: 'D-2', kinds: ['quality:bypass', 'lens:db', 'lens:invented', 'slop:made-up'] },
      { id: 'D-1', kinds: ['smell:dead-code', 'slop:empty-catch', 'lens:invented'] },
    ],
    exists,
  );
  expect(got.tickets).toEqual([
    { id: 'D-2', kinds: ['quality:bypass', 'lens:db'] },
    { id: 'D-1', kinds: ['smell:dead-code', 'slop:empty-catch'] },
  ]);
  expect(got.skipped).toEqual([
    { kind: 'lens:invented', ids: ['D-1', 'D-2'] },
    { kind: 'slop:made-up', ids: ['D-2'] },
  ]);
  expect(asked.every((a) => a.startsWith('lens:') || a.startsWith('slop:'))).toBe(true);
  expect(asked).not.toContain('quality:bypass');
});

it('risk:regression existingKinds compares names exactly: lens:db2 is skipped when only db exists, and slop:empty-catch never stands for slop:empty-catch-cs (RVT-04)', () => {
  const asked: [string, string][] = [];
  const got = existingKinds([{ id: 'D-1', kinds: ['lens:db2', 'lens:db', 'slop:empty-catch-cs'] }], (family, name) => {
    asked.push([family, name]);
    return (family === 'lens' && name === 'db') || (family === 'slop' && name === 'empty-catch');
  });
  expect(got.tickets).toEqual([{ id: 'D-1', kinds: ['lens:db'] }]);
  expect(got.skipped.map((s) => s.kind)).toEqual(['lens:db2', 'slop:empty-catch-cs']);
  expect(asked).toContainEqual(['lens', 'db2']);
  expect(asked).toContainEqual(['slop', 'empty-catch-cs']);
});

it('risk:regression a kind with an existing name held by exactly two counted tickets is one repeated kind, and one with no such name is not, even in three tickets (RVT-04)', () => {
  const tickets = [
    { id: 'D-1', kinds: ['lens:db', 'lens:ghost'] },
    { id: 'D-2', kinds: ['lens:db', 'lens:ghost'] },
    { id: 'D-3', kinds: ['lens:ghost'] },
  ];
  const kept = existingKinds(tickets, (_family, name) => name === 'db');
  expect(repeatedKinds(kept.tickets)).toEqual([{ kind: 'lens:db', ids: ['D-1', 'D-2'] }]);
  expect(kept.skipped).toEqual([{ kind: 'lens:ghost', ids: ['D-1', 'D-2', 'D-3'] }]);
});
