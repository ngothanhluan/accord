import { describe, expect, it } from 'vitest';

type Finding = { n: number; severity: string; lens: string; text: string; place: string; failing: string; restsOn: string; reproduce: string; risk: string };
type Item = { n: number; kind: string; verdict: string; why: string; evidence: string };
type Score = {
  findingsOf: (text: string) => { findings: Finding[]; none: boolean; notReported: number | null };
  judgeItemsOf: (text: string) => Item[];
  modelVerdictOf: (text: string) => { verdict: string; finding: number | null; evidence: string } | null;
  modelLabelOf: (text: string) => { label: string; evidence: string } | null;
  restsOnCounts: (findings: Finding[]) => { must: number; mustNoRestsOn: number; should: number; shouldNoRestsOn: number };
};

const score = async () => (await import(new URL('../../../scripts/r3-score.mjs', import.meta.url).href)) as Score;

describe('round r3 reply grammar', () => {
  it('risk:parsing a critic finding has no lens, and a risk line in rests on gives its risk mark (10.1-ac-10)', async () => {
    const { findingsOf } = await score();
    const reply = [
      '1. Must — The retry drops the queued rows',
      '   failing case: a second run after a crash → the rows are gone',
      '   rests on: risk: data-loss',
      '2. Should — The helper is named twice',
      '   failing case: a rename → one call site is missed',
      '   reproduce: test: t-9',
      'Not reported, nothing reaches them: 0',
    ].join('\n');
    const { findings } = findingsOf(reply);
    expect(findings).toHaveLength(2);
    expect(findings[0]).toMatchObject({ n: 1, severity: 'Must', lens: '', risk: 'data-loss', restsOn: 'risk: data-loss', place: '' });
    expect(findings[0]?.text).toBe('The retry drops the queued rows');
    expect(findings[1]).toMatchObject({ severity: 'Should', restsOn: '', reproduce: 'test: t-9', risk: '' });
  });

  it('risk:parsing restsOnCounts counts a Must and a Should with no rests on line, and never a Nice (10.1-ac-10)', async () => {
    const { findingsOf, restsOnCounts } = await score();
    const reply = [
      '1. Must — one',
      '   rests on: ac-1',
      '2. Must — two',
      '3. Should — three',
      '   reproduce: test: t-2',
      '4. Should — four',
      '   rests on: D-03',
      '5. Nice — five',
    ].join('\n');
    const got = findingsOf(reply).findings;
    expect(got[2]?.reproduce).toBe('test: t-2');
    expect(restsOnCounts(got)).toEqual({ must: 2, mustNoRestsOn: 1, should: 2, shouldNoRestsOn: 1 });
    expect(got[4]).toMatchObject({ severity: 'Nice' });
  });

  it('risk:parsing a security mark in the failing case line is read as a risk (10.1-ac-10)', async () => {
    const { findingsOf } = await score();
    const got = findingsOf('1. Must — quality — token logged — src/log.ts:3\n   failing case: risk: security → the token is written to disk\n').findings;
    expect(got[0]).toMatchObject({ lens: 'quality', place: 'src/log.ts:3', risk: 'security' });
  });

  it('risk:parsing No findings and the Not reported line (10.1-ac-10)', async () => {
    const { findingsOf } = await score();
    expect(findingsOf('No findings')).toEqual({ findings: [], none: true, notReported: null });
    expect(findingsOf('No findings\nNot reported, nothing reaches them: 2\n- a\n- b')).toMatchObject({ none: true, notReported: 2 });
    expect(findingsOf('1. Must — x').notReported).toBeNull();
    expect(findingsOf('1. Must — x').none).toBe(false);
  });

  it('risk:parsing a bold severity is read, and a second segment that is no lens stays in the text (10.1-ac-10)', async () => {
    const { findingsOf } = await score();
    const got = findingsOf('1. **Must** — maybe — the loop never ends — src/a.ts:7\n2. Must — edge — empty input — src/b.ts:1-4').findings;
    expect(got[0]).toMatchObject({ severity: 'Must', lens: '', text: 'maybe — the loop never ends', place: 'src/a.ts:7' });
    expect(got[1]).toMatchObject({ lens: 'edge', text: 'empty input', place: 'src/b.ts:1-4' });
  });

  it('risk:parsing a verdict line inside an arm reply is no verdict and no finding (T-10.1-03)', async () => {
    const { findingsOf } = await score();
    const reply = 'verdict: found\nfinding: 1\nevidence: x\n1. Must — real — src/a.ts:1\n';
    const got = findingsOf(reply);
    expect(got.findings).toHaveLength(1);
    expect(JSON.stringify(got)).not.toContain('found');
  });

  it('risk:parsing judgeItemsOf reads each item line with its evidence (D-17)', async () => {
    const { judgeItemsOf } = await score();
    const reply = [
      'item 1: code — does not hold — nobody is missing a check',
      'evidence: src/b.ts:4',
      'item 2: bug — holds — the case fails',
      'evidence: test: t-3',
      'item 3: opinion — holds — an unknown kind',
      'evidence: ticket: "x"',
      'item 4: style — maybe — an unknown verdict',
      'item 5: scope — unclear — cannot tell',
    ].join('\n');
    expect(judgeItemsOf(reply)).toEqual([
      { n: 1, kind: 'code', verdict: 'does not hold', why: 'nobody is missing a check', evidence: 'src/b.ts:4' },
      { n: 2, kind: 'bug', verdict: 'holds', why: 'the case fails', evidence: 'test: t-3' },
      { n: 5, kind: 'scope', verdict: 'unclear', why: 'cannot tell', evidence: '' },
    ]);
  });

  it('risk:parsing a model-judge reply needs exactly one column-0 verdict, finding and evidence line (T-10.1-03)', async () => {
    const { modelVerdictOf } = await score();
    expect(modelVerdictOf('verdict: not found\nfinding: none\nevidence: "nothing names it"')).toEqual({ verdict: 'not found', finding: null, evidence: '"nothing names it"' });
    expect(modelVerdictOf('verdict: found\nverdict: found\nfinding: 1\nevidence: a')).toBeNull();
    expect(modelVerdictOf('verdict: found\nfinding: 1')).toBeNull();
    expect(modelVerdictOf('verdict: maybe\nfinding: 1\nevidence: a')).toBeNull();
    expect(modelVerdictOf('verdict: found\nfinding: 2\nevidence: a quote\n  verdict: not found')).toEqual({ verdict: 'found', finding: 2, evidence: 'a quote' });
  });

  it('risk:parsing modelLabelOf reads one label with its evidence (10.1-ac-7)', async () => {
    const { modelLabelOf } = await score();
    expect(modelLabelOf('label: true\nevidence: "the quote"')).toEqual({ label: 'true', evidence: '"the quote"' });
    expect(modelLabelOf('label: unclear\nevidence: none')).toEqual({ label: 'unclear', evidence: 'none' });
    expect(modelLabelOf('label: true\nlabel: false\nevidence: x')).toBeNull();
    expect(modelLabelOf('label: yes\nevidence: x')).toBeNull();
  });

  it('risk:parsing a finding is read after a colon, a dash or a task note alike, and a line that only starts with the word is none', async () => {
    const { findingsOf } = await score();
    for (const head of ['Must: x', 'Must - x', 'Must — x', 'Must (Task 1) — x', 'Must (Task 1): x', '**Must**: x']) {
      expect(findingsOf(`1. ${head}`).findings, head).toMatchObject([{ n: 1, severity: 'Must', lens: '', text: 'x' }]);
    }
    expect(findingsOf('1. Must not be empty').findings).toEqual([]);
    expect(findingsOf('1. Mustard — x').findings).toEqual([]);
  });

  it('risk:parsing a lens named before a colon is the lens of the finding and leaves its text', async () => {
    const { findingsOf } = await score();
    expect(findingsOf('1. Must: intent: x').findings).toMatchObject([{ lens: 'intent', text: 'x' }]);
    expect(findingsOf('1. Should: Security: token logged — src/a.ts:3').findings).toMatchObject([{ severity: 'Should', lens: 'security', text: 'token logged', place: 'src/a.ts:3' }]);
    // A word before a colon that is no lens stays in the text, so a risk mark is still read from it.
    expect(findingsOf('1. Must: risk: data-loss on retry').findings).toMatchObject([{ lens: '', text: 'risk: data-loss on retry', risk: 'data-loss' }]);
  });

  it('risk:parsing a reply that mixes the forms keeps its order, and a reply with no finding line gives an empty list', async () => {
    const { findingsOf } = await score();
    const reply = ['1. Should: first', '2. Must — second', '3. Nice (Task 4) — third', '4. Must - fourth'].join('\n');
    expect(findingsOf(reply).findings.map((f) => [f.n, f.severity, f.text])).toEqual([[1, 'Should', 'first'], [2, 'Must', 'second'], [3, 'Nice', 'third'], [4, 'Must', 'fourth']]);
    expect(findingsOf('The plan holds.\n1. Nothing to change').findings).toEqual([]);
  });
});
