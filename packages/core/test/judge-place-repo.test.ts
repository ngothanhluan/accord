// A judge drop names the place that shows a finding false; in a slice that place can be in the sibling repository (`web:src/a.ts:4`). The host's place fact for it is keyed by the repository and the place,
// and a place with no fact is not known to be missing, so it raises no finding and does not close the finding either.
import { expect, it } from 'vitest';
import { JUDGE_FROM, judgeDropped, judgeProblems, parseRounds, placeKey } from '../src/index.js';
import type { RepoSnapshot } from '../src/index.js';
import { claimedUnder, scopeSnapshot, v2Review } from '../../../test/helpers/review-v2.js';

const WHY = 'the guard returns early';
const line = (place: string): string => `Should 1 [patch]: the comma is not quoted — src/a.ts:4 — dropped by judge: ${place} "${WHY}" — rests on: ac-1`;
const first = 'Should 1 [patch]: the comma is not quoted — src/a.ts:4 — open — rests on: ac-1 — judge: holds';

function repo(place: string, places?: Record<string, boolean>): RepoSnapshot {
  const snapshot = claimedUnder(scopeSnapshot({ lane: 'M', review: v2Review([[{ lines: [first] }, { lines: [line(place)] }]]) }), JUDGE_FROM);
  return places === undefined ? snapshot : { ...snapshot, places: { 'T-1': places } };
}

it('risk:regression a judge drop naming a place in another repository reads with its repository, and the fact is keyed by repository and place', () => {
  const record = parseRounds('review.md', v2Review([[{ lines: [line('web:src/a.ts:4')] }]]), 'review');
  expect(record.unreadable).toEqual([]);
  expect(record.cycles[0].rounds[0].findings[0].dropped).toEqual({ repo: 'web', file: 'src/a.ts', line: 4, evidence: WHY });
  expect(placeKey('src/a.ts', 4, 'web')).toBe('web:src/a.ts:4');
  expect(placeKey('src/a.ts', 4)).toBe('src/a.ts:4');

  // the sibling place exists: the finding is closed; a fact for the same path in this repository does not answer for it
  expect(judgeDropped(repo('web:src/a.ts:4', { 'web:src/a.ts:4': true }), 'T-1', 0).size).toBe(1);
  expect(judgeDropped(repo('web:src/a.ts:4', { 'src/a.ts:4': true }), 'T-1', 0).size).toBe(0);
  // the sibling place is missing: the refusal names it with its repository
  const gone = judgeProblems(repo('web:src/a.ts:4', { 'web:src/a.ts:4': false }), 'T-1');
  expect(gone).toHaveLength(1);
  expect(gone[0].reason).toContain('dropped by judge: web:src/a.ts:4');
  // no fact: nothing is known to be missing, so nothing is raised, and the finding is not closed either
  const unknown = repo('web:src/a.ts:4');
  expect(judgeProblems(unknown, 'T-1')).toEqual([]);
  expect(judgeDropped(unknown, 'T-1', 0).size).toBe(0);
});

it('risk:regression a judge drop naming a place in this repository behaves as it did', () => {
  const record = parseRounds('review.md', v2Review([[{ lines: [line('src/a.ts:4')] }]]), 'review');
  expect(record.cycles[0].rounds[0].findings[0].dropped).toEqual({ file: 'src/a.ts', line: 4, evidence: WHY });
  expect(judgeDropped(repo('src/a.ts:4', { 'src/a.ts:4': true }), 'T-1', 0).size).toBe(1);
  const gone = judgeProblems(repo('src/a.ts:4', { 'src/a.ts:4': false }), 'T-1');
  expect(gone).toHaveLength(1);
  expect(gone[0].reason).toContain('dropped by judge: src/a.ts:4,');
  expect(judgeProblems(repo('src/a.ts:4'), 'T-1')).toEqual([]);
});
