// A lens whose paths are all `<repo>:` entries is printed for another repository's changes, which this repository's round cannot see, so a `— lens:` mark naming it is taken as written (P20 WR-02).
import { expect, it } from 'vitest';
import { LENS_MARK_FROM, lensMarkProblems } from '../src/index.js';
import type { LensFacts, LensMode, RepoSnapshot } from '../src/index.js';
import { claimedUnder, facts, scopeSnapshot, v2Review } from '../../../test/helpers/review-v2.js';
import type { RoundSpec } from '../../../test/helpers/review-v2.js';

const line = (n: number, lens: string): string => `Must ${n}: a query is built from a string — src/db/x.ts:3 — open — rests on: ac-1 — lens: ${lens}`;

/** A review snapshot with one round per entry of `lenses` (what that round's package printed), the host fact's `modes` and `otherRepoOnly`. */
function build(o: { rounds: RoundSpec[]; lenses: string[][]; modes: Record<string, LensMode>; otherRepoOnly?: string[] }): RepoSnapshot {
  const snap = scopeSnapshot({ review: v2Review([o.rounds]), facts: facts(o.rounds.map(() => [])) });
  const fact: LensFacts = {
    rounds: o.rounds.map((_, j) => ({ head: (j + 1).toString(16).padStart(40, '0'), lenses: o.lenses[j] ?? [] })),
    modes: o.modes,
    ...(o.otherRepoOnly === undefined ? {} : { otherRepoOnly: o.otherRepoOnly }),
  };
  return { ...claimedUnder(snap, LENS_MARK_FROM), lensFacts: { 'T-1': fact } } as RepoSnapshot;
}

it('risk:regression a mark naming a lens of another repository is no record problem in a round that printed no team lens or printed another lens (P20 WR-02)', () => {
  const none = build({ rounds: [{ lines: [line(1, 'api-check'), 'Lens: db ran'] }], lenses: [[]], modes: { 'api-check': 'ask', db: 'ask' }, otherRepoOnly: ['api-check'] });
  expect(lensMarkProblems(none, 'T-1')).toEqual([]);
  const other = build({ rounds: [{ lines: [line(1, 'api-check'), 'Lens: db ran'] }], lenses: [['db']], modes: { 'api-check': 'ask', db: 'ask' }, otherRepoOnly: ['api-check'] });
  expect(lensMarkProblems(other, 'T-1')).toEqual([]);
});

it('risk:regression a lens with a local entry keeps the printed checks, and a mark naming a lens with no file is still refused (P20 WR-02)', () => {
  const local = build({ rounds: [{ lines: [line(1, 'db'), 'Lens: db ran'] }], lenses: [[]], modes: { db: 'ask', 'api-check': 'ask' }, otherRepoOnly: ['api-check'] });
  const found = lensMarkProblems(local, 'T-1');
  expect(found).toHaveLength(1);
  expect(found[0].reason).toContain('printed no team lens');
  const missing = build({ rounds: [{ lines: [line(1, 'perf'), 'Lens: db ran'] }], lenses: [['db']], modes: { db: 'ask', 'api-check': 'ask' }, otherRepoOnly: ['api-check'] });
  const gone = lensMarkProblems(missing, 'T-1');
  expect(gone).toHaveLength(1);
  expect(gone[0].reason).toContain('no lens perf exists at the default branch (accord/lenses/perf.md)');
});
