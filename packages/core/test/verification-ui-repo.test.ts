// GitHub #549: the `UI repository: <name> <sha>` label of an `## @ac-n` block of verification.md, read per block as `Tier:` and `Evidence commit:` are. It is never part of the block's evidence text.
import { describe, expect, it } from 'vitest';
import { parseVerification } from '../src/load/verification.js';

const FILE = 'accord/tickets/T-1/verification.md';
const text = (...block: string[]): string =>
  ['---', 'ticket: "T-1"', `commit: "${'e'.repeat(40)}"`, 'reviewed_on: "2026-12-18"', '---', '', '## @ac-1 one', 'Result: pass', ...block, ''].join('\n');
const read = (...block: string[]) => parseVerification('T-1', FILE, text(...block));
const RULE = 'load.ui-repository-invalid';

describe('the UI repository label', () => {
  it('risk:parsing UI repository: web abc1234 reads uiRepo with no finding, and a 40-hex sha reads too (GitHub #549, UIX-02)', () => {
    const short = read('UI repository: web abc1234', 'Evidence: src/a.ts');
    expect(short.findings).toEqual([]);
    expect(short.verification.blocks[0].uiRepo).toEqual({ name: 'web', sha: 'abc1234' });
    const long = read(`UI repository: web-app2 ${'A'.repeat(40)}`, 'Evidence: src/a.ts');
    expect(long.findings).toEqual([]);
    expect(long.verification.blocks[0].uiRepo).toEqual({ name: 'web-app2', sha: 'A'.repeat(40) });
  });

  it('risk:parsing an empty, partial or malformed UI repository: line is one load.ui-repository-invalid finding at its line and the block holds no uiRepo (GitHub #549, UIX-02)', () => {
    for (const bad of ['UI repository:', 'UI repository: web', 'UI repository: abc1234', 'UI repository: Web abc1234', 'UI repository: web xyz1234', 'UI repository: web abc1234 extra', 'UI repository: web abc12']) {
      const { verification, findings } = read(bad, 'Evidence: src/a.ts');
      expect(findings.map((f) => [f.rule, f.line]), bad).toEqual([[RULE, 9]]);
      expect(verification.blocks[0], bad).not.toHaveProperty('uiRepo');
    }
  });

  it('risk:parsing a second UI repository: line is a finding at its own line that says the first is used, and uiRepo holds the first (GitHub #549, UIX-02)', () => {
    const { verification, findings } = read('UI repository: web abc1234', 'UI repository: api def5678', 'Evidence: src/a.ts');
    expect(findings.map((f) => [f.rule, f.line])).toEqual([[RULE, 10]]);
    expect(findings[0].reason).toContain('the first is used');
    expect(verification.blocks[0].uiRepo).toEqual({ name: 'web', sha: 'abc1234' });
  });

  it('risk:parsing the label before Evidence:, between evidence lines and as the last line reads the same uiRepo and never joins the evidence text (GitHub #549, UIX-02)', () => {
    const want = { name: 'web', sha: 'abc1234' };
    const before = read('UI repository: web abc1234', 'Evidence: src/a.ts', 'src/b.ts').verification.blocks[0];
    const between = read('Evidence: src/a.ts', 'UI repository: web abc1234', 'src/b.ts').verification.blocks[0];
    const last = read('Evidence: src/a.ts', 'src/b.ts', 'UI repository: web abc1234').verification.blocks[0];
    for (const b of [before, between, last]) {
      expect(b.uiRepo).toEqual(want);
      expect(b.evidence).toBe('src/a.ts\nsrc/b.ts');
      expect(b.evidence).not.toContain('UI repository');
    }
  });

  it('risk:regression a block with Result: pass and Evidence: src/a.ts only parses to exactly the object it parsed to before the label (GitHub #549, UIX-02)', () => {
    const { verification, findings } = read('Evidence: src/a.ts');
    expect(findings).toEqual([]);
    expect(verification.blocks[0]).toEqual({ acTag: 'ac-1', name: 'one', line: 7, result: 'pass', evidence: 'src/a.ts', evidenceWithLabels: 'src/a.ts' });
  });
});

it('risk:parsing an unreadable first ui repository line is kept as its line and a readable or absent one is not', () => {
  const one = (...block: string[]) => read(...block).verification.blocks[0];
  // line 9 is the first line after `Result: pass`
  for (const good of ['UI repository: web abc1234', 'UI repository: web ' + 'A'.repeat(40), 'UI repository: web  abc1234']) {
    const b = one(good, 'Evidence: src/a.ts');
    expect(b, good).toHaveProperty('uiRepo');
    expect(b, good).not.toHaveProperty('uiRepoUnread');
  }
  for (const placed of [
    ['UI repository: web abc1234', 'Evidence: src/a.ts', 'src/b.ts'],
    ['Evidence: src/a.ts', 'UI repository: web abc1234', 'src/b.ts'],
    ['Evidence: src/a.ts', 'src/b.ts', 'UI repository: web abc1234'],
  ]) {
    const b = one(...placed);
    expect(b, placed.join('|')).toHaveProperty('uiRepo');
    expect(b, placed.join('|')).not.toHaveProperty('uiRepoUnread');
  }
  for (const bad of ['UI repository:', 'UI repository: web', 'UI repository: abc1234', 'UI repository: Web abc1234', 'UI repository: web xyz1234', 'UI repository: web abc1234 extra', 'UI repository: web abc12']) {
    const b = one(bad, 'Evidence: src/a.ts');
    expect(b, bad).toHaveProperty('uiRepoUnread', 9);
    expect(b, bad).not.toHaveProperty('uiRepo');
  }
  const goodThenBad = one('UI repository: web abc1234', 'UI repository: Web abc1234', 'Evidence: src/a.ts');
  expect(goodThenBad).toHaveProperty('uiRepo');
  expect(goodThenBad).not.toHaveProperty('uiRepoUnread');
  const badThenGood = one('UI repository: Web abc1234', 'UI repository: web abc1234', 'Evidence: src/a.ts');
  expect(badThenGood).toHaveProperty('uiRepoUnread', 9);
  expect(badThenGood).not.toHaveProperty('uiRepo');
  const none = one('Evidence: src/a.ts');
  expect(none).not.toHaveProperty('uiRepo');
  expect(none).not.toHaveProperty('uiRepoUnread');
});
