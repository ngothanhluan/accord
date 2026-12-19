// A lens mark on a finding line (` — lens: <name>`) counts only when the finding stands under a `### Lens <name>` heading of its own round with the same name, and only for a ticket claimed at or after
// LENS_SECTION_FROM; a ticket claimed earlier reads every mark the old rule honoured. `accord record round --lens` is the one writer of that heading: appendRound writes it above the findings of a team lens or of the
// adversarial lens, in a new round and with `append`, and from the same cut-off drops a reply's own trailing mark of that lens so the mark is written once and the location stays the reviewer's. A misplaced mark
// is ignored, never refused: the finding reads as a built-in finding and blocks.
import { expect, it } from 'vitest';
import { LENS_SECTION_FROM, appendRound, gateDone, lensFindings, nextRound, parseRounds } from '../src/index.js';
import type { LensFacts, LensMode, RepoSnapshot, RoundAnswer } from '../src/index.js';
import { claimedUnder, facts, H, scopeSnapshot, v2Review } from '../../../test/helpers/review-v2.js';
import type { RoundSpec } from '../../../test/helpers/review-v2.js';

const FILE = 'accord/tickets/T-1/review.md';
const ran = 'Lens: db ran';
const OLDER = '0.36.1';

/** A review snapshot claimed under `pin`: `lenses[j - 1]` is what the package of the j-th round printed, `modes` the lens files' `on_finding`. */
function build(o: { cycles: RoundSpec[][]; lenses: string[][]; modes?: Record<string, LensMode>; pin?: string }): RepoSnapshot {
  const count = o.cycles.flat().length;
  const snap = scopeSnapshot({ review: v2Review(o.cycles), facts: facts(Array.from({ length: count }, () => [])) });
  const fact: LensFacts = { rounds: Array.from({ length: count }, (_, j) => ({ head: H(j + 1), lenses: o.lenses[j] ?? [] })), modes: o.modes ?? { db: 'warn' } };
  return { ...claimedUnder(snap, o.pin ?? LENS_SECTION_FROM), lensFacts: { 'T-1': fact } } as RepoSnapshot;
}

/** The finding line of a lens `db` finding: a Must or Should in `src/db/x.ts`, open, marked. */
const db = (severity: 'Must' | 'Should', n: number): string => `${severity} ${n}: a query is built from a string — src/db/x.ts:3 — open — kind: lens:db — lens: db — judge: holds`;

/** One cycle: a first round with nothing, a fix round with nothing, and a `(final review)` round holding `last`, which prints the lens again. */
const withFinal = (last: string[], first: string[] = ['No findings', ran]): RoundSpec[][] => [[{ lines: first }, { lines: ['No findings'] }, { lines: [...last, ran], mark: 'final' }]];
const FINAL_LENSES = [['db'], [], ['db']];
/** One cycle whose third round holds `last` and a fourth, final round follows it: the Must of a round that no lens covers is a stop, so the fourth round needs an owner Ruling and Done names it. */
const stopped = (last: string[], first: string[] = ['No findings', ran]): RoundSpec[][] => [[{ lines: first }, { lines: ['No findings'] }, { lines: [...last, ran] }, { lines: ['No findings', ran], mark: 'final' }]];
const STOPPED_LENSES = [['db'], [], ['db'], ['db']];

const answerOf = (snap: RepoSnapshot): RoundAnswer => nextRound(snap, 'T-1', 'review');
const doneRounds = (snap: RepoSnapshot) => gateDone(snap, 'T-1').findings.filter((f) => f.rule === 'gate.review-rounds');
const covered = (snap: RepoSnapshot): number => lensFindings(snap, 'T-1').length;

it('risk:security a mark counts for a ticket claimed at the cut-off only under its own lens heading; above it, with no heading or in another round the Must blocks (RVT-05)', () => {
  const under = build({ cycles: withFinal(['### Lens db', '', db('Must', 1)]), lenses: FINAL_LENSES });
  const answer = answerOf(under);
  expect(answer.kind).toBe('next');
  expect(answer.warn).toEqual(['3.1 lens db']);
  expect(doneRounds(under)).toEqual([]);
  expect(covered(under)).toBe(1);
  const underStopped = build({ cycles: stopped(['### Lens db', '', db('Must', 1)]), lenses: STOPPED_LENSES });
  expect(doneRounds(underStopped)).toEqual([]);

  const above = [db('Must', 1), '', '### Lens db']; // the finding stands above the heading
  const none = [db('Must', 1)]; // no heading at all
  const early = ['### Lens db', '', 'No findings', ran]; // the heading is in an earlier round
  for (const [what, last, first] of [['above', above, undefined], ['no heading', none, undefined], ['earlier round', none, early]] as const) {
    const plain = build({ cycles: withFinal(last, first), lenses: FINAL_LENSES });
    expect(answerOf(plain), what).not.toHaveProperty('warn'); // the Must is no warn line: it blocks as a built-in finding does
    expect(covered(plain), what).toBe(0);
    const snap = build({ cycles: stopped(last, first), lenses: STOPPED_LENSES });
    expect(doneRounds(snap), what).toHaveLength(1);
  }
});

it('risk:regression a ticket claimed at 0.36.1 keeps the old reading: the same misplaced Must is honoured as before', () => {
  const snap = build({ cycles: withFinal([db('Must', 1)]), lenses: FINAL_LENSES, pin: OLDER });
  expect(answerOf(snap).warn).toEqual(['3.1 lens db']);
  expect(doneRounds(build({ cycles: stopped([db('Must', 1)]), lenses: STOPPED_LENSES, pin: OLDER }))).toEqual([]);
  expect(covered(snap)).toBe(1);
  // the cut-off itself is the new reading
  expect(LENS_SECTION_FROM).toBe('0.37.0');
  expect(covered(build({ cycles: withFinal([db('Must', 1)]), lenses: FINAL_LENSES, pin: LENS_SECTION_FROM }))).toBe(0);
});

const reply = (...l: string[]): string => l.join('\n') + '\n';
const opts = { file: FILE, noNice: true, head: 'abc1234' };
const ok = (r: ReturnType<typeof appendRound>): string => {
  if ('faults' in r) throw new Error(JSON.stringify(r.faults));
  return r.text;
};
const linesOf = (text: string): string[] => text.split('\n');
const DB1 = '1. Must — db — a query is built from a string — src/db/x.ts:3';

it('risk:regression appendRound writes the lens heading above the lens findings, in a new round and with append, and parseRounds reads it into the finding (RVT-05)', () => {
  const lens = { ...opts, lensMark: 'db', lensRan: 'db', lensSection: true };
  const fresh = ok(appendRound('review', undefined, reply(DB1), lens));
  const at = linesOf(fresh).indexOf('### Lens db');
  expect(at).toBeGreaterThan(0);
  expect(linesOf(fresh)[at - 1]).toBe('');
  expect(linesOf(fresh)[at - 2]).toMatch(/^## Round 1 head abc1234$/);
  expect(linesOf(fresh)[at + 1]).toMatch(/^Must 1: .* — src\/db\/x\.ts:3 — open — .*lens: db$/);
  expect(parseRounds(FILE, fresh, 'review').cycles[0].rounds[0].findings[0].lensSection).toBe('db');

  // with append, on a round that holds a plain finding, the heading follows the plain finding and stands above the db finding
  const plain = ok(appendRound('review', undefined, reply('1. Must — quality — a plain finding — src/a.ts:1'), opts));
  const added = ok(appendRound('review', plain, reply(DB1), { ...lens, append: true }));
  const rows = linesOf(added);
  const heading = rows.indexOf('### Lens db');
  expect(rows[heading - 1]).toMatch(/^Must 1: a plain finding/);
  expect(rows[heading + 1]).toMatch(/^Must 2: a query/);
  const found = parseRounds(FILE, added, 'review').cycles[0].rounds[0].findings;
  expect(found).toHaveLength(2);
  expect(found[0]).not.toHaveProperty('lensSection');
  expect(found[1].lensSection).toBe('db');
});

it('risk:regression the same lens twice in a row writes one heading, another lens its own, no findings none, a built-in mark none and the adversarial lens one; without the option the text is as it was (RVT-05)', () => {
  const as = (name: string, extra: object = {}) => ({ ...opts, lensMark: name, lensRan: name, lensSection: true, ...extra });
  const first = ok(appendRound('review', undefined, reply(DB1), as('db')));
  const again = ok(appendRound('review', first, reply('1. Should — db — another query — src/db/y.ts:4'), as('db', { append: true })));
  expect(linesOf(again).filter((l) => l === '### Lens db')).toHaveLength(1);
  const api = ok(appendRound('review', again, reply('1. Must — api — a route has no check — src/api/r.ts:2'), as('api', { append: true })));
  const rows = linesOf(api);
  expect(rows[rows.indexOf('### Lens api') + 1]).toMatch(/^Must 3: a route has no check/);
  expect(rows.filter((l) => l.startsWith('### Lens '))).toEqual(['### Lens db', '### Lens api']);

  // a db reply of "No findings" writes no heading and its ran line
  const empty = ok(appendRound('review', undefined, reply('No findings'), as('db')));
  expect(empty).not.toContain('###');
  expect(empty).toContain('Lens: db ran');
  // a built-in lens mark (quality) writes no heading; the adversarial lens writes one
  expect(ok(appendRound('review', undefined, reply('1. Must — quality — a finding — src/a.ts:1'), as('quality')))).not.toContain('###');
  expect(ok(appendRound('review', undefined, reply('1. Must — adversarial — a finding — src/a.ts:1'), as('adversarial')))).toContain('### Lens adversarial\n');
  // without lensSection the call writes what it always wrote
  const old = ok(appendRound('review', undefined, reply(DB1), { ...opts, lensMark: 'db', lensRan: 'db' }));
  expect(old).not.toContain('###');
  expect(old).toBe(`Round record: 2\n\n## Round 1 head abc1234\n\nMust 1: a query is built from a string — src/db/x.ts:3 — open — kind: lens:db — lens: db\nLens: db ran\n`);
});

it('risk:parsing the heading name is compared exactly, and a heading inside a fence or a comment, under another ### heading, or in an earlier round covers nothing (RVT-05)', () => {
  const one = (lines: string[]) => parseRounds(FILE, v2Review([[{ lines }]]), 'review').cycles[0].rounds[0].findings[0];
  expect(one(['### Lens db2', db('Must', 1)]).lensSection).toBe('db2');
  expect(one(['### Lens db', db('Must', 1)]).lensSection).toBe('db');
  expect(one(['```', '### Lens db', '```', db('Must', 1)])).not.toHaveProperty('lensSection');
  expect(one(['<!-- ### Lens db -->', db('Must', 1)])).not.toHaveProperty('lensSection');
  expect(one(['### Lens db', '### Notes', db('Must', 1)])).not.toHaveProperty('lensSection');
  const two = parseRounds(FILE, v2Review([[{ lines: ['### Lens db', db('Must', 1)] }, { lines: [db('Must', 1)] }]]), 'review').cycles[0].rounds;
  expect(two[0].findings[0].lensSection).toBe('db');
  expect(two[1].findings[0]).not.toHaveProperty('lensSection');
  // the rule: a db2 heading does not cover a db mark
  const snap = build({ cycles: withFinal(['### Lens db2', db('Must', 1)]), lenses: FINAL_LENSES });
  expect(covered(snap)).toBe(0);
  expect(doneRounds(build({ cycles: stopped(['### Lens db2', db('Must', 1)]), lenses: STOPPED_LENSES }))).toHaveLength(1);
});

it('risk:parsing a reply finding that ends with the mark of its own lens is written with one mark and the reviewer\'s location, from the cut-off only (RVT-05)', () => {
  const marked = '1. Must — db — the query is built from user text — src/db/q.ts:3 — lens: db';
  const plain = '1. Must — db — the query is built from user text — src/db/q.ts:3';
  const sectioned = { ...opts, lensMark: 'db', lensRan: 'db', lensSection: true };
  expect(ok(appendRound('review', undefined, reply(marked), sectioned))).toBe(ok(appendRound('review', undefined, reply(plain), sectioned)));
  expect(ok(appendRound('review', undefined, reply(marked), sectioned))).toContain('src/db/q.ts:3 — open — kind: lens:db — lens: db\n');
  // another lens's mark at the end is left as the reviewer wrote it
  const other = ok(appendRound('review', undefined, reply('1. Must — db — the query is built from user text — src/db/q.ts:3 — lens: api'), sectioned));
  expect(other).toContain('— lens: api — open');
});

it('risk:regression without lensSection a reply keeps its trailing mark as before, and with it a mark that is the only location is no new refusal (RVT-05)', () => {
  const marked = '1. Must — db — the query is built from user text — src/db/q.ts:3 — lens: db';
  const sectioned = { ...opts, lensMark: 'db', lensRan: 'db', lensSection: true };
  // a ticket claimed earlier: the line is written as before, the doubled mark and the replaced location included
  const old = ok(appendRound('review', undefined, reply(marked), { ...opts, lensMark: 'db', lensRan: 'db' }));
  expect(old).toContain('the query is built from user text - src/db/q.ts:3 — lens: db — open — kind: lens:db — lens: db');
  // no new refusal: a mark that is the finding's only location still reads as it did
  const only = ok(appendRound('review', undefined, reply('1. Must — db — the query is built from user text — lens: db'), sectioned));
  expect(only).toContain('— lens: db — open');
});
