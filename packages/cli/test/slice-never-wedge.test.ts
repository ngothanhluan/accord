// A slice check must never refuse with a remedy that cannot run. When git cannot give a fact (which earlier slices a slice changed the files of, or where the slice in work starts), `accord round` asks for the
// slice-integration lens on the newest round, and the command it prints runs and exits 0 (M14). When the start is unknown the review budget counts the rounds before the newest one, never from round 0 (M16 and
// its neighbours). Real git in temporary sandboxes.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, commitMsg, gitRun, run, writeFiles } from './helpers/repo.js';
import { claimedRepo, codeCommit, REVIEW, reviewText, SLICES } from './helpers/review-budget.js';

vi.mock('../package.json', async (orig) => {
  const m = await orig<{ default: Record<string, unknown> }>();
  return { default: { ...m.default, version: '0.34.0' } };
});

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length > 0) cleanup(dirs.pop() as string);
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
