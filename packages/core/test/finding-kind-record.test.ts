// The kind of a review finding (12-ac-10, D-13, D-19, D-20): from FINDING_KIND_FROM each Must and Should of a version 2 review record carries ` — kind: <id>`, an id of one fixed list in core. The reader reads the
// mark, `kindProblems` refuses a missing or unlisted one for a ticket claimed from the cut-off, and the writer builds the mark from a reply's `kind:` line.
import { expect, it } from 'vitest';
import { FINDING_KIND_FROM, FINDING_KINDS, kindListText, kindProblems, kindValid, KIND_SYNTAX, parseRounds } from '../src/index.js';
import type { RepoSnapshot } from '../src/index.js';
import { claimedUnder, facts, scopeSnapshot, v2Review } from '../../../test/helpers/review-v2.js';

const FILE = 'accord/tickets/T-1/review.md';
const finding = (severity: 'Must' | 'Should' | 'Nice', n: number, ...marks: string[]): string => `${severity} ${n}: a query is built from a string — src/db/x.ts:3 — open — rests on: ac-1${marks.map((m) => ` — ${m}`).join('')}`;

/** A one-round review snapshot of ticket T-1 claimed under `pin`. */
const build = (lines: string[], pin: string): RepoSnapshot => claimedUnder(scopeSnapshot({ review: v2Review([[{ lines }]]), facts: facts([[]]) }), pin);
const kinds = (lines: string[], pin = FINDING_KIND_FROM): { line: number; reason: string }[] => kindProblems(build(lines, pin), 'T-1');

it('risk:regression the kind list is fixed in core: 58 distinct ids, each in a group and of the id syntax (12-ac-10, D-19)', () => {
  expect(FINDING_KINDS).toHaveLength(58);
  expect(new Set(FINDING_KINDS).size).toBe(58);
  for (const id of FINDING_KINDS) {
    expect(KIND_SYNTAX.test(id), id).toBe(true);
    expect(['intent', 'quality', 'integration', 'ui', 'smell'], id).toContain(id.split(':')[0]);
    expect(kindValid(id), id).toBe(true);
  }
  expect(kindListText()).toContain('quality:bypass');
  expect(kindListText()).toContain('lens:<team lens name>');
  expect(kindListText()).toContain('slop:<slop kind>');
});

it('risk:parsing the reader reads a trailing " — kind: <id>" mark of a version 2 review finding into kind, with its other marks (12-ac-10, D-13)', () => {
  const text = v2Review([[{ lines: [finding('Must', 1, 'kind: smell:dead-code'), finding('Should', 2, 'kind: other', 'lens: db'), finding('Should', 3)] }]]);
  const rec = parseRounds(FILE, text, 'review');
  expect(rec.unreadable).toEqual([]);
  const [a, b, c] = rec.cycles[0].rounds[0].findings;
  expect(a.kind).toBe('smell:dead-code');
  expect(b).toMatchObject({ kind: 'other', lens: 'db' });
  expect(c.kind).toBeUndefined();
});

it('risk:parsing from FINDING_KIND_FROM a Must with no kind and a Must with an unlisted kind are record problems naming the list, and listed ids are none (12-ac-10, D-13)', () => {
  const found = kinds([finding('Must', 1), finding('Must', 2, 'kind: quality:made-up')]);
  expect(found).toHaveLength(2);
  expect(found[0].reason).toContain('finding 1: no kind');
  expect(found[0].reason).toContain('quality:bypass');
  expect(found[1].reason).toContain('finding 2: kind quality:made-up is not on the list');
  expect(found[0].line).toBeLessThan(found[1].line);
  for (const id of ['quality:bypass', 'lens:perf', 'slop:any-type', 'other']) expect(kinds([finding('Must', 1, `kind: ${id}`)]), id).toEqual([]);
  expect(kinds([finding('Must', 1, 'kind: lens:quality')])[0].reason).toContain('lens:quality is not on the list');
  expect(kinds([finding('Nice', 1)])).toEqual([]);
});
