// A conventions line that names a check: the shape of the line, which targets lint judges, and the level a team may raise (12-ac-11, D-14, D-22).
import { expect, it } from 'vitest';
import { ENFORCED_BY_LINE, OVERRIDABLE, conventionsEnforcedBy, effectiveLevel, enforcedByLines, lintSnapshot, loadSnapshot, looksLikePath, resolveStrictness, targetPresent } from '../src/index.js';
import type { AccordConfig } from '../src/index.js';
import { RULES } from '../src/lint/rules.js';

const FILE = 'accord/product/conventions.md';
const BOM = String.fromCharCode(0xfeff);
const line = (target: string): string => `- Commit subjects pass the team check — enforced by: ${target}`;
const snap = (text: string | undefined, tree: string[] = []) => loadSnapshot({ files: text === undefined ? {} : { [FILE]: text }, tree: text === undefined ? tree : [FILE, ...tree] });
const found = (text: string | undefined, tree: string[] = []) => conventionsEnforcedBy(snap(text, tree));

it('risk:regression looksLikePath reads a file path and a folder, and no rule id (12-ac-11, D-14, D-22)', () => {
  for (const t of ['scripts/check.mjs', './tools/lint.sh', 'test/policies/', 'packages/cli/test/comment-ratchet.test.ts']) expect(looksLikePath(t, new Set()), t).toBe(true);
  for (const t of ['no-restricted-imports', '@typescript-eslint/no-explicit-any', 'import/no-cycle', 'E501', 'prose', '@scope/pkg.js']) expect(looksLikePath(t, new Set()), t).toBe(false);
});

it('risk:regression enforcedByLines reads CRLF and a BOM, skips prose, other shapes and commented lines, and keeps line numbers (12-ac-11, D-14)', () => {
  const text = ['# Conventions', line('scripts/a.mjs'), line('prose'), '- no marker at all', '<!-- ', line('scripts/hidden.mjs'), '-->', line('no-console')].join('\n') + '\n';
  const expected = [
    { line: 2, target: 'scripts/a.mjs' },
    { line: 8, target: 'no-console' },
  ];
  expect(enforcedByLines(text)).toEqual(expected);
  expect(enforcedByLines(BOM + text.replace(/\n/g, '\r\n'))).toEqual(expected);
  expect(ENFORCED_BY_LINE.test(line('x.y'))).toBe(true);
  expect(ENFORCED_BY_LINE.test('- a convention without a target')).toBe(false);
});

it('risk:regression targetPresent drops a leading ./ and reads a folder target as a start of a path (12-ac-11, D-14)', () => {
  const paths = new Set(['scripts/check.mjs', 'test/policies/a.test.ts']);
  expect(targetPresent(paths, 'scripts/check.mjs')).toBe(true);
  expect(targetPresent(paths, './scripts/check.mjs')).toBe(true);
  expect(targetPresent(paths, 'test/policies/')).toBe(true);
  expect(targetPresent(paths, 'test/other/')).toBe(false);
  expect(targetPresent(paths, 'scripts/missing.mjs')).toBe(false);
});

it('risk:regression a missing path-like target is a finding at its line, and an existing path, folder, ./ path or rule id gives none (12-ac-11, D-14, D-22)', () => {
  const text = ['# Conventions', line('scripts/check-commits.mjs'), line('scripts/present.mjs'), line('./tools/lint.sh'), line('test/policies/'), line('no-restricted-imports'), line('@typescript-eslint/no-explicit-any')].join('\n') + '\n';
  const tree = ['scripts/present.mjs', 'tools/lint.sh', 'test/policies/one.test.ts'];
  const list = found(text, tree);
  expect(list.map((f) => [f.file, f.line])).toEqual([[FILE, 2]]);
  expect(list[0].reason).toContain('"scripts/check-commits.mjs"');
  expect(found(text, [...tree, 'scripts/check-commits.mjs'])).toEqual([]);
  expect(found(undefined)).toEqual([]);
});

it('risk:security a target is compared as a string and never opened: a .. or absolute target is just a missing path (T-12-40)', () => {
  const list = found([line('../../etc/passwd.txt'), line('/etc/shadow.conf')].join('\n') + '\n');
  expect(list.map((f) => f.line)).toEqual([1, 2]);
});

it('risk:regression the rule is a warning in the table, in OVERRIDABLE, and a team can raise it through strictness.levels (12-ac-11, D-14)', () => {
  expect(RULES.find((r) => r.id === 'lint.conventions-enforced-by')?.level).toBe('warning');
  expect(OVERRIDABLE).toContain('lint.conventions-enforced-by');
  const raised = resolveStrictness({ strictness: { levels: { 'lint.conventions-enforced-by': 'error' } } } as unknown as AccordConfig);
  expect(effectiveLevel('lint.conventions-enforced-by', 'warning', raised)).toBe('error');
  expect(effectiveLevel('lint.conventions-enforced-by', 'warning', resolveStrictness({} as unknown as AccordConfig))).toBe('warning');
  const finding = lintSnapshot(snap(line('scripts/none.mjs') + '\n')).findings.filter((f) => f.rule === 'lint.conventions-enforced-by');
  expect(finding.map((f) => [f.level, f.line])).toEqual([['warning', 1]]);
});

// typed targets (14-01, D-18): the prefixes sit inside the shipped token class, and a bare target still reads the way it did before
import { enforcedByTarget } from '../src/product/enforced-by.js';

it('risk:parsing enforcedByTarget reads the lint, path, test and prose forms and keeps everything else bare (D-18)', () => {
  expect(enforcedByTarget('lint:no-restricted-imports')).toEqual({ kind: 'lint', value: 'no-restricted-imports' });
  expect(enforcedByTarget('path:docs/rounding.md')).toEqual({ kind: 'path', value: 'docs/rounding.md' });
  expect(enforcedByTarget('test:packages/a/test/b.test.ts')).toEqual({ kind: 'test', value: 'packages/a/test/b.test.ts' });
  expect(enforcedByTarget('prose')).toEqual({ kind: 'prose', value: 'prose' });
  for (const t of ['import/no-cycle', './scripts/check.mjs', '@typescript-eslint/no-explicit-any', 'E501', 'test/policies/', 'eslint:recommended', 'lint:', 'path:', 'test:']) {
    expect(enforcedByTarget(t), t).toEqual({ kind: 'bare', value: t });
  }
});

it('risk:regression every target token the 0.31.0 grammar accepts still matches the line shape and reads bare or typed, never lost (D-18)', () => {
  for (const t of ['lint:x', 'path:docs/a.md', 'test:packages/a/test/b.test.ts', 'prose', 'import/no-cycle', 'scripts/check.mjs', '@scope/rule']) {
    expect(ENFORCED_BY_LINE.test(line(t)), t).toBe(true);
  }
  expect(enforcedByLines([line('path:docs/a.md'), line('lint:x'), line('prose')].join('\n'))).toEqual([
    { line: 1, target: 'path:docs/a.md' },
    { line: 2, target: 'lint:x' },
  ]);
});

it('risk:regression a path: target is judged as a path whatever its shape, and lint:, test: and prose targets are never judged here (D-18)', () => {
  const text = [line('path:docs/missing.md'), line('path:Makefile'), line('path:docs/here.md'), line('lint:no-such-rule'), line('test:packages/none/test/x.test.ts'), line('prose'), line('scripts/gone.mjs')].join('\n') + '\n';
  const list = found(text, ['docs/here.md']);
  expect(list.map((f) => f.line)).toEqual([1, 2, 7]);
  expect(list[0].reason).toContain('"docs/missing.md"');
  expect(list[0].reason).not.toContain('path:');
  expect(found(text, ['docs/here.md', 'docs/missing.md', 'Makefile', 'scripts/gone.mjs'])).toEqual([]);
});
