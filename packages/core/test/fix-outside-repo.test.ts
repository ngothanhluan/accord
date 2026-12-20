// A finding located in another repository of a slice is judged by that repository, not by this repository's fix diff: it is never called outside the diff it cannot be in, and the evidence count
// matches a place only against a place of the same repository.
import { expect, it } from 'vitest';
import { FIX_RECORD_FROM, gateDone } from '../src/index.js';
import type { RangeCommit, RepoSnapshot } from '../src/index.js';
import { evidenceCount } from '../src/round/evidence.js';
import { fixOutside } from '../src/round/fix.js';
import { placedRounds } from '../src/round/scope.js';
import { workOf } from '../src/gate/work.js';
import { commit, facts, scopeSnapshot, v2Review } from '../../../test/helpers/review-v2.js';
import type { RoundSpec } from '../../../test/helpers/review-v2.js';

const RULE = 'gate.fix-outside-open';
const FIXED = 'Must 1 [patch]: the writer drops the header — src/a.ts:3 — fixed in abc1234 — checked: src/a.ts:3 — addressed: src/a.ts:5';
const at = (place: string): string => `Should 1 [patch]: a cell is wrong — ${place} — open`;

const build = (rounds: RoundSpec[], ranges: RangeCommit[][]): RepoSnapshot => {
  const snap = scopeSnapshot({ review: v2Review([rounds]), facts: facts(ranges) });
  return { ...snap, claimPins: { 'T-1': { pin: FIX_RECORD_FROM } } };
};
const rows = (snap: RepoSnapshot): string[] => gateDone(snap, 'T-1').findings.filter((f) => f.rule === RULE).map((f) => f.reason);
const secondRound = (place: string): RepoSnapshot => build([{ lines: [FIXED] }, { lines: [at(place)] }], [[commit(['src/a.ts'])], []]);

it('risk:regression a re-review finding located in another repository is not outside this repository fix diff', () => {
  const snap = secondRound('web:src/z.ts:3');
  expect(rows(snap)).toEqual([]);
  const rec = workOf(snap, 'T-1')!.rounds!;
  const second = placedRounds(rec)[1];
  expect(second.round.findings[0]).toMatchObject({ repo: 'web', file: 'src/z.ts' });
  expect(fixOutside(snap, 'T-1', second, second.round.findings[0])).toBe(false);
});

it('risk:regression a re-review finding located here outside the fix diff keeps the report it had', () => {
  const snap = secondRound('src/z.ts:3');
  const reasons = rows(snap);
  expect(reasons).toHaveLength(1);
  expect(reasons[0]).toContain('round 2');
  expect(reasons[0]).toContain('src/z.ts');
  const second = placedRounds(workOf(snap, 'T-1')!.rounds!)[1];
  expect(fixOutside(snap, 'T-1', second, second.round.findings[0])).toBe(true);
});

it('risk:regression the evidence count matches a place of the same repository only', () => {
  // round 4 reviews code a merge added to src/m.ts: the count of a place in this repository starts there
  const merge = commit(['src/m.ts'], 'merge');
  const rounds: RoundSpec[] = [{ lines: [] }, { lines: [] }, { lines: [] }, { lines: [] }, { lines: [at('src/m.ts:1'), at('web:src/m.ts:1')], mark: 'added' }];
  const snap = scopeSnapshot({ review: v2Review([rounds]), facts: facts([[], [], [], [merge], []]) });
  const placed = placedRounds(workOf(snap, 'T-1')!.rounds!);
  const last = placed[4];
  const none = (): boolean => false;
  const here = evidenceCount(placed, [[], [], [], [merge], []], last, 'src/m.ts', 'T-1', none);
  const there = evidenceCount(placed, [[], [], [], [merge], []], last, 'src/m.ts', 'T-1', none, 'web');
  const again = evidenceCount(placed, [[], [], [], [merge], []], last, 'src/m.ts', 'T-1', none, 'web');
  expect(here).toBe(1);
  expect(there).toBe(5);
  expect(again).toBe(there);
  // a repository other than the one the merge changed counts from the first round whatever the path
  expect(evidenceCount(placed, [[], [], [], [merge], []], last, 'src/other.ts', 'T-1', none, 'api')).toBe(5);
});
