// A conventions line that names a check which is not there: `accord lint` warns and exits 0, a team can raise it to an error, and a check that exists clears it (12-ac-11, D-14).
import { afterEach, expect, it } from 'vitest';
import { CONFIG } from '../../../test/helpers/lane.js';
import { cleanup, commitAll, makeEmptyRepo, run, writeFiles } from './helpers/repo.js';

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length > 0) cleanup(dirs.pop() as string);
});

const RULE = 'lint.conventions-enforced-by';
const FILE = 'accord/product/conventions.md';
const RAISED = CONFIG + 'strictness:\n  levels:\n    lint.conventions-enforced-by: error\n';
const line = (target: string): string => `- Commit subjects pass the team check — enforced by: ${target}`;
const conventions = (...targets: string[]): string => ['# Conventions', '', ...targets.map(line), ''].join('\n');

/** A committed repository holding a conventions file that names `targets` after enforced by:, plus `files`. */
function committed(targets: string[], config = CONFIG, files: Record<string, string> = {}): string {
  const repo = makeEmptyRepo();
  dirs.push(repo);
  writeFiles(repo, { 'accord/config.yml': config, [FILE]: conventions(...targets), ...files });
  commitAll(repo);
  return repo;
}

interface Found {
  rule: string;
  level: string;
  file: string;
  line?: number;
  reason: string;
}
async function lint(repo: string): Promise<{ code: number; found: Found[]; out: string }> {
  const r = await run(['lint', '--json'], repo);
  return { code: r.code, found: (JSON.parse(r.out).findings as Found[]).filter((f) => f.rule === RULE), out: r.out + r.err };
}

it('risk:regression a conventions line naming a missing path is a warning at its line and lint exits 0 (12-ac-11, D-14)', async () => {
  const r = await lint(committed(['scripts/check-commits.mjs']));
  expect(r.found.map((f) => [f.level, f.file, f.line]), r.out).toEqual([['warning', FILE, 3]]);
  expect(r.found[0].reason).toContain('scripts/check-commits.mjs');
  expect(r.code, r.out).toBe(0);
}, 120_000);

it('risk:regression a team raises the rule through strictness.levels and the same line fails lint (12-ac-11, D-14)', async () => {
  const r = await lint(committed(['scripts/check-commits.mjs'], RAISED));
  expect(r.found.map((f) => [f.level, f.line]), r.out).toEqual([['error', 3]]);
  expect(r.code, r.out).toBe(1);
}, 120_000);

it('risk:regression the finding is gone once the file is committed, and a rule id or prose is never reported by lint (12-ac-11, D-14, D-22)', async () => {
  const repo = committed(['scripts/check-commits.mjs', 'no-restricted-imports', 'prose', 'test/policies/']);
  expect((await lint(repo)).found.map((f) => f.line)).toEqual([3, 6]);
  writeFiles(repo, { 'scripts/check-commits.mjs': 'export {};\n', 'test/policies/one.test.ts': 'export {};\n' });
  commitAll(repo, 'add the checks');
  const after = await lint(repo);
  expect(after.found, after.out).toEqual([]);
  expect(after.code, after.out).toBe(0);
}, 120_000);

// the audit side: a path-shaped target that is no tracked path is a gap; a rule id the scan did not find is a fact that says what the scan could read
const ESLINT = "export default [{ rules: { 'no-restricted-imports': 'error' } }];\n";
async function audit(repo: string): Promise<{ lines: string[]; out: string }> {
  const r = await run(['audit'], repo);
  expect(r.code, r.out + r.err).toBe(0);
  return { lines: r.out.split('\n').filter((l) => l !== ''), out: r.out + r.err };
}
const gapsOf = (a: { lines: string[] }): string[] => a.lines.filter((l) => l.startsWith('gap: enforced-by-missing:'));
const factOf = (a: { lines: string[]; out: string }): string => {
  const found = a.lines.find((l) => l.startsWith('fact: enforced-by:'));
  expect(found, a.out).toBeDefined();
  return found as string;
};

it('risk:regression accord audit lists a missing check with a draft-ticket fix, and the fact counts the lines that name one (12-ac-11, D-14)', async () => {
  const a = await audit(committed(['scripts/check-commits.mjs', 'prose']));
  const gaps = gapsOf(a);
  expect(gaps, a.out).toHaveLength(1);
  expect(gaps[0]).toContain(`${FILE} line 3 names "scripts/check-commits.mjs" after enforced by:, which is no tracked file`);
  expect(gaps[0]).toContain('/accord queue <idea>');
  expect(gaps[0]).toContain('the audit never changes code or configuration');
  expect(factOf(a)).toBe(`fact: enforced-by: 1 lines of ${FILE} name a check; 1 name no tracked file`);
}, 120_000);

const factNamed = (a: { lines: string[] }, name: string): string | undefined => a.lines.find((l) => l.startsWith(`fact: ${name}:`));

it('risk:regression a rule id the scan did not find is a fact and never a gap, and none when the linter config names it (12-ac-11, D-14, D-22)', async () => {
  const without = await audit(committed(['no-restricted-imports', '.gitignore'], CONFIG, { '.gitignore': 'node_modules\n' }));
  expect(gapsOf(without), without.out).toEqual([]);
  const seen = factNamed(without, 'enforced-by-rules');
  expect(seen, without.out).toContain('1 lines of accord/product/conventions.md name a rule id not found in the rules accord could read (line 3 "no-restricted-imports")');
  expect(seen).toContain('does not say the rule is off');
  expect(seen).not.toContain('turns on');
  const named = await audit(committed(['no-restricted-imports', '.gitignore'], CONFIG, { '.gitignore': 'node_modules\n', 'eslint.config.js': ESLINT }));
  expect(gapsOf(named), named.out).toEqual([]);
  expect(factNamed(named, 'enforced-by-rules'), named.out).toBeUndefined();
  expect(factOf(named)).toBe(`fact: enforced-by: 2 lines of ${FILE} name a check; 0 name no tracked file`);
  // lint never reports a rule id, whether or not a linter names it
  expect((await lint(committed(['no-restricted-imports']))).found).toEqual([]);
}, 120_000);

it('risk:regression a rule the scan cannot see (an unquoted key, a preset) is not claimed to be off (12-ac-11, D-22)', async () => {
  const unquoted = await audit(committed(['eqeqeq'], CONFIG, { 'eslint.config.js': 'module.exports = { rules: { eqeqeq: "error" } };\n' }));
  expect(gapsOf(unquoted), unquoted.out).toEqual([]);
  expect(factNamed(unquoted, 'enforced-by-rules'), unquoted.out).toContain('"eqeqeq")');
  const preset = await audit(committed(['no-unused-vars'], CONFIG, { 'eslint.config.js': 'module.exports = { extends: ["eslint:recommended"] };\n' }));
  expect(gapsOf(preset), preset.out).toEqual([]);
  expect(factNamed(preset, 'enforced-by-rules'), preset.out).toContain('name a rule id not found in the rules accord could read');
  expect(preset.out).not.toContain('no rule the linter config turns on');
}, 120_000);

it('risk:regression a file with no line that names a check prints the none fact and no gap (12-ac-11, D-14)', async () => {
  const a = await audit(committed([]));
  expect(factOf(a)).toBe('fact: enforced-by: no line names a check');
  expect(gapsOf(a), a.out).toEqual([]);
}, 120_000);

it('risk:regression seven missing targets give five gaps in line order and a fact that counts two more (12-ac-11, D-14)', async () => {
  const a = await audit(committed(Array.from({ length: 7 }, (_, i) => `scripts/missing-${i + 1}.mjs`)));
  const gaps = gapsOf(a);
  expect(gaps, a.out).toHaveLength(5);
  expect(gaps.map((g) => /scripts\/missing-(\d)\.mjs/.exec(g)?.[1])).toEqual(['1', '2', '3', '4', '5']);
  expect(factOf(a)).toBe(`fact: enforced-by: 7 lines of ${FILE} name a check; 7 name no tracked file, 2 more not listed`);
}, 120_000);

it('risk:regression accord audit lists no gap and no rules fact for a test: or path: target that is tracked', async () => {
  const a = await audit(committed(['test:src/a.test.ts', 'path:src/a.ts'], CONFIG, { 'src/a.ts': 'export {};\n', 'src/a.test.ts': 'export {};\n' }));
  expect(gapsOf(a), a.out).toEqual([]);
  expect(factNamed(a, 'enforced-by-rules'), a.out).toBeUndefined();
  expect(factOf(a)).toBe(`fact: enforced-by: 2 lines of ${FILE} name a check; 0 name no tracked file`);
}, 120_000);

it('risk:regression a missing test: or path: target is a gap with or without a folder, naming the token as the line has it', async () => {
  const a = await audit(committed(['test:src/gone.test.ts', 'path:gone.md', 'test:gone.test.ts']));
  expect(gapsOf(a).map((g) => / line (\d+) names "([^"]+)"/.exec(g)?.slice(1)), a.out).toEqual([
    ['3', 'test:src/gone.test.ts'],
    ['4', 'path:gone.md'],
    ['5', 'test:gone.test.ts'],
  ]);
  expect(factNamed(a, 'enforced-by-rules'), a.out).toBeUndefined();
  expect(factOf(a)).toBe(`fact: enforced-by: 3 lines of ${FILE} name a check; 3 name no tracked file`);
}, 120_000);

it('risk:regression a lint: target is compared with the rules by its rule id, is never a gap, and a bare token reads as before', async () => {
  const targets = ['lint:no-restricted-imports', '.gitignore'];
  const off = await audit(committed(targets, CONFIG, { '.gitignore': 'node_modules\n' }));
  expect(gapsOf(off), off.out).toEqual([]);
  expect(factNamed(off, 'enforced-by-rules'), off.out).toContain('1 lines of accord/product/conventions.md name a rule id not found in the rules accord could read (line 3 "lint:no-restricted-imports")');
  const on = await audit(committed(targets, CONFIG, { '.gitignore': 'node_modules\n', 'eslint.config.js': ESLINT }));
  expect(gapsOf(on), on.out).toEqual([]);
  expect(factNamed(on, 'enforced-by-rules'), on.out).toBeUndefined();
  const bare = await audit(committed(['no-restricted-imports', 'scripts/gone.mjs', 'gone.mjs']));
  expect(gapsOf(bare).map((g) => / names "([^"]+)"/.exec(g)?.[1]), bare.out).toEqual(['scripts/gone.mjs']);
  expect(factNamed(bare, 'enforced-by-rules'), bare.out).toContain('2 lines of accord/product/conventions.md name a rule id not found in the rules accord could read (line 3 "no-restricted-imports", line 5 "gone.mjs")');
}, 120_000);
