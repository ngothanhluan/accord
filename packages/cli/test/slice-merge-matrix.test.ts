// Where slice 2 starts once slice 1 has merged, under every way a pull request ends, with its branch kept or deleted, in CI and in a fresh clone. One `it` per row of the matrix; every row is real git
// (a bare origin, a developer clone, a forge that merges), and no row refuses: the fallback is a wider range with one warning line.
import { afterEach, expect, it, vi } from 'vitest';
import { loadSnapshot } from '@accord-dev/accord-core';
import { loadFromFs } from '../src/load/fs.js';
import { sliceStart, sliceStartOf } from '../src/load/slice-size.js';
import { readSlices } from '../src/load/slices.js';
import { gitRun } from './helpers/repo.js';
import { CLAIM, cleanSlices, deleteBranch, freshClone, mergeStyle, pullRef, SLICE_2, twoSlices } from './helpers/slice-merge.js';

afterEach(() => {
  cleanSlices();
  vi.unstubAllEnvs();
});

const snapshotOf = (dir: string) => loadSnapshot(loadFromFs(dir));
const startOf2 = (dir: string) => sliceStartOf(dir, snapshotOf(dir), 'ST-9', 2);

it('M2 a merge commit with the previous branch deleted: the start is slice 1\'s pull request head, fetched from origin', () => {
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

it('M11 CI: no local index, the committed ledger line decides even with the previous branch gone', () => {
  vi.stubEnv('CI', 'true');
  const box = twoSlices();
  deleteBranch(box.origin, CLAIM, box.dev);
  expect(readSlices(box.dev)).toEqual([]);
  expect(startOf2(box.dev)).toEqual({ sha: box.s1, source: 'record' });
});

it('M12 a fresh clone with the ledger line: no local slice 1 branch and no index, the recorded start', () => {
  const box = twoSlices();
  deleteBranch(box.origin, CLAIM);
  const fresh = freshClone(box.origin, SLICE_2);
  expect(readSlices(fresh)).toEqual([]);
  expect(gitRun(fresh, 'branch', '--list', CLAIM).trim()).toBe('');
  expect(startOf2(fresh)).toEqual({ sha: box.s1, source: 'record' });
});

it('M12 a fresh clone with only the pull request line: the start is the pull request head fetched from origin', () => {
  const box = twoSlices({ start: false, pr: 7 });
  mergeStyle(box.origin, CLAIM, 'merge');
  deleteBranch(box.origin, CLAIM);
  pullRef(box.origin, 7, box.s1);
  const fresh = freshClone(box.origin, SLICE_2);
  expect(startOf2(fresh)).toEqual({ sha: box.s1, source: 'pull' });
});
