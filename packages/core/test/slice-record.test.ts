// Phase 22 D-04: the committed record of a slice's start and pull request, `## Slices` of a ticket's ledger. One strict grammar, one reader (`sliceRecords`, filled into `Ledger.slices` by parseLedger) and
// idempotent pure writers (`recordSliceStart`, `recordSlicePr`); a line that does not match is never a fact, and two different starts for one slice are a conflict, never either of them.
import { expect, it } from 'vitest';
import { parseLedger } from '../src/load/work.js';
import { prOf, recordSlicePr, recordSliceStart, sliceRecords, startOf } from '../src/index.js';

const A = 'a'.repeat(40);
const B = 'b'.repeat(40);
const ledger = (...lines: string[]): string => ['# Ledger', '', '## Tasks', '- task 1 done abc1234', '', '## Slices', ...lines, ''].join('\n');

it('risk:regression reads start and pr lines by key, a repository slice apart from this repository, the last pr line winning', () => {
  const r = sliceRecords(ledger(`- slice 2 start ${A}`, '- slice 2 pr #12', `- slice 3 start ${B} web`, '- slice 3 pr #4 web', '- slice 3 pr #7 web'));
  expect(startOf(r, 2)).toEqual({ sha: A });
  expect(startOf(r, 3, 'web')).toEqual({ sha: B });
  expect(startOf(r, 3)).toBeUndefined();
  expect(prOf(r, 2)).toBe(12);
  expect(prOf(r, 3, 'web')).toBe(7);
  expect(prOf(r, 3)).toBeUndefined();
  // a key never reads as a property of Object.prototype
  expect(startOf(r, 2, 'constructor')).toBeUndefined();
});

it('risk:regression two different starts for slice 2 are a conflict, two equal ones are the sha, and order never decides', () => {
  expect(startOf(sliceRecords(ledger(`- slice 2 start ${A}`, `- slice 2 start ${B}`)), 2)).toEqual({ conflict: true });
  expect(startOf(sliceRecords(ledger(`- slice 2 start ${B}`, `- slice 2 start ${A}`)), 2)).toEqual({ conflict: true });
  expect(startOf(sliceRecords(ledger(`- slice 2 start ${A}`, `- slice 2 start ${A}`)), 2)).toEqual({ sha: A });
  expect(startOf(sliceRecords(ledger()), 2)).toBeUndefined();
});

it('risk:regression a line that does not match the strict pattern is ignored, and so is a line outside ## Slices or inside a fence', () => {
  const bad = [
    `- slice 0 start ${A}`,
    `- slice 02 start ${A}`,
    `- slice 100 start ${A}`,
    `- slice 2 start ${A.toUpperCase()}`,
    `- slice 2 start ${A.slice(0, 39)}`,
    `- slice 2 start ${A}0`,
    `- slice 2 start ${A} We_b`,
    `- slice 2 start ${A} web extra`,
    '- slice 2 pr #0',
    '- slice 2 pr #012',
    '- slice 2 pr #1234567890',
    '- slice 2 pr 12',
  ];
  const r = sliceRecords(ledger(...bad));
  expect(r).toEqual({ starts: {}, prs: {} });
  const sha64 = 'c'.repeat(64);
  expect(startOf(sliceRecords(ledger(`- slice 4 start ${sha64}`)), 4)).toEqual({ sha: sha64 });
  const outside = ['# Ledger', '', '## Tasks', `- slice 2 start ${A}`, '', '## Rulings', '- Ruling: x', ''].join('\n');
  expect(sliceRecords(outside)).toEqual({ starts: {}, prs: {} });
  const fenced = ledger('```', `- slice 2 start ${A}`, '```', '<!--', `- slice 3 start ${B}`, '-->');
  expect(sliceRecords(fenced)).toEqual({ starts: {}, prs: {} });
  // a CRLF ledger reads the same
  expect(startOf(sliceRecords(ledger(`- slice 2 start ${A}`).replace(/\n/g, '\r\n')), 2)).toEqual({ sha: A });
});

it('risk:regression the writers append once: a start is kept as first written, a pr line is written again only when the number changes', () => {
  const text = ledger();
  const first = recordSliceStart(text, 2, A);
  expect(first).toContain(`## Slices\n- slice 2 start ${A}\n`);
  expect(recordSliceStart(first, 2, B)).toBeUndefined();
  expect(recordSliceStart(first, 2, A)).toBeUndefined();
  // another repository's slice 2 is another key
  const web = recordSliceStart(first, 2, B, 'web');
  expect(startOf(sliceRecords(web ?? ''), 2, 'web')).toEqual({ sha: B });
  expect(startOf(sliceRecords(web ?? ''), 2)).toEqual({ sha: A });
  const linked = recordSlicePr(first, 2, 12);
  expect(recordSlicePr(linked, 2, 12)).toBeUndefined();
  const moved = recordSlicePr(linked, 2, 13);
  expect(prOf(sliceRecords(moved ?? ''), 2)).toBe(13);
  expect((moved ?? '').match(/- slice 2 pr #/g)).toHaveLength(2);
  // an argument that would not read back is never written
  expect(recordSliceStart(text, 0, A)).toBeUndefined();
  expect(recordSliceStart(text, 2, A.slice(0, 7))).toBeUndefined();
  expect(recordSliceStart(text, 2, A, 'We_b')).toBeUndefined();
  expect(recordSlicePr(text, 2, 0)).toBeUndefined();
  // no ledger gives the skeleton with the section; no section appends it after one blank line
  expect(recordSliceStart(undefined, 2, A)).toBe(`# Ledger\n\n## Tasks\n\n## Rulings\n\n## Deferred\n\n## Slices\n- slice 2 start ${A}\n`);
  expect(recordSliceStart('# Ledger\n\n## Tasks\n- task 1 done abc1234\n', 3, A)).toBe(`# Ledger\n\n## Tasks\n- task 1 done abc1234\n\n## Slices\n- slice 3 start ${A}\n`);
  // the line goes at the end of the section, before the next heading
  const mid = ['# Ledger', '## Slices', `- slice 2 start ${A}`, '', '## Rulings', '- Ruling: x', ''].join('\n');
  expect(recordSlicePr(mid, 2, 5)).toBe(['# Ledger', '## Slices', `- slice 2 start ${A}`, '- slice 2 pr #5', '', '## Rulings', '- Ruling: x', ''].join('\n'));
});

it('risk:regression parseLedger fills Ledger.slices only when the section holds a valid line, so existing snapshots stay as they are', () => {
  const without = parseLedger('l.md', '# Ledger\n\n## Tasks\n- task 1 done abc1234\n\n## Slices\n- slice 0 start nonsense\n');
  expect('slices' in without).toBe(false);
  expect('slices' in parseLedger('l.md', '# Ledger\n\n## Tasks\n- task 1 done abc1234\n')).toBe(false);
  const withLines = parseLedger('l.md', ledger(`- slice 2 start ${A}`, '- slice 2 pr #12'));
  expect(withLines.slices).toEqual({ starts: { '2': [A] }, prs: { '2': [12] } });
  expect(withLines.done).toEqual({ '1': 'abc1234' });
});
