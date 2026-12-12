// accord archive: finished tickets and their folders move into accord/archive/ on a pushed branch of their own, as pure renames, with no checkout touched.
import { readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { afterEach, expect, it } from 'vitest';
import { doneTicket, makeClone } from './helpers/worktree.js';
import type { Clone } from './helpers/worktree.js';
import { archiveFixture, commitAll, gitRun, run, writeDoneFolder } from './helpers/repo.js';

const clones: Clone[] = [];
afterEach(() => {
  for (const c of clones.splice(0)) c.cleanupAll();
});

const today = new Date().toISOString().slice(0, 10).replaceAll('-', '');
const doneText = (id: string): string => doneTicket(id, 'abc1234');

/** A clone whose origin/main holds the tickets `fill` writes, committed and pushed. */
function cloneWith(fill: (root: string) => void): Clone {
  const c = makeClone({ tickets: [] });
  clones.push(c);
  fill(c.root);
  commitAll(c.root, 'tickets');
  c.git('push', '-q', 'origin', 'main');
  return c;
}

const remoteBranches = (c: Clone): string[] =>
  gitRun(c.remote, 'for-each-ref', '--format=%(refname:short)', 'refs/heads/')
    .split('\n')
    .filter((l) => l !== '')
    .sort();
const leftovers = (): string[] => readdirSync(tmpdir()).filter((n) => n.startsWith('accord-archive-'));

it('risk:regression a done ticket and its folder move on a pushed branch as renames only, and the checkout is untouched', async () => {
  const c = cloneWith((root) => writeDoneFolder(root, 'A-1', doneText));
  const head = c.git('rev-parse', 'HEAD');
  const before = leftovers();
  const r = await run(['archive'], c.root);
  expect(r.code, r.out + r.err).toBe(0);
  expect(r.out).toContain('moved: A-1 (done)');
  expect(r.out).toContain(`branch: archive/${today}`);
  expect(r.out).toContain('base: main');
  expect(r.out).toContain(`title: archive: archive/${today}`);
  expect(remoteBranches(c)).toContain(`archive/${today}`);

  const diff = gitRun(c.remote, 'diff', '-M', '--name-status', 'main', `archive/${today}`)
    .split('\n')
    .filter((l) => l !== '')
    .sort();
  expect(diff).toEqual(
    [
      'accord/tickets/A-1.md\taccord/archive/A-1.md',
      'accord/tickets/A-1/evidence/shot.png\taccord/archive/A-1/evidence/shot.png',
      'accord/tickets/A-1/ledger.md\taccord/archive/A-1/ledger.md',
      'accord/tickets/A-1/plan.md\taccord/archive/A-1/plan.md',
      'accord/tickets/A-1/review.md\taccord/archive/A-1/review.md',
      'accord/tickets/A-1/verification.md\taccord/archive/A-1/verification.md',
    ]
      .map((paths) => 'R100\t' + paths)
      .sort(),
  );
  // the same blobs and modes, the binary one included
  const listing = (ref: string, dir: string): string =>
    gitRun(c.remote, 'ls-tree', '-r', ref, '--', dir)
      .split('\n')
      .map((l) => l.replace(/\t.*\//, '\t'))
      .sort()
      .join('\n');
  expect(listing(`archive/${today}`, 'accord/archive/A-1/')).toBe(listing('main', 'accord/tickets/A-1/'));

  // this checkout is what it was: HEAD, index and working tree, and no temporary folder
  expect(c.git('rev-parse', 'HEAD')).toBe(head);
  expect(c.git('status', '--porcelain')).toBe('');
  expect(c.git('ls-files', 'accord/tickets/A-1.md').trim()).toBe('accord/tickets/A-1.md');
  expect(leftovers()).toEqual(before);
}, 120_000);

it('risk:regression a second run while the branch is on origin exits 2 naming the delete command and pushes nothing', async () => {
  const c = cloneWith((root) => writeDoneFolder(root, 'A-1', doneText));
  const first = await run(['archive'], c.root);
  expect(first.code, first.out + first.err).toBe(0);
  const branches = remoteBranches(c);
  const tip = gitRun(c.remote, 'rev-parse', `archive/${today}`);
  const r = await run(['archive'], c.root);
  expect(r.code).toBe(2);
  expect(r.err).toContain(`git push origin --delete archive/${today}`);
  expect(r.err).toContain('nothing was written or pushed');
  expect(remoteBranches(c)).toEqual(branches);
  expect(gitRun(c.remote, 'rev-parse', `archive/${today}`)).toBe(tip);
}, 120_000);

it('risk:regression a repository with epics, children and a legacy archived ticket moves each as the candidate rule says', async () => {
  const c = cloneWith((root) => archiveFixture(root, doneText));
  const r = await run(['archive'], c.root);
  expect(r.code, r.out + r.err).toBe(0);
  expect(r.out.split('\n').filter((l) => l.startsWith('moved: '))).toEqual(['moved: A-1 (done)', 'moved: E-1 (closed)', 'moved: E-2 (done)', 'moved: E-3 (done)', 'moved: L-1 (archived)']);
  const diff = gitRun(c.remote, 'diff', '-M', '--name-status', 'main', `archive/${today}`)
    .split('\n')
    .filter((l) => l !== '');
  expect(diff.length).toBeGreaterThan(5);
  expect(diff.every((l) => l.startsWith('R100\t')), diff.join('\n')).toBe(true);
  // the open child of the moved epic stays where it was
  expect(gitRun(c.remote, 'ls-tree', '--name-only', `archive/${today}`, 'accord/tickets/E-4.md').trim()).toBe('accord/tickets/E-4.md');
}, 120_000);
