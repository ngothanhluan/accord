// The code-quality group of `accord audit`: the longest tracked files and the files with the most slop hits, listed five at a time with a draft-ticket fix. Pure core part: ranking and wording.
import { expect, it } from 'vitest';
import { CODE_LISTED, codeGaps, loadSnapshot, SCAN_LINE_LIMIT, slopHits, slopHitsOfText, SLOP_FILE, slopSpec, UNSCANNED, worstFiles } from '../src/index.js';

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

// ---- the per-file slop matcher the whole-tree scan uses ----

const snapshot = () => loadSnapshot({ files: {}, tree: [] });
const withTeamFile = (text: string) => loadSnapshot({ files: { [SLOP_FILE]: text }, tree: [SLOP_FILE] });
const teamFile = (...lines: string[]) => ['# Slop patterns', '', '## Patterns', '', ...lines, '', '## Removed', ''].join('\n');
const added = (path: string, lines: string[]): string =>
  [`diff --git a/${path} b/${path}`, 'new file mode 100644', 'index 0000000..1111111', '--- /dev/null', `+++ b/${path}`, `@@ -0,0 +1,${lines.length} @@`, ...lines.map((l) => '+' + l)].join('\n');
const at = (hits: readonly { kind: string; path: string; line: number }[]): string[] => hits.map((h) => `${h.kind} ${h.path}:${h.line}`);

it('risk:parsing slopHitsOfText reads every line of one whole file and gives the hits of the diff scan over the same lines (12-ac-11, D-14)', () => {
  const spec = slopSpec(snapshot());
  const lines = ['const a = 1;', 'const b: any = 2;', 'try { run(); } catch {}', '// a note about the types'];
  expect(at(slopHitsOfText(spec, 'src/a.ts', lines.join('\n') + '\n'))).toEqual(['any-type src/a.ts:2', 'empty-catch src/a.ts:3']);
  // a final newline adds no line, and a CRLF file reads as the same lines
  expect(slopHitsOfText(spec, 'src/a.ts', lines.join('\r\n') + '\r\n')).toEqual(slopHitsOfText(spec, 'src/a.ts', lines.join('\n')));
  // the diff scan over the same lines, as one new file, gives the same hits
  expect(slopHitsOfText(spec, 'src/a.ts', lines.join('\n'))).toEqual(slopHits(spec, added('src/a.ts', lines), { generated: [] }));
  // a pattern scoped to TypeScript does not read Go, and Markdown and lock files are not read
  expect(slopHitsOfText(spec, 'app/a.go', lines.join('\n'))).toEqual([]);
  expect(slopHitsOfText(spec, 'docs/a.md', lines.join('\n'))).toEqual([]);
  expect(slopHitsOfText(spec, 'package-lock.json', lines.join('\n'))).toEqual([]);
});

it('risk:resource a line longer than the scan limit gives one unscanned hit and is matched on its head only (12-ac-11, D-14)', () => {
  const spec = slopSpec(snapshot());
  const pad = 'a'.repeat(SCAN_LINE_LIMIT + 100);
  const hits = slopHitsOfText(spec, 'src/a.ts', [`const x = y as any; // ${pad}`, `${pad} const z = y as any;`].join('\n'));
  expect(at(hits)).toEqual(['any-type src/a.ts:1', 'unscanned src/a.ts:1', 'unscanned src/a.ts:2']);
  expect(hits.find((h) => h.kind === UNSCANNED)?.label).toContain(String(SCAN_LINE_LIMIT));
});

it('risk:resource one file spends its own overlap budget and the next file still has its patterns run (12-ac-11, D-14)', { timeout: 120_000 }, () => {
  const spec = slopSpec(withTeamFile(teamFile('- slow: line /a*a*b/ — a hostile overlap')));
  expect(spec.patterns.map((p) => p.id)).toContain('slow');
  const options = { overlapBudget: 3_000_000 };
  const hostile = Array.from({ length: 100 }, () => 'a'.repeat(1000)).join('\n');
  const first = slopHitsOfText(spec, 'src/x.ts', hostile, options);
  // four lines of 1000 characters pass the budget, so the fifth is the first one left unread
  expect(at(first)).toEqual(['unscanned src/x.ts:5']);
  expect(first[0].label).toContain('scan budget');
  const next = slopHitsOfText(spec, 'src/y.ts', 'aab\nplain', options);
  expect(at(next)).toEqual(['slow src/y.ts:1']);
});

it('risk:resource a tree the size of accord is matched by the pure scan inside the time box (12-ac-11, D-14, D-21)', { timeout: 120_000 }, () => {
  const spec = slopSpec(snapshot());
  const text = Array.from({ length: 200 }, (_, i) => (i % 40 === 0 ? `const v${i}: any = compute(${i});` : `export function f${i}(a: number): string { return String(a + ${i}); } // an ordinary line`)).join('\n') + '\n';
  const start = performance.now();
  let hits = 0;
  for (let f = 0; f < 1000; f++) hits += slopHitsOfText(spec, `src/m${f}.ts`, text).length;
  const took = performance.now() - start;
  expect(hits).toBe(5000);
  expect(took, `${Math.round(took)} ms for 1000 files of 200 lines`).toBeLessThan(10_000);
});
