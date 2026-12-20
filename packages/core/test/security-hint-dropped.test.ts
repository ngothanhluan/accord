// A finding marked `risk: security` that the judge dropped makes no security hint, so the owner is not asked to extend the pattern list for a finding shown false; a fixed one still does, so its fix is checked again.
import { expect, it } from 'vitest';
import { securityHints } from '../src/index.js';
import { facts, scopeSnapshot, v2Review } from '../../../test/helpers/review-v2.js';
import type { RoundSpec } from '../../../test/helpers/review-v2.js';

const none = 'Security: no pattern matched';
const finding = (file: string, state: string): string => `Must 1 [patch]: the path is not checked — ${file}:3 — ${state} — risk: security`;
const hintOf = (cycles: RoundSpec[][]): string[] => securityHints(scopeSnapshot({ review: v2Review(cycles), facts: facts(cycles.flat().map(() => [])) }), 'T-1');

it('risk:regression a dropped risk: security finding makes no hint line (12 IN-01)', () => {
  expect(hintOf([[{ lines: [finding('src/upload.ts', 'dropped by judge: src/upload.ts:1 "the caller trims it"'), none] }]])).toEqual([]);
});

it('risk:regression an open and a fixed risk: security finding still make a hint line, so a fix is checked again (12 IN-01)', () => {
  expect(hintOf([[{ lines: [finding('src/upload.ts', 'open'), none] }]])).toHaveLength(1);
  expect(hintOf([[{ lines: [finding('src/upload.ts', 'fixed in abc1234'), none] }]])).toHaveLength(1);
});
