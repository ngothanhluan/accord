// 12-ac-5: a review round that holds a `risk: security` finding while its package matched no security pattern gets one hint line per file, which `accord round` prints.
import { expect, it } from 'vitest';
import { nextRound, roundText, securityHints } from '../src/index.js';
import type { RoundAnswer } from '../src/index.js';
import { facts, scopeSnapshot, v2Review } from '../../../test/helpers/review-v2.js';
import type { RoundSpec } from '../../../test/helpers/review-v2.js';

const none = 'Security: no pattern matched';
const ran = 'Security: lens security ran';
const finding = (file: string, n = 1, risk = 'risk: security') => `Must ${n} [patch]: the path is not checked — ${file}:3 — open — ${risk}`;

const snap = (cycles: RoundSpec[][]) => scopeSnapshot({ review: v2Review(cycles), facts: facts(cycles.flat().map(() => [])) });
const hintOf = (cycles: RoundSpec[][]) => securityHints(snap(cycles), 'T-1');

it('risk:security a risk: security finding no pattern matched gives one hint line naming the file and the security file (12-ac-5, D-06)', () => {
  const lines = hintOf([[{ lines: [finding('src/upload.ts'), none] }]]);
  expect(lines).toHaveLength(1);
  expect(lines[0]).toMatch(/^hint: /);
  expect(lines[0]).toContain('src/upload.ts');
  expect(lines[0]).toContain('accord/product/security.md');
  const answer = nextRound(snap([[{ lines: [finding('src/upload.ts'), none] }]]), 'T-1', 'review');
  expect(answer.securityHint).toEqual(lines);
  expect(roundText(answer).split('\n').filter((l) => l.startsWith('hint:'))).toEqual(lines);
});

it('risk:security no hint when the security lens ran, or when no finding is marked risk: security (12-ac-5, D-06)', () => {
  expect(hintOf([[{ lines: [finding('src/upload.ts'), ran] }]])).toEqual([]);
  expect(hintOf([[{ lines: [finding('src/upload.ts', 1, 'rests on: ac-1'), none] }]])).toEqual([]);
  expect(hintOf([[{ lines: ['No findings', none] }]])).toEqual([]);
  const answer = nextRound(snap([[{ lines: [finding('src/upload.ts'), ran] }]]), 'T-1', 'review');
  expect(answer.securityHint).toBeUndefined();
  expect(roundText(answer)).not.toContain('hint:');
});

it('risk:security one hint line per distinct file, in code-point order, from the last round only (12-ac-5, D-06)', () => {
  const lines = hintOf([[{ lines: [finding('src/b.ts', 1), finding('src/b.ts', 2), finding('src/a.ts', 3), none] }]]);
  expect(lines).toHaveLength(2);
  expect(lines[0]).toContain('src/a.ts');
  expect(lines[1]).toContain('src/b.ts');
  // round 1 holds the finding and round 2 does not: the hint follows the round just recorded
  expect(hintOf([[{ lines: [finding('src/a.ts'), none] }, { lines: ['No findings', none] }]])).toEqual([]);
});

it('risk:security a file holding a control or format character is left out of the hint (12-ac-5, D-06, T-12-05)', () => {
  const escaped = `src/${String.fromCharCode(27)}[31mx.ts`;
  const bidi = `src/${String.fromCharCode(0x202e)}x.ts`;
  expect(hintOf([[{ lines: [finding(escaped), finding(bidi), none] }]])).toEqual([]);
  const kept = hintOf([[{ lines: [finding(escaped), finding('src/ok.ts', 2), none] }]]);
  expect(kept).toHaveLength(1);
  expect(kept[0]).toContain('src/ok.ts');
});

it('risk:security the hint line prints on a next, a refused and a stop answer alike (12-ac-5, D-06)', () => {
  const securityHint = ['hint: one'];
  const base = { ticket: 'T-1', record: 'review' as const, laneS: false, cycle: 1, round: 1, cap: 5, reasons: [] };
  const next: RoundAnswer = { ...base, kind: 'next', securityHint };
  const refused: RoundAnswer = { ...base, kind: 'refused', reasons: ['x'], securityHint };
  const stop: RoundAnswer = { ...base, kind: 'stop', reasons: ['x'], securityHint };
  for (const answer of [next, refused, stop]) {
    expect(roundText(answer).split('\n').filter((l) => l.startsWith('hint:')), answer.kind).toEqual(securityHint);
  }
});
