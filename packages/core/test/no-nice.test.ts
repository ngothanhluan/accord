// Phase 10 D-14, 10-ac-20, 10-ac-11: no Nice is recorded at approach, plan or review for a ticket claimed at or after NO_NICE_FROM, and `accord round` asks for none. Nice is already left out of every count (round/next.ts roundCount), so
// the counting cases here pin today's behaviour; the one change is the reason of the grounds rule, which no longer tells the session to write an ungrounded Should as a Nice.
import { expect, it } from 'vitest';
import { NO_NICE_FROM, nextRound, parseRounds, recordProblems, roundCount } from '../src/index.js';
import type { RepoSnapshot } from '../src/index.js';
import { groundsProblems } from '../src/round/grounds.js';
import { claimedUnder, facts, scopeSnapshot, v2Review } from '../../../test/helpers/review-v2.js';
import type { RoundSpec } from '../../../test/helpers/review-v2.js';

const nice = (n: number, state = 'deferred'): string => `Nice ${n} [patch]: a smaller name — src/a.ts:1 — ${state}`;
const should = (n: number, ...marks: string[]): string => `Should ${n} [patch]: a comma is not quoted — src/a.ts:1 — open${marks.map((m) => ' — ' + m).join('')}`;
const none = (n: number): [][] => Array.from({ length: n }, () => []);
/** A review snapshot of T-1 whose record is read with no record pin (so under the older grounds rule), claimed under `pin`. */
const review = (rounds: RoundSpec[], pin: string): RepoSnapshot => claimedUnder(scopeSnapshot({ review: v2Review([rounds]), facts: facts(none(rounds.length)) }), pin);

// the reason of the older grounds rule at b4477211 (0.23.1), word for word: the line it ends on is what a ticket claimed before NO_NICE_FROM keeps
const OLD_REASON =
  'round 3 of cycle 1, finding 1: from round 3 a Should needs a ticket line it rests on (rests on: ac-<n>, D-<nn>, Veto "<quote>" or Intent "<quote>", a line the ticket holds, a quote of at least three words) or test: or command:; otherwise it is a Nice';
const DEFERRED_ENDING = 'otherwise write it deferred and add under ## Deferred in the ledger: - review <round>.<n>[ cycle <k>]: <finding> — failing case: <case>';

it('risk:regression the grounds reason reads NO_NICE_FROM as 0.24.0, the release that stops recording Nice findings (10-ac-20, D-14)', () => {
  expect(NO_NICE_FROM).toBe('0.24.0');
});

it('risk:regression a ticket claimed under 0.23.1 keeps the reason of the older grounds rule, word for word (10-ac-11, 10-ac-20, D-14)', () => {
  const snap = review([{ lines: [] }, { lines: [] }, { lines: [should(1)] }], '0.23.1');
  expect(groundsProblems(snap, 'T-1', 'review').map((p) => p.reason)).toEqual([OLD_REASON]);
});

it('risk:regression a ticket claimed at 0.24.0 or later is told to write an ungrounded Should deferred with its ledger line, never that it is a Nice, whatever the record pin says (10-ac-20, D-14)', () => {
  for (const pin of ['0.24.0', '0.30.0']) {
    const reasons = groundsProblems(review([{ lines: [] }, { lines: [] }, { lines: [should(1)] }], pin), 'T-1', 'review').map((p) => p.reason);
    expect(reasons, pin).toEqual([OLD_REASON.replace('otherwise it is a Nice', DEFERRED_ENDING)]);
    expect(reasons.join(' '), pin).not.toMatch(/\bNice\b/);
  }
});

it('risk:regression a review record whose round 1 holds only Nice lines counts no Must or Should, so two such rounds stop nothing (10-ac-20, D-14)', () => {
  const snap = review([{ lines: [nice(1), nice(2)] }, { lines: [nice(1)] }], NO_NICE_FROM);
  const rounds = parseRounds('accord/tickets/T-1/review.md', 'Round record: 2\n\n## Round 1 head abc1234\n\n' + [nice(1), nice(2)].join('\n') + '\n', 'review').cycles[0].rounds;
  expect(rounds.map((r) => roundCount(r))).toEqual([0]);
  const answer = nextRound(snap, 'T-1', 'review');
  expect(answer).toMatchObject({ kind: 'next', round: 3, reasons: [] });
});

it('risk:regression a review record with no Nice line anywhere has no record problem, and a round that holds only No findings is a round (10-ac-20, D-14)', () => {
  const snap = review([{ lines: [should(1, 'rests on: ac-1')] }, { lines: [] }], NO_NICE_FROM);
  expect(recordProblems(snap, 'T-1', 'review')).toEqual([]);
});

it('risk:parsing an approach or plan round that holds only a Nice line is a round with a finding, not "a round with no finding" (10-ac-20, D-14)', () => {
  for (const kind of ['approach', 'plan'] as const) {
    const rec = parseRounds(`accord/tickets/T-1/${kind}-review.md`, 'Round record: 1\n\n## Round 1 (whole)\n\n1. Nice — a smaller way to name the flag — deferred\n', kind);
    expect(rec.unreadable, kind).toEqual([]);
    expect(rec.cycles[0].rounds[0].findings.map((f) => f.severity), kind).toEqual(['Nice']);
    expect(roundCount(rec.cycles[0].rounds[0]), kind).toBe(0);
  }
});
