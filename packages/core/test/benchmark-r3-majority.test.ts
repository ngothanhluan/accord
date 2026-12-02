import { describe, expect, it } from 'vitest';

type Verdict = { verdict: string; finding: number | null; evidence: string };
type Sample = Record<string, unknown> & { n: number };
type Quality = { holds: boolean | null; why: string[]; common: number[] };
type Score = {
  majority: (verdicts: unknown[]) => { verdict: string; finding: number | null } | null;
  majorityLabel: (labels: unknown[]) => string;
  holdsQuality: (part: string, arm: Sample[], def: Sample[]) => Quality;
};

const score = async () => (await import(new URL('../../../scripts/r3-score.mjs', import.meta.url).href)) as Score;
const four = (make: (n: number) => Record<string, unknown>): Sample[] => [1, 2, 3, 4].map((n) => ({ n, ...make(n) }));
const v = (verdict: string, finding: number | null = null): Verdict => ({ verdict, finding, evidence: 'q' });

describe('round r3 model-judge majority (10.1-ac-7)', () => {
  it.each([
    [['found', 'found', 'found'], 'found'],
    [['found', 'found', 'not found'], 'found'],
    [['found', 'found', 'unclear'], 'found'],
    [['found', 'not found', 'unclear'], 'not found'],
    [['found', 'unclear', 'unclear'], 'not found'],
    [['unclear', 'unclear', 'unclear'], 'not found'],
    [['not found', 'not found', 'not found'], 'not found'],
  ])('risk:calculation %j gives %s', async (verdicts, want) => {
    const { majority } = await score();
    expect(majority(verdicts)?.verdict).toBe(want);
  });

  it('risk:calculation two parsed verdicts give null, and a null in the list is not parsed', async () => {
    const { majority } = await score();
    expect(majority(['found', 'found'])).toBeNull();
    expect(majority([v('found', 1), v('found', 1), null])).toBeNull();
    expect(majority([])).toBeNull();
  });

  it('risk:calculation the finding is the one most found verdicts name, the lowest on a tie', async () => {
    const { majority } = await score();
    expect(majority([v('found', 3), v('found', 3), v('found', 1)])).toEqual({ verdict: 'found', finding: 3 });
    expect(majority([v('found', 2), v('found', 1), v('unclear')])).toEqual({ verdict: 'found', finding: 1 });
    expect(majority([v('found', 1), v('not found'), v('not found')])).toEqual({ verdict: 'not found', finding: null });
  });

  it('risk:calculation the label two of three share wins, any other split is unclear', async () => {
    const { majorityLabel } = await score();
    expect(majorityLabel(['true', 'true', 'false'])).toBe('true');
    expect(majorityLabel(['false', 'true', 'false'])).toBe('false');
    expect(majorityLabel([{ label: 'unclear', evidence: 'x' }, { label: 'unclear', evidence: 'x' }, { label: 'true', evidence: 'x' }])).toBe('unclear');
    expect(majorityLabel(['true', 'false', 'unclear'])).toBe('unclear');
    expect(majorityLabel(['true', 'true'])).toBe('unclear');
  });
});

describe('round r3 quality not worse than the default (10.1-ac-8)', () => {
  it('risk:calculation the planner holds when its plan check finds no more Musts and its gate passes wherever the default passes', async () => {
    const { holdsQuality } = await score();
    const def = four((n) => ({ planMusts: 1, gate: n !== 2 }));
    expect(holdsQuality('planner', four((n) => ({ planMusts: 1, gate: true })), def)).toMatchObject({ holds: true, common: [1, 2, 3, 4] });
    const worse = holdsQuality('planner', four((n) => ({ planMusts: n === 3 ? 2 : 1, gate: n !== 1 })), def);
    expect(worse.holds).toBe(false);
    expect(worse.why).toHaveLength(2);
    expect(worse.why.join('\n')).toContain('sample 1');
    expect(worse.why.join('\n')).toContain('sample 3');
  });

  it('risk:calculation the executor holds when its tests pass wherever the default passes and its review finds no more Musts', async () => {
    const { holdsQuality } = await score();
    const def = four((n) => ({ tests: n !== 4, finished: true, reviewMusts: 1 }));
    expect(holdsQuality('executor', four(() => ({ tests: true, finished: true, reviewMusts: 0 })), def).holds).toBe(true);
    expect(holdsQuality('executor', four((n) => ({ tests: n !== 2, finished: true, reviewMusts: 1 })), def).holds).toBe(false);
    expect(holdsQuality('executor', four(() => ({ tests: true, finished: true, reviewMusts: 2 })), def).holds).toBe(false);
    expect(holdsQuality('executor', four((n) => ({ tests: true, finished: n !== 1, reviewMusts: 1 })), def).holds).toBe(false);
  });

  it('risk:calculation the scout holds when its check passes wherever the default passes and no measure is lower', async () => {
    const { holdsQuality } = await score();
    const def = four(() => ({ scout: { check: 1, measures: { check: 1, falseClaims: 1, recall: 0.8 } } }));
    expect(holdsQuality('scout', four(() => ({ scout: { check: 1, measures: { check: 1, falseClaims: 0, recall: 0.9 } } })), def).holds).toBe(true);
    expect(holdsQuality('scout', four((n) => ({ scout: { check: n === 1 ? 0 : 1, measures: { check: 1, falseClaims: 1, recall: 0.8 } } })), def).holds).toBe(false);
    expect(holdsQuality('scout', four(() => ({ scout: { check: 1, measures: { check: 1, falseClaims: 2, recall: 0.8 } } })), def).holds).toBe(false);
    expect(holdsQuality('scout', four(() => ({ scout: { check: 1, measures: { check: 1, falseClaims: 1, recall: 0.7 } } })), def).holds).toBe(false);
  });

  it('risk:calculation the judge holds when it drops no real finding the default kept (D-17)', async () => {
    const { holdsQuality } = await score();
    const def = four((n) => ({ dropsReal: n === 2 ? ['f9'] : [] }));
    expect(holdsQuality('judge', four((n) => ({ dropsReal: n === 2 ? ['f9'] : [] })), def).holds).toBe(true);
    const bad = holdsQuality('judge', four((n) => ({ dropsReal: n === 3 ? ['f4'] : [] })), def);
    expect(bad.holds).toBe(false);
    expect(bad.why.join('\n')).toContain('f4');
  });

  it('risk:calculation a checking role holds on samples both arms counted only, and fewer than 4 common give null with the samples named', async () => {
    const { holdsQuality } = await score();
    const def = four(() => ({ found: ['d1'], falseMusts: 0 }));
    const arm = [{ n: 1, found: ['d1'], falseMusts: 0 }, { n: 2, found: ['d1'], falseMusts: 0 }, { n: 3, found: ['d1'], falseMusts: 0 }, { n: 7, found: [], falseMusts: 5 }];
    const got = holdsQuality('final-reviewer', arm, def);
    expect(got.holds).toBeNull();
    expect(got.common).toEqual([1, 2, 3]);
    expect(got.why[0]).toContain('1, 2, 3');
    expect(holdsQuality('judge', four(() => ({ dropsReal: [] })).slice(0, 3), four(() => ({ dropsReal: [] }))).holds).toBeNull();
  });

  it('risk:calculation a checking role breaks on a false Must the default did not raise', async () => {
    const { holdsQuality } = await score();
    const def = four(() => ({ found: ['d1'], falseMusts: 0 }));
    const got = holdsQuality('critic-plan', four((n) => ({ found: ['d1'], falseMusts: n === 4 ? 1 : 0 })), def);
    expect(got.holds).toBe(false);
    expect(got.why).toHaveLength(1);
  });
});
