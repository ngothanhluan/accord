// A deleted previous branch must not switch the size check off. A slice stacked on slice 1 is measured from where slice 1 ended; once slice 1 merged and its branch was deleted, that point is read from the slice's
// record, then slice 1's pull request head, then the default branch (which over-reports and says so). Real git: a bare origin that plays the forge and a developer clone.
import { afterEach, expect, it } from 'vitest';
import { loadSnapshot } from '@accord-dev/accord-core';
import { defaultRefOf, loadFromFs } from '../src/load/fs.js';
import { gitSliceSize, sliceRange } from '../src/load/slice-size.js';
import { commitMsg, gitRun, writeFiles } from './helpers/repo.js';
import { CLAIM, cleanSlices, deleteBranch, mergeStyle, pullRef, SLICE_2, twoSlices, type TwoSlices, type TwoSlicesOptions } from './helpers/slice-merge.js';

afterEach(cleanSlices);

const snapshotOf = (dir: string) => loadSnapshot(loadFromFs(dir));
const WARNING = "warning: slice 2's start is not recorded and its previous branch and pull request cannot be read; every change since origin/main is counted as this slice's";

/** `twoSlices` with slice 2 holding nothing but a 30-line file of its own, so its size is 30 lines of code. */
function thirtyLines(o: TwoSlicesOptions): TwoSlices {
  const box = twoSlices({ ...o, work: false });
  writeFiles(box.dev, { 'src/big.ts': Array.from({ length: 30 }, (_, i) => `export const v${i} = ${i};`).join('\n') + '\n' });
  commitMsg(box.dev, 'slice 2 work');
  return box;
}

/** Slice 1 squash merged into main and its branch deleted from the forge and the clone. */
function mergedAndGone(box: TwoSlices): void {
  mergeStyle(box.origin, CLAIM, 'squash');
  deleteBranch(box.origin, CLAIM, box.dev);
}

const sizeOf2 = (dir: string) => gitSliceSize(dir, snapshotOf(dir), 'ST-9', 2, () => []);

it('risk:regression slice 1 squash merged and its branch deleted: slice 2 is measured from its recorded start, not left without a size', () => {
  const box = thirtyLines({});
  mergedAndGone(box);
  expect(sizeOf2(box.dev)).toEqual({ n: 2, code: 30, test: 0, docs: 0, total: 30 });
});

it('risk:regression slice 1 squash merged and its branch deleted, only its pull request line left: slice 2 is measured from the pull request head', () => {
  const box = thirtyLines({ start: false, pr: 7 });
  mergedAndGone(box);
  pullRef(box.origin, 7, box.s1);
  expect(sizeOf2(box.dev)).toEqual({ n: 2, code: 30, test: 0, docs: 0, total: 30 });
  const range = sliceRange(box.dev, snapshotOf(box.dev), 'ST-9', 2);
  expect(range).toEqual({ base: box.s1, tip: `refs/heads/${SLICE_2}` });
});

it('risk:regression slice 1 squash merged, its branch deleted and nothing recorded: the size is measured from the default branch and the range carries the warning', () => {
  const box = thirtyLines({ start: false });
  mergedAndGone(box);
  const range = sliceRange(box.dev, snapshotOf(box.dev), 'ST-9', 2);
  expect(range).toEqual({ base: box.base, tip: `refs/heads/${SLICE_2}`, warning: WARNING });
  // slice 1's own change to src/a.ts is counted too: the fallback reports more, never less
  const size = sizeOf2(box.dev);
  expect(size?.code).toBeGreaterThanOrEqual(30);
  expect(size?.total).toBeGreaterThan(30);
});

it('risk:regression the previous branch present: the base is the previous branch, or the default branch once the previous tip is merged into it', () => {
  const box = thirtyLines({});
  const tip = `refs/heads/${SLICE_2}`;
  expect(sliceRange(box.dev, snapshotOf(box.dev), 'ST-9', 2)).toEqual({ base: `refs/heads/${CLAIM}`, tip });
  expect(sizeOf2(box.dev)).toEqual({ n: 2, code: 30, test: 0, docs: 0, total: 30 });
  mergeStyle(box.origin, CLAIM, 'merge');
  gitRun(box.dev, 'fetch', '-q', 'origin');
  const range = sliceRange(box.dev, snapshotOf(box.dev), 'ST-9', 2);
  expect(range).toEqual({ base: defaultRefOf(box.dev), tip });
  expect(range).not.toHaveProperty('warning');
});
