// Phase 10 D-11, 10-ac-15, 10-ac-11: the judge before a review fix. A fresh accord-judge checks each new Must or Should of a review round, and the session records its verdict on the finding's line: ` — judge: holds`, ` — judge: unclear`, or the state
// `dropped by judge: <path>:<line> "<evidence>"`. A dropped finding whose place exists is closed and gets no executor; a dropped data-loss or security finding keeps blocking until the owner's words are on its line; a new Must or Should with no verdict is refused
// before the next round and at Done. A ticket claimed under 0.23.1 needs no verdict and reads no dropped state, and a lane S ticket needs none.
import { expect, it } from 'vitest';
import { JUDGE_FROM, judgeBlocking, judgeDropped, judgeProblems, nextRound, parseRounds, placeKey, recordProblems, roundText } from '../src/index.js';
import type { RepoSnapshot } from '../src/index.js';
import { reviewRounds } from '../src/gate/rounds.js';
import { deferredFor } from '../src/round/next.js';
import { claimedUnder, scopeSnapshot, v2Review } from '../../../test/helpers/review-v2.js';

const WHY = 'the caller trims the input first';
const DROP = `dropped by judge: src/a.ts:9 "${WHY}"`;
const OWNER = 'owner: "the owner keeps the guard: the export is a copy"';
/** A version 2 review finding line of the sandbox record; a finding of round 2 or later rests on a ticket line. */
const f = (severity: 'Must' | 'Should' | 'Nice', n: number, state: string, ...marks: string[]): string =>
  `${severity} ${n} [patch]: the comma is not quoted — src/a.ts:4 — ${state}${['rests on: ac-1', ...marks].map((m) => ' — ' + m).join('')}`;
const verdictVerbs = 'a fresh accord-judge checks each new Must or Should before any fix';

interface Opts {
  pin?: string;
  lane?: 'M' | 'S';
  places?: Record<string, boolean>;
}
/** A ticket whose review.md holds `rounds` (one array of finding lines per round), claimed under `pin` (the cut-off by default), with the host's place facts when `places` is given. */
function repo(rounds: string[][], { pin = JUDGE_FROM, lane = 'M', places }: Opts = {}): RepoSnapshot {
  const snapshot = claimedUnder(scopeSnapshot({ lane, review: v2Review([rounds.map((lines) => ({ lines }))]) }), pin);
  return places === undefined ? snapshot : { ...snapshot, places: { 'T-1': places } };
}
const here = { [placeKey('src/a.ts', 9)]: true };
const gone = { [placeKey('src/a.ts', 9)]: false };

it('risk:regression the judge cut-off is 0.24.0 (10-ac-15, D-11)', () => {
  expect(JUDGE_FROM).toBe('0.24.0');
});

it('risk:parsing the dropped state is read with its file, line and evidence, and the judge and owner marks beside it (10-ac-15, D-11)', () => {
  const record = parseRounds('review.md', v2Review([[{ lines: [f('Must', 1, DROP, 'risk: data-loss', OWNER), f('Should', 2, 'open', 'judge: holds'), f('Should', 3, 'open', 'judge: unclear')] }]]), 'review');
  expect(record.unreadable).toEqual([]);
  const [dropped, holds, unclear] = record.cycles[0].rounds[0].findings;
  expect(dropped).toMatchObject({ n: 1, state: 'dropped', dropped: { file: 'src/a.ts', line: 9, evidence: WHY }, risk: 'data-loss', owner: 'the owner keeps the guard: the export is a copy' });
  expect(holds).toMatchObject({ n: 2, state: 'open', judge: 'holds' });
  expect(unclear).toMatchObject({ n: 3, state: 'open', judge: 'unclear' });
});

it('risk:parsing a dropped state with no quoted evidence, a placeholder place or a dash in its evidence is a record problem (10-ac-15, D-11)', () => {
  for (const state of ['dropped by judge: src/a.ts:9', `dropped by judge: <path>:9 "${WHY}"`, 'dropped by judge: src/a.ts:9 "it is fine — the caller trims it"', 'dropped by judge: src/a.ts "no line"']) {
    const record = parseRounds('review.md', v2Review([[{ lines: [f('Must', 1, state)] }]]), 'review');
    expect(record.unreadable, state).toHaveLength(2); // the finding line, and the round that holds no finding
    expect(record.unreadable[1].reason, state).toContain('a finding of a version 2 record reads');
  }
});

it('risk:regression a finding the judge dropped is closed when its place exists: it gets no executor and leaves the count that stops the loop (10-ac-15, D-11)', () => {
  // round 1 and round 2 each report one Should: a count that did not fall stops the loop, unless round 2's finding is closed
  const rounds = [[f('Should', 1, 'open', 'judge: holds')], [f('Should', 1, DROP)]];
  const closed = repo(rounds, { places: here });
  expect(judgeDropped(closed, 'T-1', 0).size).toBe(1);
  expect(deferredFor(closed, 'T-1', 'review', 0).size).toBe(1);
  expect(judgeProblems(closed, 'T-1')).toEqual([]);
  expect(recordProblems(closed, 'T-1', 'review')).toEqual([]);
  expect(nextRound(closed, 'T-1', 'review').kind).toBe('next');
  const stop = nextRound(repo(rounds, { places: undefined }), 'T-1', 'review');
  expect(stop.kind, 'with no place fact the finding is not known to be closed').toBe('stop');
  expect(roundText(stop)).toContain('the count did not fall');
});

it('risk:security a dropped finding whose place does not exist is refused naming the finding and the place, and is not closed (10-ac-15, D-11, T-10-12)', () => {
  const snapshot = repo([[f('Should', 1, 'open', 'judge: holds')], [f('Should', 1, DROP)]], { places: gone });
  expect(judgeDropped(snapshot, 'T-1', 0).size).toBe(0);
  const problems = judgeProblems(snapshot, 'T-1');
  expect(problems).toHaveLength(1);
  expect(problems[0].reason).toContain('2.1');
  expect(problems[0].reason).toContain('src/a.ts:9');
  const answer = nextRound(snapshot, 'T-1', 'review');
  expect(answer.kind).toBe('refused');
  expect(roundText(answer)).toContain('2.1 is dropped by judge: src/a.ts:9, and that place does not exist in the working tree');
});

it('risk:regression a ticket claimed under 0.23.1 reads no dropped state and asks for no verdict: the segment is a line accord cannot read, as it was (10-ac-11)', () => {
  const snapshot = repo([[f('Must', 1, DROP)]], { pin: '0.23.1', places: here });
  expect(judgeDropped(snapshot, 'T-1', 0).size).toBe(0);
  expect(judgeProblems(snapshot, 'T-1')).toEqual([]);
  expect(recordProblems(snapshot, 'T-1', 'review').map((p) => p.reason).join('\n')).toContain('a finding of a version 2 record reads <Severity> <n>[ [class]]: <finding> — <path>[:<line>] or none — open, fixed in <sha> or deferred');
  const marked = repo([[f('Should', 1, 'open', 'judge: holds')]], { pin: '0.23.1' });
  expect(recordProblems(marked, 'T-1', 'review').map((p) => p.reason).join('\n')).toContain('a finding of a version 2 record reads');
  const unmarked = repo([[f('Should', 1, 'open')]], { pin: '0.23.1' });
  expect(recordProblems(unmarked, 'T-1', 'review')).toEqual([]);
  expect(roundText(nextRound(unmarked, 'T-1', 'review'))).not.toContain('needs a verdict');
  expect(reviewRounds(unmarked, 'T-1')).toEqual([]);
});

it('risk:regression a new Must or Should with no judge verdict is refused by name before the next round, and a verdict of holds or unclear lets the round go on (10-ac-15, D-11)', () => {
  const bare = repo([[f('Should', 1, 'open')]]);
  const problems = judgeProblems(bare, 'T-1');
  expect(problems).toHaveLength(1);
  expect(problems[0].reason).toBe(`1.1 needs a verdict: ${verdictVerbs}`);
  const answer = nextRound(bare, 'T-1', 'review');
  expect(answer.kind).toBe('refused');
  expect(roundText(answer)).toBe(`refused: 1.1 needs a verdict: ${verdictVerbs}\n`);
  expect(roundText(answer)).not.toContain('(D-');
  for (const verdict of ['judge: holds', 'judge: unclear']) {
    const judged = repo([[f('Must', 1, 'open', verdict)]]);
    expect(judgeProblems(judged, 'T-1'), verdict).toEqual([]);
    expect(nextRound(judged, 'T-1', 'review').kind, verdict).toBe('next');
  }
});

it('risk:regression a carried finding, a finding with the re-review answer, one answered ambiguous and a Nice need no verdict, and a new finding of a later round does (10-ac-15, D-11)', () => {
  const rounds = [
    [f('Should', 1, 'open', 'judge: holds'), f('Should', 2, 'fixed in abc1234', 'checked: src/a.ts:4', 'addressed: src/a.ts:4'), f('Nice', 3, 'open')],
    [f('Should', 1, 'open', 'carried from 1.1'), f('Should', 2, 'ambiguous ac-2: built "the count excludes drafts"'), f('Should', 3, 'open')],
  ];
  const problems = judgeProblems(repo(rounds), 'T-1');
  expect(problems.map((p) => p.reason)).toEqual([`2.3 needs a verdict: ${verdictVerbs}`]);
});

it('risk:regression only the last cycle needs verdicts: a finding of an earlier cycle was judged back then (10-ac-15, D-11)', () => {
  const review = v2Review([[{ lines: [f('Should', 1, 'open')] }], [{ lines: [f('Should', 1, 'open')] }]]);
  const snapshot = claimedUnder(scopeSnapshot({ lane: 'M', review }), JUDGE_FROM);
  expect(judgeProblems(snapshot, 'T-1').map((p) => p.reason)).toEqual([`1.1 of cycle 2 needs a verdict: ${verdictVerbs}`]);
});

it('risk:regression a lane S ticket needs no verdict (10-ac-15, D-11)', () => {
  const snapshot = repo([[f('Should', 1, 'open')]], { lane: 'S' });
  expect(judgeProblems(snapshot, 'T-1')).toEqual([]);
  expect(roundText(nextRound(snapshot, 'T-1', 'review'))).not.toContain('needs a verdict');
});

it('risk:security a data-loss or security finding the judge dropped keeps blocking until the owner words are on its line (10-ac-15, D-11, T-10-11)', () => {
  for (const risk of ['risk: data-loss', 'risk: security']) {
    const waits = repo([[f('Must', 1, DROP, risk)]], { places: here });
    expect(judgeBlocking(waits, 'T-1', 0).map((w) => w.name), risk).toEqual(['1.1']);
    expect(judgeDropped(waits, 'T-1', 0).size, risk).toBe(0);
    const answer = nextRound(waits, 'T-1', 'review');
    expect(answer.kind, risk).toBe('stop');
    const text = roundText(answer);
    expect(text.startsWith('stop: report to owner\n'), risk).toBe(true);
    expect(text, risk).toContain('1.1 was dropped by the judge');
    expect(text, risk).toContain('it waits for the owner');
    expect(reviewRounds(waits, 'T-1').map((d) => d.reason), risk).toEqual([expect.stringContaining('waits for the owner')]);

    const answered = repo([[f('Must', 1, DROP, risk, OWNER)]], { places: here });
    expect(judgeBlocking(answered, 'T-1', 0), risk).toEqual([]);
    expect(judgeDropped(answered, 'T-1', 0).size, risk).toBe(1);
    expect(nextRound(answered, 'T-1', 'review').kind, risk).toBe('next');
    expect(reviewRounds(answered, 'T-1'), risk).toEqual([]);
  }
});

it('risk:security a dropped finding that carries a risk finding on is held as the risk finding is (10-ac-15, D-11, T-10-11)', () => {
  const snapshot = repo([[f('Must', 1, 'open', 'risk: data-loss', 'judge: holds')], [f('Must', 1, DROP, 'carried from 1.1')]], { places: here });
  expect(judgeBlocking(snapshot, 'T-1', 0).map((w) => w.name)).toEqual(['2.1']);
  expect(judgeDropped(snapshot, 'T-1', 0).size).toBe(0);
});

it('risk:regression Done reads the same rule: a finding with no verdict is one finding at its line, and a dropped finding with its place is none (10-ac-15, D-11)', () => {
  const bare = reviewRounds(repo([[f('Should', 1, 'open')]]), 'T-1');
  expect(bare).toHaveLength(1);
  expect(bare[0].reason).toBe(`1.1 needs a verdict: ${verdictVerbs}`);
  expect(bare[0].line).toBe(5);
  expect(reviewRounds(repo([[f('Should', 1, DROP)]], { places: here }), 'T-1')).toEqual([]);
});
