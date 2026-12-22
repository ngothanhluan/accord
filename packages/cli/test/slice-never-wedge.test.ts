// A slice check must never refuse with a remedy that cannot run. When git cannot give a fact (which earlier slices a slice changed the files of, or where the slice in work starts), `accord round` asks for the
// slice-integration lens on the newest round, and the command it prints runs and exits 0 (M14). When the start is unknown the review budget counts the rounds before the newest one, never from round 0 (M16 and
// its neighbours). Real git in temporary sandboxes.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { loadSnapshot, nextRound } from '@accord-dev/accord-core';
import { loadFromFs } from '../src/load/fs.js';
import { withSliceRounds } from '../src/load/slice-rounds.js';
import { cleanup, commitMsg, gitRun, run, writeFiles } from './helpers/repo.js';
import { claimedRepo, codeCommit, REVIEW, reviewText, SLICES } from './helpers/review-budget.js';
import { CLAIM, cleanSlices, deleteBranch, mergeStyle, SLICE_2, twoSlices as stackedSlices } from './helpers/slice-merge.js';

vi.mock('../package.json', async (orig) => {
  const m = await orig<{ default: Record<string, unknown> }>();
  return { default: { ...m.default, version: '0.34.0' } };
});

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length > 0) cleanup(dirs.pop() as string);
  cleanSlices();
});

const YES = 'Safe alone: yes — slice 1 adds the writer and nothing calls it yet';
const RAN = 'Lens: slice-integration ran';
const DEFAULT_REFS = ['refs/remotes/origin/main', 'refs/remotes/origin/master', 'refs/heads/main', 'refs/heads/master'];

/** Slice 1 on the claim branch (it changes `src/a.ts`) with its round 1 recorded and committed, then `slice/T-1/2` cut from its tip, where `src/a.ts` is changed again. With `second` the round of slice 2 is recorded too. */
function twoSlices(second?: string[]): string {
  const repo = claimedRepo('0.34.0', {}, SLICES);
  dirs.push(repo);
  const headOne = codeCommit(repo, 'one');
  writeFileSync(join(repo, REVIEW), reviewText([{ lines: ['No findings', YES], head: headOne }], '', true));
  commitMsg(repo, 'T-1 review of slice 1');
  gitRun(repo, 'switch', '-q', '-c', 'slice/T-1/2');
  writeFiles(repo, { 'src/a.ts': 'export const a = "changed in slice two";\n', 'src/two.ts': 'export const two = 2;\n' });
  const headTwo = commitMsg(repo, 'feat: slice two');
  if (second !== undefined) {
    writeFileSync(join(repo, REVIEW), reviewText([{ lines: ['No findings', YES], head: headOne }, { lines: second, head: headTwo }], '', true));
    commitMsg(repo, 'T-1 review of slice 2');
  }
  return repo;
}

/** The checkout where nothing can say where slice 2 starts: the claim branch slice 2 was cut from is renamed, no pull request line is recorded and there is no default branch, so the touched fact and the rounds fact are both errors. */
const unreadable = (repo: string): string => {
  gitRun(repo, 'branch', '-m', 't/T-1', 'work');
  for (const ref of DEFAULT_REFS) gitRun(repo, 'update-ref', '-d', ref);
  return repo;
};

it('risk:regression M14: an earlier slice git cannot read makes accord round ask for the lens on the newest round, and the printed command runs and lists slice 1 as touched', async () => {
  const repo = unreadable(twoSlices());
  const asked = await run(['round', 'T-1'], repo);
  const text = asked.out + asked.err;
  expect(text).toContain('accord review-package T-1 --lens slice-integration --round 1');
  expect(text).not.toContain('fix that and ask again');

  const pkg = await run(['review-package', 'T-1', '--lens', 'slice-integration', '--round', '1'], repo);
  expect(pkg.code, pkg.out + pkg.err).toBe(0);
  expect(pkg.out).toContain('### Lens slice-integration (built in)');
  expect(pkg.out).toContain('slice 1');
  expect(pkg.out).toContain('every earlier slice counts');
}, 300_000);

it('risk:regression M14 twin: once the round records Lens: slice-integration ran the round is not asked for it again', async () => {
  const repo = unreadable(twoSlices(['No findings', YES, RAN]));
  const asked = await run(['round', 'T-1'], repo);
  expect(asked.out + asked.err).not.toContain('the round records no "Lens: slice-integration ran"');
}, 300_000);

const ST9_REVIEW = 'accord/tickets/ST-9/review.md';
const roundsOf = (heads: string[], last: string[] = []): string => reviewText(heads.map((head, i) => ({ lines: i === heads.length - 1 ? last : [], head })), '', true);
const roundsFact = (dir: string, slice: number) => withSliceRounds(dir, loadSnapshot(loadFromFs(dir)), 'ST-9', slice).sliceRounds?.['ST-9'];

/**
 * Slice 1 of ST-9 on the claim branch, whose plan baseline is no commit (so nothing can say where slice 1 starts), with a review.md of three rounds committed there. `onDefault` rounds are committed to the default
 * branch's copy first (none: the default branch has no review.md).
 */
function unplaced(onDefault: number): string {
  const box = stackedSlices({ start: false });
  dirs.push(box.dev);
  gitRun(box.dev, 'checkout', '-q', 'main');
  if (onDefault > 0) {
    writeFiles(box.dev, { [ST9_REVIEW]: roundsOf(Array(onDefault).fill(box.s1)) });
    commitMsg(box.dev, 'default branch review');
    gitRun(box.dev, 'push', '-q', 'origin', 'main');
  }
  gitRun(box.dev, 'checkout', '-q', CLAIM);
  writeFiles(box.dev, { [ST9_REVIEW]: roundsOf([box.s1, box.s1, box.s1]) });
  commitMsg(box.dev, 'T review of the claim branch');
  return box.dev;
}

it('risk:regression a slice start no source gives counts the rounds of the default branch\'s review.md as earlier, never none (CR-02)', () => {
  expect(roundsFact(unplaced(2), 1)).toEqual({ before: 2 });
});

it('risk:regression a slice start no source gives and no review.md on the default branch takes the newest round as round 1 of the slice, never round 0 (CR-02)', () => {
  expect(roundsFact(unplaced(0), 1)).toEqual({ before: 2 });
});

it('risk:regression M16: slice 1 squash merged with two rounds and its branch deleted does not count against slice 2, whose one round is the only one that counts (IN-05)', () => {
  const box = stackedSlices({ pr: 5 });
  dirs.push(box.dev);
  writeFiles(box.dev, { [ST9_REVIEW]: roundsOf([box.s1, box.s1, box.tip], ['No findings', 'Safe alone: yes — slice 2 adds the escaping and nothing calls it yet']) });
  commitMsg(box.dev, 'T review of slices 1 and 2');
  gitRun(box.dev, 'push', '-q', 'origin', SLICE_2);
  mergeStyle(box.origin, CLAIM, 'squash');
  deleteBranch(box.origin, CLAIM, box.dev);
  gitRun(box.dev, 'fetch', '-q', 'origin');
  expect(roundsFact(box.dev, 2)).toEqual({ before: 2 });
  // the budget of slice 2 starts after those two rounds: the next round is round 4 of the record and its second, of a budget of three after the two before it
  const asked = nextRound({ ...withSliceRounds(box.dev, loadSnapshot(loadFromFs(box.dev)), 'ST-9', 2) }, 'ST-9', 'review');
  expect(asked).toMatchObject({ kind: 'next', round: 4, cap: 5 });
});

const TOUCHED_WARNING = "warning: slice 1's branch and pull request cannot be read; every file this slice changes is counted as touching it";
const START_WARNING = "warning: slice 2's start is not recorded and its previous branch and pull request cannot be read";
const times = (text: string, part: string): number => text.split(part).length - 1;

/** Slice 2 whose slice 1 branch is renamed: no branch and no pull request line, so slice 1 is read as touched by every file slice 2 changes and slice 2's start falls back to the default branch. */
const widened = (): string => {
  const repo = twoSlices(['No findings', YES]);
  gitRun(repo, 'branch', '-m', 't/T-1', 'work');
  return repo;
};

it('risk:regression accord review-package names the slice it could not read once, on stdout, and the exit code stays 0', async () => {
  const r = await run(['review-package', 'T-1'], widened());
  expect(r.code, r.out + r.err).toBe(0);
  expect(times(r.out, TOUCHED_WARNING)).toBe(1);
  expect(times(r.out, START_WARNING)).toBe(1);
}, 300_000);

it('risk:regression accord gate done --slice 2 names the same warnings once each on stderr, and the exit code is the verdict\'s alone', async () => {
  const r = await run(['gate', 'done', 'T-1', '--slice', '2', '--json'], widened());
  expect(r.code, r.err).not.toBe(2);
  expect(JSON.parse(r.out).verdict === 'pass' ? 0 : 1).toBe(r.code);
  expect(times(r.err, TOUCHED_WARNING)).toBe(1);
  expect(times(r.err, START_WARNING)).toBe(1);
}, 300_000);
