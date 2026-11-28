// Backlog 999.60, 10-ac-11 (the lens form), D-06 of Phase 11: from LENS_MARK_FROM a review finding records the lens it came from, built-in lenses included, and `accord round` and `accord gate done` accept a built-in
// lens mark with no `on_finding` mode (the finding blocks as any built-in finding does). A ticket claimed before it reads the mark as at 0.23.1: a built-in lens's finding carries no mark. A team lens mark keeps its Phase 11 rule.
import { expect, it } from 'vitest';
import { LENS_MARK_FROM, LENSES_FROM, gateDone, lensDeferred, lensFindings, lensMarkProblems, nextRound } from '../src/index.js';
import type { LensFacts, LensMode, RepoSnapshot } from '../src/index.js';
import { claimedUnder, facts, H, scopeSnapshot, v2Review } from '../../../test/helpers/review-v2.js';
import type { RoundSpec } from '../../../test/helpers/review-v2.js';

const ran = 'Lens: db ran';

/** A review snapshot claimed under `pin`: `lenses[j - 1]` is what the package of the j-th round printed, `modes` the lens files' `on_finding`; `fact: null` leaves the host's lens fact out. */
function build(o: { cycles: RoundSpec[][]; lenses: string[][]; modes?: Record<string, LensMode>; pin: string; fact?: LensFacts | null }): RepoSnapshot {
  const count = o.cycles.flat().length;
  const snap = scopeSnapshot({ review: v2Review(o.cycles), facts: facts(Array.from({ length: count }, () => [])) });
  const claimed = claimedUnder(snap, o.pin);
  if (o.fact === null) return claimed;
  const fact: LensFacts = o.fact ?? { rounds: Array.from({ length: count }, (_, j) => ({ head: H(j + 1), lenses: o.lenses[j] ?? [] })), modes: o.modes ?? { db: 'ask' } };
  return { ...claimed, lensFacts: { 'T-1': fact } } as RepoSnapshot;
}
const line = (severity: 'Must' | 'Should', n: number, lens: string): string => `${severity} ${n}: a query is built from a string — src/db/x.ts:3 — open — rests on: ac-1 — lens: ${lens}`;
const marks = (snap: RepoSnapshot) => lensMarkProblems(snap, 'T-1');

it('@test:lens-mark-builtin-cutoff LENS_MARK_FROM is 0.24.0, the release that records the lens of each review finding (999.60)', () => {
  expect(LENS_MARK_FROM).toBe('0.24.0');
});

it('risk:regression from LENS_MARK_FROM a built-in lens mark is no record problem, with the host fact or without it (999.60)', () => {
  for (const name of ['intent', 'quality', 'security', 'integration', 'both', 'ui']) {
    const withFact = build({ cycles: [[{ lines: [line('Must', 1, name), ran] }]], lenses: [['db']], pin: LENS_MARK_FROM });
    expect(marks(withFact), name).toEqual([]);
    const noFact = build({ cycles: [[{ lines: [line('Must', 1, name), ran] }]], lenses: [['db']], pin: LENS_MARK_FROM, fact: null });
    expect(marks(noFact), name).toEqual([]);
  }
});

it('risk:regression a built-in lens mark is no on_finding mode: the finding blocks as a built-in finding does, even for ui in a round that printed the ui lens (999.60)', () => {
  // the round printed ui, and a (hypothetical) fact gives it the mode warn: the mark must not turn the finding into a warning
  const snap = build({ cycles: [[{ lines: [line('Must', 1, 'ui'), 'Lens: ui ran'] }]], lenses: [['ui']], modes: { ui: 'warn' }, pin: LENS_MARK_FROM });
  expect(lensFindings(snap, 'T-1')).toEqual([]);
  expect(lensDeferred(snap, 'T-1', 0).size).toBe(0);
  const answer = nextRound(snap, 'T-1', 'review');
  expect(answer).not.toHaveProperty('warn');
  expect(answer.reasons.join('\n')).not.toContain('built-in lens');
  expect(gateDone(snap, 'T-1').findings.filter((f) => f.rule === 'gate.review-rounds' && f.reason.includes('built-in lens'))).toEqual([]);
});

it('risk:regression a ticket claimed under 0.23.1 is refused a built-in lens mark with the text of 0.23.1 (10-ac-11, 999.60)', () => {
  expect(LENSES_FROM).toBe('0.23.0');
  for (const name of ['both', 'ui']) {
    const old = build({ cycles: [[{ lines: [line('Must', 1, name), ran] }]], lenses: [['db']], pin: '0.23.1' });
    const found = marks(old);
    expect(found, name).toHaveLength(1);
    expect(found[0].reason, name).toContain(`lens ${name} is a built-in lens, and a built-in lens's finding carries no lens mark; remove " — lens: ${name}"`);
  }
});

it('risk:regression a team lens mark keeps its Phase 11 rule after LENS_MARK_FROM: honoured for a lens the round printed, refused for one with no file (Ruling R12)', () => {
  const printed = build({ cycles: [[{ lines: [line('Must', 1, 'db'), ran] }]], lenses: [['db']], modes: { db: 'warn' }, pin: LENS_MARK_FROM });
  expect(marks(printed)).toEqual([]);
  expect(lensFindings(printed, 'T-1')).toHaveLength(1);
  const missing = build({ cycles: [[{ lines: [line('Must', 1, 'perf'), ran] }]], lenses: [['db']], modes: { db: 'warn' }, pin: LENS_MARK_FROM });
  expect(marks(missing)).toHaveLength(1);
  expect(marks(missing)[0].reason).toContain('no lens perf exists at the default branch (accord/lenses/perf.md)');
});
