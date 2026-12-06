// The code-quality group of `accord audit`: the longest tracked files and the files with the most slop hits, listed five at a time with a draft-ticket fix. Pure core part: ranking and wording.
import { expect, it } from 'vitest';
import { CODE_LISTED, codeGaps, worstFiles } from '../src/index.js';

const SEVEN = [
  { path: 'b.ts', n: 600 },
  { path: 'a.ts', n: 600 },
  { path: 'c.ts', n: 900 },
  { path: 'd.ts', n: 510 },
  { path: 'e.ts', n: 700 },
  { path: 'f.ts', n: 520 },
  { path: 'g.ts', n: 501 },
];
const base = { bound: 500, long: [], hot: [], scanned: 9, skipped: 0, unscanned: 0 };
const value = (r: ReturnType<typeof codeGaps>, name: string): string => r.facts.find((f) => f.name === name)?.value ?? '';

it('risk:regression worstFiles returns the five largest, ties in code-point path order (12-ac-11, D-14)', () => {
  expect(CODE_LISTED).toBe(5);
  expect(worstFiles(SEVEN, CODE_LISTED).map((e) => e.path)).toEqual(['c.ts', 'e.ts', 'a.ts', 'b.ts', 'f.ts']);
  // code-point order, not locale order: an upper-case name sorts before a lower-case one
  expect(worstFiles([{ path: 'a.ts', n: 3 }, { path: 'Z.ts', n: 3 }], 2).map((e) => e.path)).toEqual(['Z.ts', 'a.ts']);
  // the input is not reordered
  expect(SEVEN[0].path).toBe('b.ts');
});

it('risk:regression seven long files give five file-too-long gaps and a fact naming two more (12-ac-11, D-14)', () => {
  const r = codeGaps({ ...base, long: SEVEN });
  const gaps = r.gaps.filter((g) => g.id === 'file-too-long');
  expect(gaps).toHaveLength(5);
  expect(gaps[0].text).toBe('c.ts has 900 lines, over slop.max_file_lines (500)');
  expect(gaps[0].fix).toContain('/accord queue <idea>');
  expect(gaps[0].fix).toContain('c.ts');
  expect(gaps[0].fix).toContain('the audit never changes code or configuration');
  expect(gaps.map((g) => g.text.split(' ')[0])).toEqual(['c.ts', 'e.ts', 'a.ts', 'b.ts', 'f.ts']);
  expect(value(r, 'long-files')).toBe('7 of 9 files read are over 500 lines; the 5 longest are listed below, 2 more not listed');
});

it('risk:regression no file over the bound gives the none fact and no gap (12-ac-11, D-14)', () => {
  const r = codeGaps(base);
  expect(value(r, 'long-files')).toBe('none of 9 files read is over 500 lines');
  expect(r.gaps.filter((g) => g.id === 'file-too-long')).toEqual([]);
  expect(r.facts.some((f) => f.name === 'slop-scan')).toBe(false);
});
