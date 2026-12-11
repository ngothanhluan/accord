// GitHub #523 (item 3): a later slice that changes a file an earlier slice delivered is named in the later slice's review package, as `## Earlier slices touched`, with `not merged yet` while the earlier slice's branch is not
// in the default branch. A ticket claimed before SLICE_CHECKS_FROM (0.34.0, mocked below as the running release) gets nothing. Real git in temporary sandboxes.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, commitMsg, gitRun, mergeMsg, run, writeFiles } from './helpers/repo.js';
import { claimedRepo, codeCommit, SLICES } from './helpers/review-budget.js';

vi.mock('../package.json', async (orig) => {
  const m = await orig<{ default: Record<string, unknown> }>();
  return { default: { ...m.default, version: '0.34.0' } };
});

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length > 0) cleanup(dirs.pop() as string);
});

const HEADING = '## Earlier slices touched';

/** The text of the section up to the next `## ` heading; undefined when the package has none. The heading is a line of its own: the slice-integration lens's text names it in a sentence. */
const section = (out: string): string | undefined => {
  const found = out.indexOf('\n' + HEADING + '\n');
  if (found < 0) return undefined;
  const at = found + 1;
  const next = out.indexOf('\n## ', at + 1);
  return out.slice(at, next < 0 ? undefined : next).trimEnd();
};

/**
 * Two slices of T-1: slice 1 on the claim branch changes `src/a.ts`; `slice/T-1/2` is cut at its tip, adds `src/two.ts` and then runs `more` (the commits of slice 2 after that). The checkout is left on slice/T-1/2; the
 * default branch is the local main, which holds neither slice.
 */
function twoSlices(pin: string, more: (repo: string) => void = () => undefined): string {
  const repo = claimedRepo(pin, {}, SLICES);
  dirs.push(repo);
  codeCommit(repo, 'one');
  gitRun(repo, 'switch', '-q', '-c', 'slice/T-1/2');
  writeFiles(repo, { 'src/two.ts': 'export const two = 2;\n' });
  commitMsg(repo, 'feat: slice two');
  more(repo);
  return repo;
}

it("risk:regression a slice that changes a file slice 1 delivered prints `## Earlier slices touched` with `slice 1 (not merged yet): <file>` in its review package (#523 item 3)", async () => {
  const repo = twoSlices('0.34.0', (r) => {
    writeFiles(r, { 'src/a.ts': 'export const a = "fixed in slice two";\n' });
    commitMsg(r, 'fix: slice one code, on slice two');
  });
  const r = await run(['review-package', 'T-1'], repo);
  expect(r.code, r.out + r.err).toBe(0);
  const text = section(r.out);
  expect(text, r.out).toBeDefined();
  expect(text?.split('\n')[2]).toBe('slice 1 (not merged yet): src/a.ts — criteria: `@ac-1` export writes a csv');
  expect(text).toContain('a warning only');
  expect(text).toContain('belongs on its branch, merged forward');
  expect(text).toContain("this slice's verify judges those slices' criteria again");
  // the section follows the Rulings section
  expect(r.out.indexOf('\n' + HEADING + '\n')).toBeGreaterThan(r.out.indexOf('## Rulings that name a file'));
}, 300_000);

it('risk:regression a slice that changes no file of slice 1 has no `## Earlier slices touched` section, and neither has slice 1 itself (#523 item 3)', async () => {
  const repo = twoSlices('0.34.0');
  const second = await run(['review-package', 'T-1'], repo);
  expect(second.code, second.out + second.err).toBe(0);
  expect(section(second.out), second.out).toBeUndefined();
  gitRun(repo, 'switch', '-q', 't/T-1');
  const first = await run(['review-package', 'T-1'], repo);
  expect(first.code, first.out + first.err).toBe(0);
  expect(section(first.out)).toBeUndefined();
}, 300_000);

it("risk:regression slice 1's tip already in the default branch reads `slice 1 (merged): <file>` (#523 item 3)", async () => {
  const repo = twoSlices('0.34.0', (r) => {
    writeFiles(r, { 'src/a.ts': 'export const a = "fixed in slice two";\n' });
    commitMsg(r, 'fix: slice one code, on slice two');
    // the pull request of slice 1 merged: the default branch now holds its tip
    gitRun(r, 'update-ref', 'refs/heads/main', gitRun(r, 'rev-parse', 't/T-1').trim());
  });
  const r = await run(['review-package', 'T-1'], repo);
  expect(r.code, r.out + r.err).toBe(0);
  expect(section(r.out)?.split('\n')[2], r.out).toBe('slice 1 (merged): src/a.ts — criteria: `@ac-1` export writes a csv');
}, 300_000);

it("risk:regression a ticket record and a generated path both slices change are not files slice 1 delivered, so the package has no section (#523 item 3)", async () => {
  const repo = claimedRepo('0.34.0', {}, SLICES);
  dirs.push(repo);
  writeFiles(repo, { 'accord/config.yml': readFileSync(join(repo, 'accord', 'config.yml'), 'utf8') + 'generated:\n  - gen/\n', 'gen/out.txt': 'one\n', 'accord/tickets/T-1/ledger.md': '## Tasks\n- task 1 done abc1234\n' });
  commitMsg(repo, 'feat: slice one, with a generated file and the ledger');
  gitRun(repo, 'switch', '-q', '-c', 'slice/T-1/2');
  writeFiles(repo, { 'src/two.ts': 'export const two = 2;\n', 'gen/out.txt': 'two\n', 'accord/tickets/T-1/ledger.md': '## Tasks\n- task 1 done abc1234\n- task 2 done abc1234\n' });
  commitMsg(repo, 'feat: slice two, regenerated');
  const r = await run(['review-package', 'T-1'], repo);
  expect(r.code, r.out + r.err).toBe(0);
  expect(section(r.out), r.out).toBeUndefined();
}, 300_000);

it("risk:data-loss a slice start git cannot read prints `(cannot tell: <why>)`, never an empty or absent section (#523 item 3)", async () => {
  const repo = twoSlices('0.34.0');
  // slice 2 starts at the merge base with the claim branch; with that branch renamed there is nothing to measure from
  gitRun(repo, 'branch', '-m', 't/T-1', 'work');
  const r = await run(['review-package', 'T-1'], repo);
  expect(r.code, r.out + r.err).toBe(0);
  expect(section(r.out)?.split('\n')[2], r.out).toMatch(/^\(cannot tell: git cannot say where slice 2 starts\)$/);
}, 300_000);

it('risk:compat a ticket claimed before SLICE_CHECKS_FROM gets no `## Earlier slices touched` section, though slice 2 changes slice 1\'s file (#523 item 3)', async () => {
  const repo = twoSlices('0.33.1', (r) => {
    writeFiles(r, { 'src/a.ts': 'export const a = "fixed in slice two";\n' });
    commitMsg(r, 'fix: slice one code, on slice two');
  });
  const r = await run(['review-package', 'T-1'], repo);
  expect(r.code, r.out + r.err).toBe(0);
  expect(section(r.out), r.out).toBeUndefined();
}, 300_000);

it("risk:fail-open a file the default branch changed and both slices merged in is not a file slice 2 changed of slice 1's: no section, though a tree diff of each holds it (#523 item 3)", async () => {
  const repo = claimedRepo('0.34.0', {}, SLICES);
  dirs.push(repo);
  codeCommit(repo, 'one');
  // the default branch changes src/util.ts and slice 1 takes it in with a merge, as `accord worktree sync` does
  gitRun(repo, 'switch', '-q', 'main');
  writeFiles(repo, { 'src/util.ts': 'export const u = 1;\n' });
  commitMsg(repo, 'main: util one');
  gitRun(repo, 'switch', '-q', 't/T-1');
  mergeMsg(repo, 'main', 'sync main into slice one');
  gitRun(repo, 'switch', '-q', '-c', 'slice/T-1/2');
  writeFiles(repo, { 'src/two.ts': 'export const two = 2;\n' });
  commitMsg(repo, 'feat: slice two');
  // the default branch changes it again and slice 2 takes that in the same way
  gitRun(repo, 'switch', '-q', 'main');
  writeFiles(repo, { 'src/util.ts': 'export const u = 2;\n' });
  commitMsg(repo, 'main: util two');
  gitRun(repo, 'switch', '-q', 'slice/T-1/2');
  mergeMsg(repo, 'main', 'sync main into slice two');
  const r = await run(['review-package', 'T-1'], repo);
  expect(r.code, r.out + r.err).toBe(0);
  expect(section(r.out), r.out).toBeUndefined();
}, 300_000);

it("risk:fail-open slice 1's pull request merged and its branch deleted, here and on origin, still reads `slice 1 (merged)` in a clone that holds no record of the cut, not `cannot tell` (#523 item 3)", async () => {
  const repo = twoSlices('0.34.0', (r) => {
    writeFiles(r, { 'src/a.ts': 'export const a = "fixed in slice two";\n' });
    commitMsg(r, 'fix: slice one code, on slice two');
  });
  // slice 1's pull request merged into the default branch and its branch was deleted; nothing but git's history says where it ended
  gitRun(repo, 'update-ref', 'refs/heads/main', gitRun(repo, 'rev-parse', 't/T-1').trim());
  gitRun(repo, 'branch', '-D', 't/T-1');
  const r = await run(['review-package', 'T-1'], repo);
  expect(r.code, r.out + r.err).toBe(0);
  expect(section(r.out)?.split('\n')[2], r.out).toBe('slice 1 (merged): src/a.ts — criteria: `@ac-1` export writes a csv');
}, 300_000);

it("risk:fail-open a fix made on slice 1 after slice 2 was cut and merged forward is still a file slice 1 delivered once slice 1's branch is gone (#523 item 3)", async () => {
  const repo = twoSlices('0.34.0');
  gitRun(repo, 'switch', '-q', 't/T-1');
  writeFiles(repo, { 'src/b.ts': 'export const b = 1;\n' });
  commitMsg(repo, 'fix: slice one, after slice two was cut');
  gitRun(repo, 'switch', '-q', 'slice/T-1/2');
  mergeMsg(repo, 't/T-1', 'merge the fix of slice one forward');
  writeFiles(repo, { 'src/b.ts': 'export const b = 2;\n' });
  commitMsg(repo, 'feat: slice two edits the fix');
  gitRun(repo, 'update-ref', 'refs/heads/main', gitRun(repo, 'rev-parse', 't/T-1').trim());
  gitRun(repo, 'branch', '-D', 't/T-1');
  const r = await run(['review-package', 'T-1'], repo);
  expect(r.code, r.out + r.err).toBe(0);
  expect(section(r.out)?.split('\n')[2], r.out).toBe('slice 1 (merged): src/b.ts — criteria: `@ac-1` export writes a csv');
}, 300_000);

it("risk:fail-open a hand edit made inside the merge of slice 1 into slice 2 (a conflict resolved) is slice 2's change to a file slice 1 delivered (#523 item 3)", async () => {
  const repo = twoSlices('0.34.0');
  gitRun(repo, 'switch', '-q', 't/T-1');
  codeCommit(repo, 'newer');
  gitRun(repo, 'switch', '-q', 'slice/T-1/2');
  gitRun(repo, 'merge', '-q', '--no-ff', '--no-commit', 't/T-1');
  writeFiles(repo, { 'src/a.ts': 'export const a = "resolved by hand";\n' });
  commitMsg(repo, 'merge slice one, resolving src/a.ts');
  const r = await run(['review-package', 'T-1'], repo);
  expect(r.code, r.out + r.err).toBe(0);
  expect(section(r.out)?.split('\n')[2], r.out).toBe('slice 1 (not merged yet): src/a.ts — criteria: `@ac-1` export writes a csv');
}, 300_000);

it("risk:fail-open a teammate's commit that reached slice 2's branch through a pull merge counts as slice 2's change (#523 item 3)", async () => {
  const repo = twoSlices('0.34.0');
  gitRun(repo, 'switch', '-q', '-c', 'teammate');
  writeFiles(repo, { 'src/a.ts': 'export const a = "a teammate edits slice one";\n' });
  commitMsg(repo, 'fix: teammate edits slice one code');
  gitRun(repo, 'switch', '-q', 'slice/T-1/2');
  writeFiles(repo, { 'src/y.ts': 'export const y = 1;\n' });
  commitMsg(repo, 'feat: local commit');
  mergeMsg(repo, 'teammate', 'pull the teammate');
  const r = await run(['review-package', 'T-1'], repo);
  expect(r.code, r.out + r.err).toBe(0);
  expect(section(r.out)?.split('\n')[2], r.out).toBe('slice 1 (not merged yet): src/a.ts — criteria: `@ac-1` export writes a csv');
}, 300_000);
