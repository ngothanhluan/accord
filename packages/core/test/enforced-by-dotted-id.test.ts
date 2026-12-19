// A conventions target with no `/` is read as a path only when it is a tracked path, so a dotted rule id such as `ruff.E501` is judged as a rule id and gets no lint path warning.
import { expect, it } from 'vitest';
import { conventionsEnforcedBy, loadSnapshot, looksLikePath } from '../src/index.js';

const FILE = 'accord/product/conventions.md';
const line = (target: string): string => `- Commit subjects pass the team check — enforced by: ${target}`;
const drafts = (target: string, tracked: string[]): number => {
  const snapshot = loadSnapshot({ files: { [FILE]: `# Conventions\n${line(target)}\n` }, tree: [FILE, ...tracked] });
  return conventionsEnforcedBy(snapshot).length;
};

it('risk:parsing a no-slash target is a path only when tracked: a dotted rule id and an untracked no-slash name give no draft, a missing path or ./ path gives one (12 IN-03)', () => {
  const rows: [string, string[], number][] = [
    ['ruff.E501', [], 0],
    ['docs/missing.md', [], 1],
    ['README.md', ['README.md'], 0],
    ['./scripts/x.sh', [], 1],
    ['Makefile.am', [], 0],
  ];
  for (const [target, tracked, expected] of rows) expect(drafts(target, tracked), `${target} with ${tracked.length} tracked`).toBe(expected);
  expect(looksLikePath('ruff.E501', new Set())).toBe(false);
  expect(looksLikePath('README.md', new Set(['README.md']))).toBe(true);
});
