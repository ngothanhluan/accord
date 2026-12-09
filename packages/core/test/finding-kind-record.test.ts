// The kind of a review finding (12-ac-10, D-13, D-19, D-20): from FINDING_KIND_FROM each Must and Should of a version 2 review record carries ` — kind: <id>`, an id of one fixed list in core. The reader reads the
// mark, `kindProblems` refuses a missing or unlisted one for a ticket claimed from the cut-off, and the writer builds the mark from a reply's `kind:` line.
import { expect, it } from 'vitest';
import { appendRound, FINDING_KIND_FROM, FINDING_KINDS, GENERIC_KINDS_FROM, kindListText, kindProblems, kindValid, KIND_SYNTAX, parseRounds, recordProblems } from '../src/index.js';
import type { RepoSnapshot } from '../src/index.js';
import { claimedUnder, facts, scopeSnapshot, v2Review } from '../../../test/helpers/review-v2.js';

const FILE = 'accord/tickets/T-1/review.md';
const finding = (severity: 'Must' | 'Should' | 'Nice', n: number, ...marks: string[]): string => `${severity} ${n}: a query is built from a string — src/db/x.ts:3 — open — rests on: ac-1${marks.map((m) => ` — ${m}`).join('')}`;

/** A one-round review snapshot of ticket T-1 claimed under `pin`. */
const build = (lines: string[], pin: string): RepoSnapshot => claimedUnder(scopeSnapshot({ review: v2Review([[{ lines }]]), facts: facts([[]]) }), pin);
const kinds = (lines: string[], pin = FINDING_KIND_FROM): { line: number; reason: string }[] => kindProblems(build(lines, pin), 'T-1');

it('risk:regression the kind list is fixed in core: 63 distinct ids, each in a group and of the id syntax (12-ac-10, D-19)', () => {
  expect(FINDING_KINDS).toHaveLength(63);
  expect(new Set(FINDING_KINDS).size).toBe(63);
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

// ---- the edges: critic records, team lenses, the writer's syntax check, older tickets, gate done and the data-loss kind ----

const HEAD = 'abcdef1234567';
const REVIEW_OPTS = { file: FILE, noNice: true, head: HEAD } as const;
const reviewReply = (...marks: string[]): string => ['1. Must — quality — the export overwrites the old file — src/a.ts:1', '   rests on: ac-1', ...marks.map((m) => `   ${m}`), '2. Should — quality — a comma is not quoted — src/a.ts:2', '   rests on: ac-1'].join('\n');
const written = (r: ReturnType<typeof appendRound>): string => {
  if ('faults' in r) throw new Error('refused: ' + r.faults.map((f) => f.reason).join(' | '));
  return r.text;
};

it.each(['plan', 'approach'] as const)('risk:security a kind line under a %s critic finding stays prose and writes no kind mark and no rests on kind line (12-ac-10, D-13)', (kind) => {
  const r = appendRound(kind, undefined, '1. Should — the impact list misses the export caller\n   rests on: ac-1\n   kind: quality:bypass\n', { file: 'accord/tickets/T-1/approach-review.md', noNice: true });
  expect(written(r)).toBe(['Round record: 1', '', '## Round 1 (whole)', '', '1. Should — the impact list misses the export caller — open', '   rests on: ac-1', ''].join('\n'));
  expect(r).toMatchObject({ proseSkipped: 1 });
});

it('risk:parsing a review reply under a team lens with no kind line is written with " — kind: lens:<name>" on each Must and Should, and a kind the reply holds is kept (12-ac-10, D-13)', () => {
  const plain = written(appendRound('review', undefined, reviewReply(), { ...REVIEW_OPTS, lensMark: 'perf' }));
  expect(plain).toContain('Must 1: the export overwrites the old file — src/a.ts:1 — open — rests on: ac-1 — kind: lens:perf — lens: perf\n');
  expect(plain).toContain('Should 2: a comma is not quoted — src/a.ts:2 — open — rests on: ac-1 — kind: lens:perf — lens: perf\n');
  const own = written(appendRound('review', undefined, reviewReply('kind: other'), { ...REVIEW_OPTS, lensMark: 'perf' }));
  expect(own).toContain('Must 1: the export overwrites the old file — src/a.ts:1 — open — rests on: ac-1 — kind: other — lens: perf\n');
  expect(own).toContain('Should 2: a comma is not quoted — src/a.ts:2 — open — rests on: ac-1 — kind: lens:perf — lens: perf\n');
  // a built-in lens's reviewer writes its own kind, so nothing is added for a built-in lens name
  const builtIn = written(appendRound('review', undefined, reviewReply(), { ...REVIEW_OPTS, lensMark: 'both' }));
  expect(builtIn).not.toContain('kind:');
  const none = written(appendRound('review', undefined, reviewReply(), REVIEW_OPTS));
  expect(none).not.toContain('kind:');
});

it('risk:parsing the writer refuses a kind value that is no id at any claim pin, naming the list, and writes slop and other kinds as given (12-ac-10, D-13)', () => {
  for (const bad of ['Quality Bypass', 'quality:', 'quality:bypass:extra']) {
    const r = appendRound('review', undefined, reviewReply(`kind: ${bad}`), REVIEW_OPTS);
    expect('faults' in r, bad).toBe(true);
    if ('faults' in r) {
      expect(r.faults[0].of).toBe('reply');
      expect(r.faults[0].reason).toContain('quality:bypass');
    }
  }
  const text = written(appendRound('review', undefined, ['1. Must — quality — a file grew past its bound — src/a.ts:1', '   rests on: ac-1', '   kind: slop:file-growth', '2. Should — quality — x — src/a.ts:2', '   kind: other'].join('\n'), REVIEW_OPTS));
  expect(text).toContain('Must 1: a file grew past its bound — src/a.ts:1 — open — rests on: ac-1 — kind: slop:file-growth\n');
  expect(text).toContain('Should 2: x — src/a.ts:2 — open — kind: other\n');
  expect(parseRounds(FILE, text, 'review').unreadable).toEqual([]);
});

it('risk:regression a ticket claimed under 0.29.1 is not held to a kind by kindProblems or recordProblems, one claimed at the cut-off is, and the cut-off is 0.30.0 (12-ac-10, D-13)', () => {
  expect(FINDING_KIND_FROM).toBe('0.30.0');
  const lines = [finding('Must', 1)];
  expect(kindProblems(build(lines, '0.29.1'), 'T-1')).toEqual([]);
  expect(recordProblems(build(lines, '0.29.1'), 'T-1', 'review').filter((p) => p.reason.includes('kind'))).toEqual([]);
  // gate done reads the same recordProblems, so it refuses what the record refuses
  const held = recordProblems(build(lines, '0.30.0'), 'T-1', 'review').filter((p) => p.reason.includes('no kind'));
  expect(held).toHaveLength(1);
  expect(held[0].reason).toMatch(/^line \d+: round 1 of cycle 1, finding 1: no kind/);
  // a version 1 record and a ticket with no record give nothing
  expect(kindProblems(claimedUnder(scopeSnapshot({ review: 'Round record: 1\n\n## Round 1 (whole)\n\n1. Must — x — open\n' }), '0.30.0'), 'T-1')).toEqual([]);
});

// GitHub #523: the five generic ids are on the list only for a ticket claimed at or after GENERIC_KINDS_FROM, as kinds.ts promises of a new id.
it('risk:regression the five generic kinds are refused for a ticket claimed from 0.30.0 up to 0.33.0, accepted from 0.33.1, and no other id or older ticket is touched (#523)', () => {
  expect(GENERIC_KINDS_FROM).toBe('0.33.1');
  const generic = ['quality:poison-item', 'quality:unbounded-expansion', 'quality:stale-snapshot', 'quality:partial-failure-replay', 'quality:one-not-many'];
  for (const id of generic) {
    const early = kinds([finding('Must', 1, `kind: ${id}`)], '0.33.0');
    expect(early, id).toHaveLength(1);
    expect(early[0].reason, id).toContain(`finding 1: kind ${id} is on the list from ruleset 0.33.1`);
    expect(kinds([finding('Must', 1, `kind: ${id}`)], '0.33.1'), id).toEqual([]);
    expect(kinds([finding('Must', 1, `kind: ${id}`)], '0.29.1'), id).toEqual([]);
  }
  expect(kinds([finding('Must', 1, 'kind: quality:bypass')], '0.33.0')).toEqual([]);
  expect(kinds([finding('Nice', 1, 'kind: quality:one-not-many')], '0.33.0')).toEqual([]);
});

it('risk:regression the kind list a refusal prints leaves out the five generic ids for a ticket claimed before 0.33.1, in the record problem and the writer fault alike (#523)', () => {
  const generic = ['quality:poison-item', 'quality:unbounded-expansion', 'quality:stale-snapshot', 'quality:partial-failure-replay', 'quality:one-not-many'];
  for (const reason of [kinds([finding('Must', 1)], '0.33.0')[0].reason, kinds([finding('Must', 1, 'kind: quality:made-up')], '0.33.0')[0].reason, kindListText(true)]) {
    expect(reason).toContain('quality:bypass');
    for (const id of generic) expect(reason, id).not.toContain(id);
  }
  for (const reason of [kinds([finding('Must', 1)], '0.33.1')[0].reason, kinds([finding('Must', 1, 'kind: quality:made-up')], '0.33.1')[0].reason, kindListText()]) {
    for (const id of generic) expect(reason, id).toContain(id);
  }
  const early = appendRound('review', undefined, reviewReply('kind: Quality Bypass'), { ...REVIEW_OPTS, earlierKinds: true });
  const now = appendRound('review', undefined, reviewReply('kind: Quality Bypass'), REVIEW_OPTS);
  if (!('faults' in early) || !('faults' in now)) throw new Error('a kind that is no id is refused');
  for (const id of generic) {
    expect(early.faults[0].reason, id).not.toContain(id);
    expect(now.faults[0].reason, id).toContain(id);
  }
});

it('risk:parsing a Must marked risk: data-loss with no kind is a problem like any other, and its risk mark is never read as a kind (12-ac-10, D-20)', () => {
  const bare = [finding('Must', 1, 'risk: data-loss')];
  expect(kinds(bare)).toHaveLength(1);
  const rec = parseRounds(FILE, v2Review([[{ lines: bare }]]), 'review');
  expect(rec.cycles[0].rounds[0].findings[0]).toMatchObject({ risk: 'data-loss' });
  expect(rec.cycles[0].rounds[0].findings[0].kind).toBeUndefined();
  expect(kinds([finding('Must', 1, 'risk: data-loss', 'kind: quality:data-loss')])).toEqual([]);
});
