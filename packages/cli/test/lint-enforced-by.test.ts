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
