// A review cycle does not end `verdict: converged` while a Must is open. One function answers it for `accord record verdict` and for `accord gate done`; an answer to the finding, a team lens that does not block,
// the owner's quoted verdict and a claim before the cut-off are the ways it says nothing.
import { expect, it } from 'vitest';
import { convergedOverMust, gateDone, parseRounds } from '../src/index.js';
import type { LensFacts, LensMode, RepoSnapshot } from '../src/index.js';
import { claimedUnder, facts, H, scopeSnapshot, v2Review } from '../../../test/helpers/review-v2.js';
import type { RoundSpec } from '../../../test/helpers/review-v2.js';

const CUT = '0.40.0';
const REVIEW = 'accord/tickets/T-1/review.md';
const END = '\nverdict: converged\n';

/** `<severity> <n>` of a finding in src/a.ts with `state` and its marks. */
const line = (severity: 'Must' | 'Should', n: number, state = 'open', ...marks: string[]): string =>
  `${severity} ${n}: the export overwrites the old file — src/a.ts:1 — ${state}${['kind: other', ...marks].map((m) => ` — ${m}`).join('')}`;

interface Built {
  cycles?: RoundSpec[][];
  lines?: string[];
  review?: string;
  tail?: string;
  ledger?: string;
  pin?: string;
  lane?: 'M' | 'S';
  doneOnDefault?: true;
}

/** A ticket claimed at the cut-off whose review.md holds `cycles`, or one round with `lines`, ended `verdict: converged`; src/a.ts has a line 1 to cite. */
function build(o: Built): RepoSnapshot {
  const cycles = o.cycles ?? [[{ lines: o.lines ?? [] }]];
  const review = o.review ?? v2Review(cycles, o.tail ?? END);
  const count = [...review.matchAll(/^## Round /gm)].length;
  const snap = scopeSnapshot({
    review,
    facts: facts(Array.from({ length: count }, () => [])),
    ...(o.ledger === undefined ? {} : { ledger: o.ledger }),
    ...(o.lane === undefined ? {} : { lane: o.lane }),
    ...(o.doneOnDefault === undefined ? {} : { doneOnDefault: o.doneOnDefault }),
  });
  return { ...claimedUnder(snap, o.pin ?? CUT), places: { 'T-1': { 'src/a.ts:1': true } } };
}

const problems = (snap: RepoSnapshot) => convergedOverMust(snap, 'T-1');
const atDone = (snap: RepoSnapshot) => gateDone(snap, 'T-1').findings.filter((f) => f.rule === 'gate.review-rounds' && f.reason.includes('does not end with verdict: converged'));

it('risk:regression an open Must under verdict: converged is one problem at its line that names it and the answers, at the verb and at Done', () => {
  const snap = build({ lines: [line('Must', 1)] });
  const out = problems(snap);
  expect(out).toHaveLength(1);
  expect(out[0].line).toBe(snap.work!['T-1'].rounds!.cycles[0].rounds[0].findings[0].line);
  expect(out[0].reason).toBe(
    'finding 1.1 is a Must and still open, so the cycle does not end with verdict: converged; answer it with accord record mark T-1 1.1 and one of fixed <sha> --checked <path>:<line>, deferred --failing-case "<case>", accepted-risk "<why>", judge drop <path>:<line> "<evidence>"; or end the cycle with verdict: accepted-by-owner "<the owner\'s sentence>"',
  );
  const done = atDone(snap);
  expect(done).toHaveLength(1);
  expect(done[0]).toMatchObject({ file: REVIEW, line: out[0].line });
  expect(done[0].reason).toContain('(a fix counts only with a re-review after a ## Return from verify line); or replace that verdict line by hand with verdict: accepted-by-owner "<the owner\'s sentence>"');

  // a lane S ticket has no judge, so no judge drop is offered to it
  const small = problems(build({ lines: [line('Must', 1)], lane: 'S' }));
  expect(small).toHaveLength(1);
  expect(small[0].reason).not.toContain('judge drop');
});

it('risk:regression a Must that is answered, and an open Should with a risk mark or without one, are no problem', () => {
  const answered: [string, Built][] = [
    ['fixed', { lines: [line('Must', 1, 'fixed in abc1234', 'checked: src/a.ts:1', 'addressed: src/a.ts:1')] }],
    ['deferred', { lines: [line('Must', 1, 'deferred')], ledger: '## Deferred\n- review 1.1: the export overwrites the old file — failing case: two runs\n' }],
    ['accepted risk', { lines: [line('Must', 1, 'accepted risk: rare')], ledger: '## Rulings\nRuling: accepted risk — review 1.1: rare — two runs\n' }],
    ['ambiguous', { lines: [line('Must', 1, 'ambiguous ac-1: built "the old file is kept"')] }],
    ['dropped by judge', { lines: [line('Must', 1, 'dropped by judge: src/a.ts:1 "it is checked"')] }],
    ['an open Should', { lines: [line('Should', 1)] }],
    ['an open Should with a risk mark', { lines: [line('Should', 1, 'open', 'risk: security')] }],
  ];
  for (const [what, o] of answered) expect(problems(build(o)), what).toEqual([]);
  // an answer that closes nothing leaves the Must open: an accepted risk with no Ruling
  expect(problems(build({ lines: [line('Must', 1, 'accepted risk: rare')] }))).toHaveLength(1);
});

it('risk:regression a Must answered not addressed: is a problem until a later finding is carried from it, and then the carrier alone decides', () => {
  const missed = line('Must', 1, 'fixed in abc1234', 'checked: src/a.ts:1', 'not addressed: src/a.ts:1');
  const carrier = (severity: 'Must' | 'Should', state: string): string => line(severity, 1, state, 'carried from 1.1');
  const rounds = (...second: string[]): RoundSpec[][] => [[{ lines: [missed] }, ...(second.length === 0 ? [] : [{ lines: second }])]];

  const alone = problems(build({ cycles: rounds() }));
  expect(alone).toHaveLength(1);
  expect(alone[0].reason).toBe(
    'finding 1.1 is a Must that a re-review answered not addressed: and no finding of its cycle is carried from it, so the cycle does not end with verdict: converged; add — carried from 1.1 to the line of a later finding that reports it again, or, once a re-review finds it addressed, accord record mark T-1 1.1 addressed <path>:<line>',
  );
  expect(problems(build({ cycles: rounds('No findings') }))).toHaveLength(1);

  const carried = problems(build({ cycles: rounds(carrier('Must', 'open')) }));
  expect(carried).toHaveLength(1);
  expect(carried[0].reason).toContain('finding 2.1 is a Must and still open');
  expect(problems(build({ cycles: rounds(carrier('Must', 'deferred')), ledger: '## Deferred\n- review 2.1: the export overwrites the old file\n' }))).toEqual([]);
  expect(problems(build({ cycles: rounds(carrier('Should', 'open')) }))).toEqual([]);

  // across a cycle, round 1 of the next one reports it again with no carried from, as the fix rules ask
  const again = line('Must', 1, 'fixed in abc1234', 'checked: src/a.ts:1', 'addressed: src/a.ts:1');
  expect(problems(build({ cycles: [[{ lines: [missed] }], [{ lines: [again] }]] }))).toEqual([]);
});

it('risk:regression a Must marked as a risk asks for a fix or the owner, and offers neither a deferral nor an accepted risk', () => {
  const risk = (state: string, ...marks: string[]) => problems(build({ lines: [line('Must', 1, state, 'risk: security', ...marks)] }));
  for (const state of ['open', 'deferred', 'dropped by judge: src/a.ts:1 "it is checked"']) {
    const out = risk(state);
    expect(out, state).toHaveLength(1);
    expect(out[0].reason, state).toContain('finding 1.1 is a Must marked risk: data-loss or risk: security and still open');
    expect(out[0].reason, state).toContain('a risk finding is never deferred nor accepted as a risk');
    expect(out[0].reason, state).not.toContain('--failing-case');
    expect(out[0].reason, state).not.toContain('accepted-risk');
    expect(out[0].reason, state).not.toContain('accepted-by-owner');
    expect(out[0].atDone, state).not.toContain('accepted-by-owner');
  }
  expect(risk('open')[0].reason).toContain('fix it (accord record mark T-1 1.1 fixed <sha> --checked <path>:<line>)');
  // `fixed` answers an open finding only, so a finding the judge dropped names the one answer that is taken on it
  const dropped = risk('dropped by judge: src/a.ts:1 "it is checked"')[0];
  for (const said of [dropped.reason, dropped.atDone]) {
    expect(said).toContain('the judge dropped it, so close it with the owner\'s words (accord record mark T-1 1.1 owner "<words>")');
    expect(said).not.toContain('fixed <sha>');
    expect(said).not.toContain('a fix counts only');
  }
  expect(risk('open')[0].reason).not.toContain('set its state back to open');
  expect(risk('deferred')[0].reason).toContain('set its state back to open');
  expect(risk('dropped by judge: src/a.ts:1 "it is checked"', 'owner: "not reachable"')).toEqual([]);
});

it('risk:regression the Must of a warn or ask team lens is no problem, of a block lens it is one, and lens facts that failed make the finding a built-in one', () => {
  const review = v2Review([[{ lines: ['### Lens db', `${line('Must', 1)} — lens: db`, 'Lens: db ran'] }]], END);
  const withFact = (fact: LensFacts): RepoSnapshot => ({ ...build({ review }), lensFacts: { 'T-1': fact } });
  const mode = (m: LensMode) => problems(withFact({ rounds: [{ head: H(1), lenses: ['db'] }], modes: { db: m } }));
  expect(mode('warn')).toEqual([]);
  expect(mode('ask')).toEqual([]);
  expect(mode('block')).toHaveLength(1);
  const failed = problems(withFact({ error: 'git failed reading the lenses' }));
  expect(failed).toHaveLength(1);
  expect(failed[0].reason).toContain('git failed reading the lenses, so its lens mark is not honoured and it is read as a built-in finding');
});

it('risk:regression no problem before a verdict, after the owner\'s quoted one, in an old record or on a ticket claimed before the cut-off', () => {
  const open = line('Must', 1);
  const two = (first: string, second: string): string => `Round record: 2\n\n## Round 1 head ${H(1)}\n\n${open}\n\n${first}\n## Round 2 head ${H(2)}\n\nNo findings\n\n${second}\n`;
  const silent: [string, Built][] = [
    ['no verdict yet', { lines: [open], tail: '\n' }],
    ["the owner's verdict", { lines: [open], tail: '\nverdict: converged\nverdict: accepted-by-owner "ship it"\n' }],
    // the reader refuses a round that follows a verdict with no return from verify between them, so no record accord writes reaches this one: the skip is a second guard
    ['rounds before the owner\'s verdict', { review: two('verdict: accepted-by-owner "slice 1 ships"\n\n', 'verdict: converged') }],
    ['No findings', { lines: [] }],
    ['a version 1 record', { review: 'Round record: 1\n\n## Round 1\n\nMust 1: a gap — src/a.ts:1 — open\n\nverdict: converged\n' }],
    ['done on the default branch', { lines: [open], doneOnDefault: true }],
    ['claimed before the cut-off', { lines: [open], pin: '0.39.0' }],
  ];
  for (const [what, o] of silent) expect(problems(build(o)), what).toEqual([]);
  expect(convergedOverMust({ ...build({ lines: [open] }), work: {} }, 'T-1')).toEqual([]);
});

it('risk:regression a cycle that is not the last is named with --cycle, and a claim git cannot read is held to the rule and says why', () => {
  const earlier = problems(build({ cycles: [[{ lines: [line('Must', 1)] }], [{ lines: [] }]] }));
  expect(earlier).toHaveLength(1);
  expect(earlier[0].reason).toContain('finding 1.1 of cycle 1 is a Must and still open');
  expect(earlier[0].reason).toContain('accord record mark T-1 1.1 --cycle 1 and one of');
  // that cycle's verdict is written already, so the verb has no verdict to offer: it is the line to replace
  expect(earlier[0].reason).toBe(earlier[0].atDone);

  const unread = { ...build({ lines: [line('Must', 1)] }), claimPins: { 'T-1': { error: 'git log failed' } } };
  const out = problems(unread);
  expect(out).toHaveLength(1);
  expect(out[0].reason).toContain('git log failed; the claim could not be read, so this rule applies');
});

const DEFERRED = (entry: string): string => `## Deferred\n- ${entry}\n`;

it('risk:regression a Must written deferred with no line under ## Deferred is one problem at its line, at the verb and at Done, and its line clears it', () => {
  const bare = build({ lines: [line('Must', 1, 'deferred')] });
  const out = problems(bare);
  expect(out).toHaveLength(1);
  expect(out[0].line).toBe(bare.work!['T-1'].rounds!.cycles[0].rounds[0].findings[0].line);
  expect(out[0].reason).toBe(
    'finding 1.1 is a Must written deferred, but ledger.md has no ## Deferred line for it and it does not count as deferred, so the cycle does not end with verdict: converged; set its state back to open in review.md, then answer it with accord record mark T-1 1.1 and one of fixed <sha> --checked <path>:<line>, deferred --failing-case "<case>", accepted-risk "<why>", judge drop <path>:<line> "<evidence>"; or end the cycle with verdict: accepted-by-owner "<the owner\'s sentence>"',
  );
  const done = atDone(bare);
  expect(done).toHaveLength(1);
  expect(done[0]).toMatchObject({ file: REVIEW, line: out[0].line });
  expect(done[0].reason).toContain('set its state back to open in review.md');
  // the line counts with or without the case that fails
  for (const entry of ['review 1.1: the export overwrites the old file', 'review 1.1: the export overwrites the old file — failing case: two runs']) {
    expect(problems(build({ lines: [line('Must', 1, 'deferred')], ledger: DEFERRED(entry) })), entry).toEqual([]);
  }
});

it('risk:regression a deferred Must takes the ledger line of its own cycle only, and in an earlier cycle the answer is named with --cycle', () => {
  const cycles = [[{ lines: [line('Must', 1, 'deferred')] }], [{ lines: [] }]];
  expect(problems(build({ cycles, ledger: DEFERRED('review 1.1: the export overwrites the old file') }))).toEqual([]);
  const other = problems(build({ cycles, ledger: DEFERRED('review 1.1 cycle 2: the export overwrites the old file') }));
  expect(other).toHaveLength(1);
  expect(other[0].reason).toContain('finding 1.1 of cycle 1 is a Must written deferred');
  expect(other[0].reason).toContain('answer it with accord record mark T-1 1.1 --cycle 1 and one of');
});

it('risk:regression a bare deferred gives no problem on a ticket claimed before the cut-off, on a Should, or on the Must of a warn lens', () => {
  expect(problems(build({ lines: [line('Must', 1, 'deferred')], pin: '0.39.0' }))).toEqual([]);
  expect(problems(build({ lines: [line('Should', 1, 'deferred')] }))).toEqual([]);
  const review = v2Review([[{ lines: ['### Lens db', `${line('Must', 1, 'deferred')} — lens: db`, 'Lens: db ran'] }]], END);
  const mode = (m: LensMode) => problems({ ...build({ review }), lensFacts: { 'T-1': { rounds: [{ head: H(1), lenses: ['db'] }], modes: { db: m } } } });
  expect(mode('warn')).toEqual([]);
  expect(mode('block')).toHaveLength(1);
});

it('risk:regression a plan or approach record that ends converged over an open Must gives no new problem', () => {
  const snap = build({ lines: [] });
  const record = 'Round record: 1\n\n## Round 1 (whole)\n\n1. Must — a gap — open\n\nverdict: converged\n';
  const both = {
    ...snap,
    work: {
      ...snap.work,
      'T-1': { ...snap.work!['T-1'], planRounds: parseRounds('accord/tickets/T-1/plan-review.md', record, 'plan'), approachRounds: parseRounds('accord/tickets/T-1/approach-review.md', record, 'approach') },
    },
  };
  expect(problems(both)).toEqual([]);
  expect(gateDone(both, 'T-1').findings.filter((f) => f.reason.includes('does not end with verdict: converged'))).toEqual([]);
});
