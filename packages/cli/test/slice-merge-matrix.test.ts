// Where slice 2 starts once slice 1 has merged, under every way a pull request ends, with its branch kept or deleted, in CI and in a fresh clone. One `it` per row of the matrix; every row is real git
// (a bare origin, a developer clone, a forge that merges), and no row refuses: the fallback is a wider range with one warning line.
import { mkdtempSync, renameSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { loadSnapshot, recordSlicePr, recordSliceStart, sliceScope } from '@accord-dev/accord-core';
import { loadFromFs } from '../src/load/fs.js';
import { gitSliceSize, sliceStart, sliceStartOf } from '../src/load/slice-size.js';
import { sliceTouched, withSliceTouched } from '../src/load/slice-touched.js';
import { readSlices, recordSlice } from '../src/load/slices.js';
import { cleanup, commitAll, commitMsg, gitRun, mergeMsg, writeFiles } from './helpers/repo.js';
import { reposCopy, useRepoSandboxes, type Repos } from './helpers/repos.js';
import { advanceMain, CLAIM, cleanSlices, deleteBranch, freshClone, LEDGER, lockRef, mergeStyle, PLAN, pullRef, SLICE_2, twoSlices, type TwoSlices, type TwoSlicesOptions } from './helpers/slice-merge.js';

useRepoSandboxes();

afterEach(() => {
  cleanSlices();
  vi.unstubAllEnvs();
});

const snapshotOf = (dir: string) => loadSnapshot(loadFromFs(dir));
const startOf2 = (dir: string) => sliceStartOf(dir, snapshotOf(dir), 'ST-9', 2);

it('risk:regression M2 a merge commit with the previous branch deleted: the start is slice 1\'s pull request head, fetched from origin', () => {
  const box = twoSlices({ start: false, pr: 7 });
  mergeStyle(box.origin, CLAIM, 'merge');
  deleteBranch(box.origin, CLAIM, box.dev);
  pullRef(box.origin, 7, box.s1);
  gitRun(box.dev, 'fetch', '-q', 'origin');
  // the public reader answers too, not only the one that says how it read
  expect(sliceStart(box.dev, snapshotOf(box.dev), 'ST-9', 2)).toBe(box.s1);
  expect(startOf2(box.dev)).toEqual({ sha: box.s1, source: 'pull' });
  expect(gitRun(box.dev, 'rev-parse', 'refs/accord/pull/7').trim()).toBe(box.s1);
});

it('risk:regression M11 CI: no local index, the committed ledger line decides even with the previous branch gone', () => {
  vi.stubEnv('CI', 'true');
  const box = twoSlices();
  deleteBranch(box.origin, CLAIM, box.dev);
  expect(readSlices(box.dev)).toEqual([]);
  expect(startOf2(box.dev)).toEqual({ sha: box.s1, source: 'record' });
});

it('risk:regression M12 a fresh clone with the ledger line: no local slice 1 branch and no index, the recorded start', () => {
  const box = twoSlices();
  deleteBranch(box.origin, CLAIM);
  const fresh = freshClone(box.origin, SLICE_2);
  expect(readSlices(fresh)).toEqual([]);
  expect(gitRun(fresh, 'branch', '--list', CLAIM).trim()).toBe('');
  expect(startOf2(fresh)).toEqual({ sha: box.s1, source: 'record' });
});

it('risk:regression M12 a fresh clone with only the pull request line: the start is the pull request head fetched from origin', () => {
  const box = twoSlices({ start: false, pr: 7 });
  mergeStyle(box.origin, CLAIM, 'merge');
  deleteBranch(box.origin, CLAIM);
  pullRef(box.origin, 7, box.s1);
  const fresh = freshClone(box.origin, SLICE_2);
  expect(startOf2(fresh)).toEqual({ sha: box.s1, source: 'pull' });
});

/** True when `a` is `b` or an ancestor of it. */
const reaches = (dir: string, a: string, b: string): boolean => {
  try {
    gitRun(dir, 'merge-base', '--is-ancestor', a, b);
    return true;
  } catch {
    return false;
  }
};
/** The files `start...HEAD` changes, sorted. */
const changed = (dir: string, start: string): string[] => gitRun(dir, 'diff', '--name-only', `${start}...HEAD`).trim().split('\n').filter((l) => l !== '');
const WARNING = "warning: slice 2's start is not recorded and its previous branch and pull request cannot be read; every change since origin/main is counted as this slice's";

it('risk:regression M1 a merge commit with the previous branch kept: the start is slice 1\'s tip and slice 1\'s files are not slice 2\'s', () => {
  const box = twoSlices();
  mergeStyle(box.origin, CLAIM, 'merge');
  gitRun(box.dev, 'fetch', '-q', 'origin');
  expect(startOf2(box.dev)).toEqual({ sha: box.s1, source: 'record' });
  expect(changed(box.dev, box.s1)).toEqual([LEDGER, 'src/b.ts']);
});

it('risk:regression M5 a rebase merge, then slice 2 rebased onto main: the recorded start is no longer in its history, so the start is an earlier commit, never a later one', () => {
  const box = twoSlices();
  advanceMain(box.origin, { 'docs.md': 'd\n' });
  const merged = mergeStyle(box.origin, CLAIM, 'rebase');
  deleteBranch(box.origin, CLAIM, box.dev);
  gitRun(box.dev, 'fetch', '-q', 'origin');
  gitRun(box.dev, 'rebase', '-q', '--onto', 'origin/main', box.s1, SLICE_2);
  expect(reaches(box.dev, box.s1, 'HEAD')).toBe(false);
  const got = startOf2(box.dev);
  expect(got).toEqual({ sha: box.base, source: 'record' });
  expect(reaches(box.dev, box.base, merged)).toBe(true);
  expect(got?.sha).not.toBe(merged);
});

it('risk:regression M8 a teammate\'s pull-merge into slice 2: the start stays at slice 1\'s tip, and the teammate\'s commit and mine are both slice 2\'s', () => {
  const box = twoSlices();
  const mate = freshClone(box.origin, SLICE_2);
  writeFiles(mate, { 'src/mate.ts': 'm\n' });
  commitMsg(mate, 'teammate work');
  gitRun(mate, 'push', '-q', 'origin', 'HEAD');
  writeFiles(box.dev, { 'src/c.ts': 'c\n' });
  commitMsg(box.dev, 'my work');
  gitRun(box.dev, 'fetch', '-q', 'origin');
  mergeMsg(box.dev, `origin/${SLICE_2}`, 'Merge the teammate\'s work');
  expect(startOf2(box.dev)).toEqual({ sha: box.s1, source: 'record' });
  expect(changed(box.dev, box.s1)).toEqual([LEDGER, 'src/b.ts', 'src/c.ts', 'src/mate.ts']);
});

it('risk:regression M9 slice 2 synced main after slice 1 was squash merged: the start is never past slice 1\'s tip', () => {
  const box = twoSlices();
  gitRun(box.dev, 'checkout', '-q', CLAIM);
  writeFiles(box.dev, { 'src/fix.ts': 'f\n' });
  commitMsg(box.dev, 'slice 1 review fix');
  gitRun(box.dev, 'push', '-q', 'origin', CLAIM);
  gitRun(box.dev, 'checkout', '-q', SLICE_2);
  mergeStyle(box.origin, CLAIM, 'squash');
  gitRun(box.dev, 'fetch', '-q', 'origin');
  mergeMsg(box.dev, 'origin/main', 'Sync main');
  const got = startOf2(box.dev);
  expect(got).toEqual({ sha: box.s1, source: 'record' });
  expect(reaches(box.dev, box.s1, 'HEAD')).toBe(true);
  expect(changed(box.dev, box.s1)).toContain('src/b.ts');
});

it('risk:regression M10 a stale local previous branch behind origin: the origin copy wins, so a slice 1 fix merged into slice 2 is not slice 2\'s', () => {
  const box = twoSlices();
  const mate = freshClone(box.origin, CLAIM);
  writeFiles(mate, { 'src/fix.ts': 'f\n' });
  const fix = commitMsg(mate, 'slice 1 review fix');
  gitRun(mate, 'push', '-q', 'origin', 'HEAD');
  gitRun(box.dev, 'fetch', '-q', 'origin');
  mergeMsg(box.dev, `origin/${CLAIM}`, 'Bring in the slice 1 fix');
  expect(gitRun(box.dev, 'rev-parse', `refs/heads/${CLAIM}`).trim()).toBe(box.s1);
  expect(startOf2(box.dev)).toEqual({ sha: fix, source: 'record' });
  expect(changed(box.dev, fix)).toEqual([LEDGER, 'src/b.ts']);
});

it('risk:regression M13 nothing resolves (no record, no index, no previous branch, no pull request head): the start is the default branch\'s merge base with one warning, and nothing refuses', () => {
  const box = twoSlices({ start: false });
  deleteBranch(box.origin, CLAIM, box.dev);
  const got = startOf2(box.dev);
  expect(got).toEqual({ sha: box.base, source: 'default', warning: WARNING });
  expect(got?.warning).not.toContain('\n');
  expect(sliceStart(box.dev, snapshotOf(box.dev), 'ST-9', 2)).toBe(box.base);
});

it('risk:regression Edge adjacency: a recorded start equal to HEAD is an empty range, not an error and not a wider read', () => {
  const box = twoSlices({ start: false, work: false });
  const head = gitRun(box.dev, 'rev-parse', 'HEAD').trim();
  writeFiles(box.dev, { [LEDGER]: recordSliceStart(undefined, 2, head) as string });
  const snap = snapshotOf(box.dev);
  expect(sliceStartOf(box.dev, snap, 'ST-9', 2)).toEqual({ sha: head, source: 'record' });
  expect(gitSliceSize(box.dev, snap, 'ST-9', 2, () => [])).toEqual({ n: 2, code: 0, test: 0, docs: 0, total: 0 });
});

it('risk:regression Edge concurrency: two different start lines for one slice are no record, and the reader falls to the previous branch', () => {
  const box = twoSlices();
  writeFiles(box.dev, { [LEDGER]: `# Ledger\n\n## Slices\n- slice 2 start ${box.s1}\n- slice 2 start ${box.base}\n` });
  expect(startOf2(box.dev)).toEqual({ sha: box.s1, source: 'branch' });
});

it('risk:regression Edge concurrency: a pull request ref locked by another run makes the fetch fail, and the reader falls to the default branch with the warning', async () => {
  const box = twoSlices({ start: false, pr: 7 });
  deleteBranch(box.origin, CLAIM, box.dev);
  pullRef(box.origin, 7, box.s1);
  lockRef(box.dev, 'refs/accord/pull/7');
  expect(startOf2(box.dev)).toEqual({ sha: box.base, source: 'default', warning: WARNING });
  // the same repository once the other run is done reads the head, in the next command: a failed fetch is remembered for the rest of one process (WR-03), so the next command is a fresh module load
  rmSync(join(box.dev, '.git', 'refs', 'accord', 'pull', '7.lock'));
  vi.resetModules();
  const next = await import('../src/load/slice-size.js');
  expect(next.sliceStartOf(box.dev, snapshotOf(box.dev), 'ST-9', 2)).toEqual({ sha: box.s1, source: 'pull' });
});

it('risk:regression Edge sibling: a same-named branch of another ticket on other history does not move a recorded start', () => {
  const box = twoSlices();
  deleteBranch(box.origin, CLAIM, box.dev);
  gitRun(box.dev, 'checkout', '-q', '-b', CLAIM, box.base);
  writeFiles(box.dev, { 'src/sibling.ts': 's\n' });
  commitMsg(box.dev, 'a sibling ticket\'s work');
  gitRun(box.dev, 'checkout', '-q', SLICE_2);
  expect(startOf2(box.dev)).toEqual({ sha: box.s1, source: 'record' });
});

const planTask = (n: number, file: string, ac: number): string =>
  [`## Task ${n}: Step ${n}`, `covers: @ac-${ac}`, `files: ${file}`, `verify: ${ac === 1 ? 'export#writes-csv' : 'export#escapes-commas'} (@ac-${ac})`, 'after: none', `Change ${file}.`, ''].join('\n');
const planSlice = (n: number, tasks: string, repo: string): string => `## Slice ${n}: Part ${n}\nrepo: ${repo}\ntasks: ${tasks}\ncovers: @ac-${n}\n`;

/**
 * ST-9 in the `svc` clone with both slices in `tools`: slice 1 on `slice/ST-9/1` of the tools clone (pushed), slice 2 on `slice/ST-9/2` cut at its tip. The tools clone is left on slice 2. Returns slice 1's tip and
 * the tools baseline; the svc ledger is written by the test that needs one.
 */
function toolsSlices(r: Repos): { t1: string; baseline: string } {
  const baseline = r.git(r.tools, 'rev-parse', 'refs/remotes/origin/main').trim();
  const svcBase = r.git(r.svc, 'rev-parse', 'HEAD').trim();
  const text = ['---', `baseline: ${svcBase}`, `baseline_tools: ${baseline}`, '---', '', '# Plan', '', planTask(1, 'tools:src/Tools.cs', 1), planTask(2, 'tools:src/Other.cs', 2), planSlice(1, '1', 'tools'), planSlice(2, '2', 'tools')].join('\n');
  writeFiles(r.svc, { 'accord/tickets/ST-9/plan.md': text });
  r.git(r.tools, 'switch', '-q', '-c', 'slice/ST-9/1');
  writeFiles(r.tools, { 'src/Added.cs': 'a\n' });
  const t1 = commitAll(r.tools, 'tools slice one');
  r.git(r.tools, 'push', '-q', 'origin', 'slice/ST-9/1');
  r.git(r.tools, 'switch', '-q', '-c', 'slice/ST-9/2');
  writeFiles(r.tools, { 'src/Two.cs': 'two\n' });
  commitAll(r.tools, 'tools slice two');
  return { t1, baseline };
}

it('risk:regression Repository slice: slice 2 of tools, whose slice 1 branch was squash merged and deleted in the tools clone, starts at the pull request head fetched from the tools origin', () => {
  const r = reposCopy();
  const { t1 } = toolsSlices(r);
  writeFiles(r.svc, { [LEDGER]: recordSlicePr(undefined, 1, 3, 'tools') as string });
  mergeStyle(r.toolsRemote, 'slice/ST-9/1', 'squash');
  deleteBranch(r.toolsRemote, 'slice/ST-9/1', r.tools);
  pullRef(r.toolsRemote, 3, t1);
  expect(startOf2(r.svc)).toEqual({ sha: t1, source: 'pull' });
  // the head is cached in the clone the slice lives in, not in this repository
  expect(r.git(r.tools, 'rev-parse', 'refs/accord/pull/3').trim()).toBe(t1);
  expect(() => r.git(r.svc, 'rev-parse', '--verify', '-q', 'refs/accord/pull/3')).toThrow();
});

it('risk:regression Repository slice: the ledger line keyed by the repository decides in the tools clone, and a line of this repository\'s own slice 2 does not', () => {
  const r = reposCopy();
  const { t1 } = toolsSlices(r);
  writeFiles(r.svc, { [LEDGER]: `# Ledger\n\n## Slices\n- slice 2 start ${t1} tools\n- slice 2 start ${r.git(r.svc, 'rev-parse', 'HEAD').trim()}\n` });
  mergeStyle(r.toolsRemote, 'slice/ST-9/1', 'squash');
  deleteBranch(r.toolsRemote, 'slice/ST-9/1', r.tools);
  expect(startOf2(r.svc)).toEqual({ sha: t1, source: 'record' });
});

it('risk:regression Index: a slice opened by an older accord, whose only record is the local index, is read from the index', () => {
  const box = twoSlices({ start: false });
  deleteBranch(box.origin, CLAIM, box.dev);
  recordSlice(box.dev, 'ST-9', 2, box.s1);
  expect(readSlices(box.dev)).toEqual([{ id: 'ST-9', n: 2, start: box.s1 }]);
  expect(startOf2(box.dev)).toEqual({ sha: box.s1, source: 'index' });
});

it('risk:regression Repository slice: with no clone of the repository on this machine the start is undefined, as before', () => {
  const r = reposCopy();
  toolsSlices(r);
  const elsewhere = mkdtempSync(join(tmpdir(), 'accord-sm-gone-'));
  renameSync(r.tools, join(elsewhere, 'tools'));
  try {
    expect(startOf2(r.svc)).toBeUndefined();
  } finally {
    cleanup(elsewhere);
  }
});

/** The plan of `twoSlices` with a third slice, so that slice 2 is not the last one and core reads its `earlier` list, and a baseline git knows. */
const planOf = (base: string): string =>
  PLAN.replace('abc1234', base).replace('## Slice 1:', planTask(3, 'src/c.ts', 3) + '\n## Slice 1:') + '\n' + ['## Slice 3: Third', 'tasks: 3', 'covers: @ac-3', ''].join('\n');

/**
 * `twoSlices` plus one commit on slice 2 that changes `src/a.ts`, the file slice 1 delivered, and gives the plan a baseline git knows and a third slice (the plan record is a ticket record, so it is no file of any slice).
 * Slice 2's start line is recorded, as `accord slice open` writes it.
 */
function deliveredBox(o: TwoSlicesOptions & { edit?: boolean } = {}): TwoSlices {
  const box = twoSlices(o);
  writeFiles(box.dev, { 'accord/tickets/ST-9/plan.md': planOf(box.base), ...(o.edit === false ? {} : { 'src/a.ts': 'a2\n' }) });
  commitMsg(box.dev, o.edit === false ? 'plan baseline' : 'slice 2 fixes slice 1 code');
  return box;
}
/** The fact `accord review-package` and `accord gate done` read for slice 2. */
const factOf = (dir: string) => withSliceTouched(dir, snapshotOf(dir), 'ST-9', 2).sliceTouched?.['ST-9'];
const UNREADABLE = "slice 1's branch and pull request cannot be read; every file this slice changes is counted as touching it";
/** What slice 1 delivered that slice 2 changes, as the host reads it. */
const touchedOf = (dir: string) => sliceTouched(dir, snapshotOf(dir), 'ST-9', 2);
const SLICE_1_A = [{ slice: 1, files: ['src/a.ts'], merged: false }];

it('risk:regression M4 delivered: slice 1 squash merged and its branch deleted, read through its pull request head, is still touched by slice 2', () => {
  const box = deliveredBox({ pr: 5 });
  mergeStyle(box.origin, CLAIM, 'squash');
  pullRef(box.origin, 5, box.s1);
  deleteBranch(box.origin, CLAIM, box.dev);
  gitRun(box.dev, 'fetch', '-q', 'origin');
  expect(touchedOf(box.dev)).toEqual(SLICE_1_A);
  const fact = withSliceTouched(box.dev, snapshotOf(box.dev), 'ST-9', 2);
  expect(fact.sliceTouched?.['ST-9']).toEqual({ n: 2, touched: SLICE_1_A });
  expect(sliceScope(fact, 'ST-9', 2)?.earlier).toEqual(['ac-1']);
});

it('risk:regression M4 delivered, branch kept: the same answer, read from the kept branch', () => {
  const box = deliveredBox({ pr: 5 });
  mergeStyle(box.origin, CLAIM, 'squash');
  gitRun(box.dev, 'fetch', '-q', 'origin');
  expect(touchedOf(box.dev)).toEqual(SLICE_1_A);
  expect(sliceScope(withSliceTouched(box.dev, snapshotOf(box.dev), 'ST-9', 2), 'ST-9', 2)?.earlier).toEqual(['ac-1']);
});

it('risk:regression M3 delivered: a squash merge with the branch kept, main moved on, reads slice 1 from its kept branch though the squash commit is not slice 1\'s tip', () => {
  const box = deliveredBox({ pr: 5 });
  advanceMain(box.origin, { 'docs.md': 'd\n' });
  mergeStyle(box.origin, CLAIM, 'squash');
  gitRun(box.dev, 'fetch', '-q', 'origin');
  expect(reaches(box.dev, box.s1, 'origin/main')).toBe(false);
  expect(touchedOf(box.dev)).toEqual(SLICE_1_A);
});

it('risk:regression M6 delivered: a fast-forwarded slice 1 with its branch deleted and a later merge commit on main is not empty, it is read through its pull request head', () => {
  const box = deliveredBox({ pr: 5 });
  mergeStyle(box.origin, CLAIM, 'ff');
  pullRef(box.origin, 5, box.s1);
  mergeStyle(box.origin, SLICE_2, 'merge');
  deleteBranch(box.origin, CLAIM, box.dev);
  gitRun(box.dev, 'fetch', '-q', 'origin');
  expect(touchedOf(box.dev)).toEqual([{ slice: 1, files: ['src/a.ts'], merged: true }]);
});

it('risk:regression M7 delivered: a kept slice 1 branch that merged and then gained a commit keeps its merged files and counts the new ones', () => {
  const box = deliveredBox({ pr: 5 });
  mergeStyle(box.origin, CLAIM, 'merge');
  gitRun(box.dev, 'checkout', '-q', CLAIM);
  writeFiles(box.dev, { 'src/fix.ts': 'f\n' });
  commitMsg(box.dev, 'slice 1 fix after its merge');
  gitRun(box.dev, 'push', '-q', 'origin', CLAIM);
  gitRun(box.dev, 'checkout', '-q', SLICE_2);
  writeFiles(box.dev, { 'src/fix.ts': 'mine\n' });
  commitMsg(box.dev, 'slice 2 edits the fix');
  gitRun(box.dev, 'fetch', '-q', 'origin');
  expect(touchedOf(box.dev)).toEqual([{ slice: 1, files: ['src/a.ts', 'src/fix.ts'], merged: false }]);
});

it('risk:regression M9 delivered: slice 2 synced main after the squash merge, and the fix slice 1 gained later is still slice 1\'s delivered file', () => {
  const box = deliveredBox({ pr: 5, edit: false });
  gitRun(box.dev, 'checkout', '-q', CLAIM);
  writeFiles(box.dev, { 'src/fix.ts': 'f\n' });
  commitMsg(box.dev, 'slice 1 review fix');
  gitRun(box.dev, 'push', '-q', 'origin', CLAIM);
  gitRun(box.dev, 'checkout', '-q', SLICE_2);
  mergeStyle(box.origin, CLAIM, 'squash');
  gitRun(box.dev, 'fetch', '-q', 'origin');
  mergeMsg(box.dev, 'origin/main', 'Sync main');
  expect(touchedOf(box.dev)).toEqual([{ slice: 1, files: ['src/fix.ts'], merged: false }]);
});

it('risk:regression M10 delivered: a stale local slice 1 branch behind origin does not hide the commits origin has', () => {
  const box = deliveredBox({ pr: 5 });
  const mate = freshClone(box.origin, CLAIM);
  writeFiles(mate, { 'src/fix.ts': 'f\n' });
  commitMsg(mate, 'slice 1 review fix');
  gitRun(mate, 'push', '-q', 'origin', 'HEAD');
  gitRun(box.dev, 'fetch', '-q', 'origin');
  writeFiles(box.dev, { 'src/fix.ts': 'mine\n' });
  commitMsg(box.dev, 'slice 2 edits the fix');
  expect(gitRun(box.dev, 'rev-parse', `refs/heads/${CLAIM}`).trim()).toBe(box.s1);
  expect(touchedOf(box.dev)).toEqual([{ slice: 1, files: ['src/a.ts', 'src/fix.ts'], merged: false }]);
});

it('risk:regression M13 delivered: no branch, no pull request line and no ref counts every file slice 2 changes as touching slice 1, with one warning and no error', () => {
  const box = deliveredBox();
  deleteBranch(box.origin, CLAIM, box.dev);
  const fact = factOf(box.dev);
  expect(fact).toEqual({ n: 2, touched: [{ slice: 1, files: ['src/a.ts', 'src/b.ts'], merged: false }], warnings: [UNREADABLE] });
  expect(sliceScope(withSliceTouched(box.dev, snapshotOf(box.dev), 'ST-9', 2), 'ST-9', 2)?.earlier).toEqual(['ac-1']);
});
