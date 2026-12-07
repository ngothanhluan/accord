// The size cap of the delivered product text judged by `accord lint --base <rev>` on a real repository: only a pull request that grows a total already over the cap fails,
// an unrelated one never does, and a base git cannot read is a warning (14-02, D-13, D-14).
import { afterEach, expect, it } from 'vitest';
import { CONFIG } from '../../../test/helpers/lane.js';
import { cleanup, commitAll, gitRun, makeEmptyRepo, run, writeFiles } from './helpers/repo.js';

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length > 0) cleanup(dirs.pop() as string);
});

const CONVENTIONS = 'accord/product/conventions.md';
const GLOSSARY = 'accord/product/glossary.md';

/** `count` valid convention lines of 100 bytes each (99 characters and the newline). */
const lines = (count: number): string => Array.from({ length: count }, (_, i) => `- convention ${String(i).padStart(4, '0')} ${'x'.repeat(81)}`).join('\n') + '\n';
const BIG = '# Conventions\n' + lines(307); // about 30 KiB, over the default 24 KiB
const SMALL = '# Conventions\n' + lines(100); // about 10 KiB

/** A repository on `main` holding `files`, then a branch `feat` checked out. */
function repoOn(files: Record<string, string>): string {
  const repo = makeEmptyRepo();
  dirs.push(repo);
  gitRun(repo, 'symbolic-ref', 'HEAD', 'refs/heads/main');
  writeFiles(repo, { 'accord/config.yml': CONFIG, 'src/code.ts': 'export const a = 1;\n', ...files });
  commitAll(repo, 'main');
  gitRun(repo, 'checkout', '-q', '-b', 'feat');
  return repo;
}

interface Found {
  rule: string;
  level: string;
  file: string;
  reason: string;
}
async function lintBase(repo: string, base = 'main'): Promise<{ code: number; found: Found[]; out: string }> {
  // the `=` form, so a base that starts with a dash reaches the command as its value and is not taken for another option
  const r = await run(['lint', `--base=${base}`, '--json'], repo);
  const all = JSON.parse(r.out).findings as Found[];
  return { code: r.code, found: all.filter((f) => f.rule === 'lint.product-cap'), out: r.out + r.err };
}

it('risk:regression a branch that grows a product text already over the cap fails lint with both totals named (D-14)', async () => {
  const repo = repoOn({ [CONVENTIONS]: BIG });
  writeFiles(repo, { [GLOSSARY]: '# Glossary\n\n- **Invoice** — a bill sent to a customer\n' });
  commitAll(repo, 'grow');
  const r = await lintBase(repo);
  expect(r.found.map((f) => [f.rule, f.level]), r.out).toEqual([['lint.product-cap', 'error']]);
  expect(r.found[0].reason).toMatch(/\b3\d{4}\b.*\b3\d{4}\b.*24576/s);
  expect(r.code, r.out).toBe(1);
}, 120_000);

it('risk:regression a branch that removes a line while the base is over the cap gets a warning and exit 0 (D-14)', async () => {
  const repo = repoOn({ [CONVENTIONS]: BIG });
  writeFiles(repo, { [CONVENTIONS]: '# Conventions\n' + lines(306) });
  commitAll(repo, 'shrink');
  const r = await lintBase(repo);
  expect(r.found.map((f) => [f.rule, f.level]), r.out).toEqual([['lint.product-cap', 'warning']]);
  expect(r.code, r.out).toBe(0);
}, 120_000);

it('risk:regression a branch that stays under the cap has no cap finding (D-14)', async () => {
  const repo = repoOn({ [CONVENTIONS]: SMALL });
  writeFiles(repo, { [GLOSSARY]: '# Glossary\n\n' + Array.from({ length: 20 }, (_, i) => `- **Term${String(i).padStart(2, '0')}** — ${'m'.repeat(90)}`).join('\n') + '\n' });
  commitAll(repo, 'add two KiB');
  const r = await lintBase(repo);
  expect(r.found, r.out).toEqual([]);
  expect(r.code, r.out).toBe(0);
}, 120_000);

it('risk:regression a branch that touches only code while the base is over the cap gets a warning only and exit 0 (D-14)', async () => {
  const repo = repoOn({ [CONVENTIONS]: BIG });
  writeFiles(repo, { 'src/code.ts': 'export const a = 2;\n' });
  commitAll(repo, 'code only');
  const r = await lintBase(repo);
  expect(r.found.map((f) => [f.rule, f.level]), r.out).toEqual([['lint.product-cap', 'warning']]);
  expect(r.code, r.out).toBe(0);
}, 120_000);

it('risk:regression a base revision that does not exist is a warning that the base could not be read, exit 0 (D-14)', async () => {
  const repo = repoOn({ [CONVENTIONS]: BIG });
  const r = await lintBase(repo, 'no-such-branch');
  expect(r.found.map((f) => [f.rule, f.level]), r.out).toEqual([['lint.product-cap', 'warning']]);
  expect(r.found[0].reason).toContain('could not be read');
  expect(r.code, r.out).toBe(0);
}, 120_000);

it('risk:security a base argument that starts with a dash is never read as a git option (T-14-04)', async () => {
  const repo = repoOn({ [CONVENTIONS]: BIG });
  const r = await lintBase(repo, '--upload-pack=touch-pwned');
  expect(r.found.map((f) => f.level), r.out).toEqual(['warning']);
  expect(r.code, r.out).toBe(0);
}, 120_000);
