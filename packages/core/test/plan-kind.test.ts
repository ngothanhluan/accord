// Whether the next plan critique round reads the whole plan or only the change: one rule over the record, printed by `accord round <id> --plan` and written into the round's heading.
import { expect, it } from 'vitest';
import { DOES_NOT_HOLD_FROM, PLAN_CAP_FROM, answersClosed, loadSnapshot, nextRound, parseRounds, placeKey, planRoundKind, roundText } from '../src/index.js';
import type { RepoSnapshot, RoundCycle } from '../src/index.js';
import { CONFIG, building } from '../../../test/helpers/lane.js';

const FILE = 'accord/tickets/T-1/plan-review.md';
const NONE = new Set<never>();

/** One round of a plan record, its findings written as `<Severity> <state>`; an empty list is the line `No findings`. */
const round = (i: number, findings: string[]): string =>
  `## Round ${i + 1} (${i === 0 ? 'whole' : 'diff'})\n\n` +
  (findings.length === 0 ? 'No findings' : findings.map((f, n) => `${n + 1}. ${f.replace(' ', ' — task 1 drops a header — ')} — rests on: ac-1`).join('\n')) +
  '\n\n';
const record = (...rounds: string[][]): string => 'Round record: 1\n\n' + rounds.map((r, i) => round(i, r)).join('');
const cycleOf = (...rounds: string[][]): RoundCycle => parseRounds(FILE, record(...rounds), 'plan').cycles[0];
const kind = (...rounds: string[][]): string => planRoundKind(cycleOf(...rounds), NONE);

function repo(plan: string | undefined, pin = '0.4.0'): RepoSnapshot {
  const files: Record<string, string> = { 'accord/config.yml': CONFIG };
  building(files, 'T-1');
  files['accord/tickets/T-1/ledger.md'] = '## Rulings\n- task 1 done abc1234\n';
  if (plan !== undefined) files[FILE] = plan;
  return { ...loadSnapshot({ files, tree: Object.keys(files) }), claimPins: { 'T-1': { pin } } };
}

it('risk:complex-branching round 1 is whole: no record, and a cycle with no round', () => {
  expect(planRoundKind(undefined, NONE)).toBe('whole');
  expect(planRoundKind(parseRounds(FILE, 'Round record: 1\n', 'plan').cycles[0], NONE)).toBe('whole');
  const second = parseRounds(FILE, record(['Should open']) + '## Closed\n', 'plan').cycles;
  expect(planRoundKind(second[second.length - 1], NONE)).toBe('whole');
});

it.each(['open', 'fixed', 'withdrawn', 'owner: "not this time"', 'unverified: no test reaches it'])('risk:complex-branching the round after one with a Must is whole, the Must %s', (state) => {
  expect(kind([`Must ${state}`])).toBe('whole');
  expect(kind([], [`Must ${state}`, 'Should open'])).toBe('whole');
});

it.each(['open', 'unverified: no test reaches it', 'does not hold: src/export.ts:1', 'accepted risk: rare'])(
  'risk:complex-branching a Must of an earlier round that reads %s and no answer closes keeps the next round whole',
  (state) => {
    expect(kind([`Must ${state}`], ['Should open'])).toBe('whole');
    expect(kind([`Must ${state}`], ['Should open'], [])).toBe('whole');
  },
);

it.each(['fixed', 'withdrawn', 'owner: "not this time"', 'repeated as 2.1'])('risk:complex-branching a Must of an earlier round that reads %s no longer asks for the whole plan', (state) => {
  expect(kind([`Must ${state}`], ['Should open'])).toBe('diff');
});

it('risk:complex-branching after a round with only a Should, or with no finding, the next is diff', () => {
  expect(kind(['Should open'])).toBe('diff');
  expect(kind([])).toBe('diff');
  expect(kind(['Should open'], ['Nice open'])).toBe('diff');
});

it('risk:complex-branching a finding an answer closed is not open, but still makes the round right after it whole', () => {
  const after = cycleOf(['Must does not hold: src/export.ts:1'], []);
  expect(planRoundKind(after, new Set(after.rounds[0].findings))).toBe('diff');
  const right = cycleOf(['Must does not hold: src/export.ts:1']);
  expect(planRoundKind(right, new Set(right.rounds[0].findings))).toBe('whole');
});

it('risk:complex-branching accord round --plan prints the kind after the line that names the round, from the answers of the record', () => {
  expect(roundText(nextRound(repo(undefined), 'T-1', 'plan'))).toBe('Round: 1 of 5\nKind: whole\nCycle: 1\n');
  expect(roundText(nextRound(repo(record(['Should open'])), 'T-1', 'plan'))).toBe('Round: 2 of 5\nKind: diff\nCycle: 1\n');
  expect(nextRound(repo(record(['Must fixed'])), 'T-1', 'plan').planKind).toBe('whole');

  // A `does not hold` answer closes its Must only when the host found the place: with no fact the Must is still open, and the next round reads the whole plan.
  const snapshot = repo(record(['Must does not hold: src/export.ts:1'], []), DOES_NOT_HOLD_FROM);
  const many: RepoSnapshot = { ...snapshot, config: { ...snapshot.config!, strictness: { rounds: { plan: '5' } } } };
  expect(answersClosed(many, 'T-1', 'plan', 0).size).toBe(0);
  expect(nextRound(many, 'T-1', 'plan')).toMatchObject({ kind: 'next', round: 3, planKind: 'whole' });
  const found: RepoSnapshot = { ...many, places: { 'T-1': { [placeKey('src/export.ts', 1)]: true } } };
  expect(nextRound(found, 'T-1', 'plan')).toMatchObject({ kind: 'next', round: 3, planKind: 'diff' });
});

it('risk:regression a stop, a refusal, an approach round and a review round print no Kind line', () => {
  const stop = nextRound(repo(record(['Should open'], ['Should open'], ['Should open'])), 'T-1', 'plan');
  expect(stop.kind).toBe('stop');
  const refused = nextRound(repo(record(['Should open']) + 'verdict: converged\n'), 'T-1', 'plan');
  expect(refused.kind).toBe('refused');
  const approach = nextRound(repo(undefined), 'T-1', 'approach');
  const review = nextRound(repo(undefined), 'T-1', 'review');
  expect([approach.kind, review.kind]).toEqual(['next', 'next']);
  for (const answer of [stop, refused, approach, review]) {
    expect(answer.planKind).toBeUndefined();
    expect(roundText(answer)).not.toContain('Kind:');
  }
  // The scoped re-check of the one-round rules is a next answer of a plan record: it gets the line as any other.
  const recheck = nextRound(repo(record(['Should fixed']).replace('rests on: ac-1', 'risk: data-loss'), '0.24.0'), 'T-1', 'plan');
  expect(recheck.recheck).toEqual(['1.1']);
  expect(roundText(recheck)).toContain('Round: 2 of 2\nKind: diff\nCycle: 1\n');
});

it('risk:regression the cut-off pin prints the kind with the Critics line at round 1', () => {
  expect(roundText(nextRound(repo(undefined, PLAN_CAP_FROM), 'T-1', 'plan'))).toBe('Round: 1 of 3\nKind: whole\nCycle: 1\nCritics: plan checker\n');
});
