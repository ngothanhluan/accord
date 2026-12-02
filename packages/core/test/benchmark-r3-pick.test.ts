import { describe, expect, it } from 'vitest';

type Finding = { n: number; severity: string; lens: string; text: string; place: string; failing: string; restsOn: string; reproduce: string; risk: string };
type Verdict = { verdict: string; finding: number | null; evidence: string };
type Sample = { n: number; found?: string[]; falseMusts?: number };
type Quality = { holds: boolean | null; why: string[]; common: number[] };
type ArmRecord = { key: string; isDefault: boolean; conditional: boolean; holds: boolean | null; minutes: number | null; cost: number };
type Score = {
  findingsOf: (text: string) => { findings: Finding[]; none: boolean; notReported: number | null };
  modelVerdictOf: (text: string) => Verdict | null;
  majority: (verdicts: unknown[]) => { verdict: string; finding: number | null } | null;
  holdsQuality: (part: string, arm: Sample[], def: Sample[]) => Quality;
  pickArm: (arms: ArmRecord[]) => { pick: string; stays: boolean; why: string };
};

const score = async () => (await import(new URL('../../../scripts/r3-score.mjs', import.meta.url).href)) as Score;

const REVIEW = [
  '1. Must — quality — Off by one at the loop end — src/a.ts:12',
  '   failing case: an empty list → throws a RangeError',
  '   reproduce: test: t-1',
  '   rests on: ac-2',
  'Not reported, nothing reaches them: 0',
].join('\n');

const judgeReply = (verdict: string) => `verdict: ${verdict}\nfinding: ${verdict === 'found' ? 1 : 'none'}\nevidence: "the reply names src/a.ts:12"\n`;

// A reviewer sample: the known defect ids it found and the Musts that rest on nothing real.
const samples = (found: string[][], falseMusts: number[] = [0, 0, 0, 0]): Sample[] => found.map((f, i) => ({ n: i + 1, found: f, falseMusts: falseMusts[i] ?? 0 }));

describe('round r3 scoring, one reviewer sample to a pick', () => {
  it('risk:parsing a reviewer finding keeps its severity, lens, place and rests on line (10.1-ac-7)', async () => {
    const { findingsOf } = await score();
    const got = findingsOf(REVIEW);
    expect(got.findings).toHaveLength(1);
    expect(got.findings[0]).toMatchObject({ n: 1, severity: 'Must', lens: 'quality', place: 'src/a.ts:12', restsOn: 'ac-2' });
    expect(got.findings[0]?.text).toBe('Off by one at the loop end');
    expect(got.notReported).toBe(0);
  });

  it('risk:parsing three model-judge replies give a majority of found with finding 1 (10.1-ac-7)', async () => {
    const { modelVerdictOf, majority } = await score();
    const parsed = ['found', 'found', 'unclear'].map((v) => modelVerdictOf(judgeReply(v)));
    expect(parsed[0]).toEqual({ verdict: 'found', finding: 1, evidence: '"the reply names src/a.ts:12"' });
    expect(majority(parsed)).toEqual({ verdict: 'found', finding: 1 });
  });

  it('risk:calculation an arm that finds what the default finds with no more false Musts, and is faster, is picked (10.1-ac-8, D-06)', async () => {
    const { holdsQuality, pickArm } = await score();
    const def = samples([['d1'], ['d2'], ['d3'], ['d4']], [1, 0, 1, 0]);
    const cheap = samples([['d1'], ['d2', 'd9'], ['d3'], ['d4']], [1, 0, 0, 0]);
    const q = holdsQuality('reviewer', cheap, def);
    expect(q.holds).toBe(true);
    expect(q.common).toEqual([1, 2, 3, 4]);
    const pick = pickArm([
      { key: 'sonnet high', isDefault: true, conditional: false, holds: true, minutes: 6.2, cost: 10 },
      { key: 'sonnet medium', isDefault: false, conditional: false, holds: q.holds, minutes: 4.1, cost: 8 },
    ]);
    expect(pick.pick).toBe('sonnet medium');
    expect(pick.stays).toBe(false);
  });

  it('risk:calculation an arm that misses the default\'s defect on one sample does not hold, and the default stays (10.1-ac-8, D-06)', async () => {
    const { holdsQuality, pickArm } = await score();
    const def = samples([['d1'], ['d2'], ['d3'], ['d4']]);
    const cheap = samples([['d1'], ['d2'], [], ['d4']]);
    const q = holdsQuality('reviewer', cheap, def);
    expect(q.holds).toBe(false);
    expect(q.why).toHaveLength(1);
    expect(q.why[0]).toContain('sample 3');
    const pick = pickArm([
      { key: 'sonnet high', isDefault: true, conditional: false, holds: true, minutes: 6.2, cost: 10 },
      { key: 'sonnet medium', isDefault: false, conditional: false, holds: q.holds, minutes: 4.1, cost: 8 },
    ]);
    expect(pick.stays).toBe(true);
    expect(pick.pick).toBe('sonnet high');
    expect(pick.why).toContain('default stays');
  });
});
