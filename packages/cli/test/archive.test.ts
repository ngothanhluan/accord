// accord archive: finished tickets and their folders move into accord/archive/ on a pushed branch of their own, as pure renames, with no checkout touched.
import { execFileSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { afterEach, expect, it } from 'vitest';
import { doneTicket, makeClone } from './helpers/worktree.js';
import type { Clone } from './helpers/worktree.js';
import { archiveFixture, commitAll, gitRun, run, writeDoneFolder, writeFiles } from './helpers/repo.js';
import { laneTicket } from '../../../test/helpers/lane.js';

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

/** A file named `name` under accord/tickets/ on the default branch, put there with git's plumbing, since a checkout could not hold some of these names. */
function addTicketNamed(c: Clone, name: string): void {
  const blob = execFileSync('git', ['hash-object', '-w', '--stdin'], { cwd: c.root, input: laneTicket('X-1'), encoding: 'utf8' }).trim();
  execFileSync('git', ['update-index', '--add', '-z', '--index-info'], { cwd: c.root, input: `100644 ${blob}\taccord/tickets/${name}.md\0` });
  c.git('commit', '-q', '-m', 'a ticket file with an unsafe name');
  c.git('push', '-q', 'origin', 'main');
}
const refs = (dir: string): string => gitRun(dir, 'for-each-ref', '--format=%(refname) %(objectname)');
const objects = (dir: string): string => gitRun(dir, 'count-objects', '-v');

it('risk:regression --dry-run prints the moved lines and creates no branch, locally or on origin, and no object', async () => {
  const c = cloneWith((root) => writeDoneFolder(root, 'A-1', doneText));
  const here = [refs(c.root), objects(c.root), refs(c.remote), objects(c.remote)];
  const r = await run(['archive', '--dry-run'], c.root);
  expect(r.code, r.out + r.err).toBe(0);
  expect(r.out).toContain('moved: A-1 (done)');
  expect(r.out).not.toContain('branch:');
  expect([refs(c.root), objects(c.root), refs(c.remote), objects(c.remote)]).toEqual(here);
}, 120_000);

it('risk:regression a would-be default branch that fails lint exits 2 naming the finding, and creates and pushes nothing', async () => {
  const c = cloneWith((root) => {
    writeDoneFolder(root, 'A-1', doneText);
    writeFiles(root, { 'accord/tickets/B-1.md': laneTicket('B-1', { frontmatter: ['bogus: yes'] }) });
  });
  const here = [refs(c.remote), leftovers()];
  const r = await run(['archive'], c.root);
  expect(r.code).toBe(2);
  expect(r.err).toContain('accord/tickets/B-1.md');
  expect(r.err).toContain('nothing was written or pushed');
  expect([refs(c.remote), leftovers()]).toEqual(here);
  expect((await run(['archive', '--dry-run'], c.root)).code).toBe(2);
}, 120_000);

it('risk:regression a live ticket whose depends_on names a moved ticket is not an error: the archived dependency is known', async () => {
  const c = cloneWith((root) => {
    writeDoneFolder(root, 'A-1', doneText);
    writeFiles(root, { 'accord/tickets/B-2.md': laneTicket('B-2', { frontmatter: ['depends_on: [A-1]'] }) });
  });
  const r = await run(['archive'], c.root);
  expect(r.code, r.out + r.err).toBe(0);
  expect(r.out).toContain('moved: A-1 (done)');
  expect(remoteBranches(c)).toContain(`archive/${today}`);
}, 120_000);

it('risk:regression with nothing finished the command prints nothing to archive, exits 0 and pushes nothing', async () => {
  const c = cloneWith((root) => writeFiles(root, { 'accord/tickets/B-1.md': laneTicket('B-1') }));
  const here = refs(c.remote);
  const r = await run(['archive'], c.root);
  expect(r.code, r.out + r.err).toBe(0);
  expect(r.out).toBe('nothing to archive\n');
  expect(refs(c.remote)).toBe(here);
}, 120_000);

it('risk:security an id that fails SAFE_ID is held with its characters escaped, reaches no path or index line, and with nothing else the run ends with nothing to archive', async () => {
  const c = cloneWith((root) => writeFiles(root, { 'accord/tickets/B-1.md': laneTicket('B-1') }));
  addTicketNamed(c, 'x\u202Ey z'); // a bidi override and a space: a name every platform's git accepts, which a terminal must not render as written
  const here = refs(c.remote);
  const r = await run(['archive'], c.root);
  expect(r.code, r.out + r.err).toBe(0);
  expect(r.out).toBe('held: x<U+202E>y z - not a safe ticket id; rename the file to a ticket id\nnothing to archive\n');
  expect(r.out + r.err).not.toContain('\\');
  expect(refs(c.remote)).toBe(here);
}, 120_000);

it('risk:security an unsafe name beside a done ticket stays where it was while the done ticket moves', async () => {
  const c = cloneWith((root) => writeDoneFolder(root, 'A-1', doneText));
  addTicketNamed(c, '-x');
  const r = await run(['archive'], c.root);
  expect(r.code, r.out + r.err).toBe(0);
  expect(r.out.split('\n').slice(0, 2)).toEqual(['moved: A-1 (done)', 'held: -x - not a safe ticket id; rename the file to a ticket id']);
  const diff = gitRun(c.remote, 'diff', '-M', '--name-status', 'main', `archive/${today}`)
    .split('\n')
    .filter((l) => l !== '');
  expect(diff.every((l) => l.startsWith('R100\taccord/tickets/A-1')), diff.join('\n')).toBe(true);
  expect(gitRun(c.remote, 'ls-tree', '--name-only', `archive/${today}`, 'accord/tickets/-x.md').trim()).toBe('accord/tickets/-x.md');
}, 120_000);

const PROPOSED = 'Proposed: rules add: money: a refund keeps the rounding of the sale';
const verificationWith = (id: string, ...lines: string[]): string => ['---', `ticket: ${id}`, 'commit: abc1234', 'reviewed_on: 2026-12-08', '---', '', '## Proposed', '', ...lines, ''].join('\n');

it('risk:regression a done ticket whose verification.md holds an unanswered proposal is held and named, and the one with none moves', async () => {
  const c = cloneWith((root) => {
    writeDoneFolder(root, 'A-1', doneText);
    writeDoneFolder(root, 'A-2', doneText);
    writeFiles(root, { 'accord/tickets/A-1/verification.md': verificationWith('A-1', PROPOSED) });
  });
  const r = await run(['archive'], c.root);
  expect(r.code, r.out + r.err).toBe(0);
  expect(r.out.split('\n').filter((l) => l.startsWith('moved: ') || l.startsWith('held: '))).toEqual([
    'moved: A-2 (done)',
    `held: A-1 - accord/tickets/A-1/verification.md: unanswered "${PROPOSED}"`,
  ]);
  const diff = gitRun(c.remote, 'diff', '-M', '--name-status', 'main', `archive/${today}`)
    .split('\n')
    .filter((l) => l !== '');
  expect(diff.length).toBeGreaterThan(0);
  expect(diff.every((l) => l.startsWith('R100\taccord/tickets/A-2')), diff.join('\n')).toBe(true);
  expect(gitRun(c.remote, 'ls-tree', '--name-only', `archive/${today}`, 'accord/tickets/A-1.md').trim()).toBe('accord/tickets/A-1.md');
}, 120_000);
