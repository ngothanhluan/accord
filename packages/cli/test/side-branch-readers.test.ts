// `accord drop`, the audit and `accord worktree clean` follow the team's `branch:` template for the side branches (a queued draft, a dropped ticket).
// Real git in tmp sandboxes with a bare origin; nothing here reaches the real origin.
import { chmodSync, mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { afterEach, expect, it, vi } from 'vitest';
import { loadSnapshot } from '@accord-dev/accord-core';
import { CONFIG, laneTicket } from '../../../test/helpers/lane.js';
import { spawnLog } from './helpers/git-spawns.js';
import { cleanup, commitMsg, gitRun, makeEmptyRepo, mergeMsg, run, writeFiles } from './helpers/repo.js';
import { copy, has, sha, useSandboxes, withAction } from './helpers/worktree.js';
import type { Clone } from './helpers/worktree.js';
import { heldByDefault } from '../src/commands/worktree.js';
import { loadFromFs, withQueued } from '../src/load/fs.js';

vi.mock('../src/load/proc.js', async (orig) => {
  const real = await orig<typeof import('../src/load/proc.js')>();
  return { ...real, processTable: vi.fn(real.processTable) };
});
vi.mock('../src/commands/fetch-limit.js', async (orig) => {
  const real = await orig<typeof import('../src/commands/fetch-limit.js')>();
  return { ...real, fetchLimitMs: vi.fn(real.fetchLimitMs) };
});

vi.mock('node:child_process', async (orig) => (await import('./helpers/git-spawns.js')).wrapChildProcess(await orig<typeof import('node:child_process')>()));

useSandboxes([{}]);

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length > 0) cleanup(dirs.pop() as string);
  spawnLog.on = false;
  spawnLog.after = undefined;
  spawnLog.fail = undefined;
  spawnLog.calls = [];
});

const TYPED = 'branch: "{type}/{id}-{slug}"\n';
const lines = (s: string): string[] => s.split('\n').filter((l) => l !== '');

/** The default branch of the clone holds `extra` after the shared config, here and on origin. */
function adopt(c: Clone, extra: string): void {
  writeFiles(c.root, { 'accord/config.yml': CONFIG + extra });
  commitMsg(c.root, 'adopt the branch template');
  c.git('push', '-q', 'origin', 'main');
}

/** The snapshot of the clone's main checkout with the drafts the queue holds, read after a fetch. */
function view(c: Clone) {
  c.git('fetch', '-q', 'origin');
  return withQueued(c.root, loadSnapshot(loadFromFs(c.root)));
}

const heads = (c: Clone): string[] => lines(gitRun(c.remote, 'for-each-ref', '--format=%(refname)', 'refs/heads')).filter((r) => r !== 'refs/heads/main');

it('risk:regression accord drop under {type}/{id}-{slug} pushes chore/<id>-drop and the dropper claims nothing', async () => {
  const c = copy();
  adopt(c, TYPED);
  const r = await run(['drop', 'ST-9', '--reason', 'x'], c.root);
  expect(r.code, r.err).toBe(0);
  expect(r.out).toBe('branch: chore/ST-9-drop\nbase: main\ntitle: drop: ST-9\n');
  expect(heads(c)).toEqual(['refs/heads/chore/ST-9-drop']);
  expect(gitRun(c.remote, 'log', '-1', '--format=%s', 'refs/heads/chore/ST-9-drop').trim()).toBe('drop: ST-9');
  expect(r.err).not.toContain('warning:');
  const snap = view(c);
  expect(Object.keys(snap.claims ?? {})).not.toContain('ST-9');
}, 180_000);

it('risk:regression under {type}/{id} the drop keeps drop/<id>; with no branch: or t/{id} the output is byte for byte the old one', async () => {
  const typed = copy();
  adopt(typed, 'branch: "{type}/{id}"\n');
  const first = await run(['drop', 'ST-9', '--reason', 'x'], typed.root);
  expect(first.code, first.err).toBe(0);
  expect(first.out).toBe('branch: drop/ST-9\nbase: main\ntitle: drop: ST-9\n');
  expect(heads(typed)).toEqual(['refs/heads/drop/ST-9']);

  const none = copy();
  const second = await run(['drop', 'ST-9', '--reason', 'x'], none.root);
  expect(second.code, second.err).toBe(0);
  expect(second.out).toBe('branch: drop/ST-9\nbase: main\ntitle: drop: ST-9\n');
  expect(second.err).toBe('');

  const builtIn = copy();
  adopt(builtIn, 'branch: "t/{id}"\n');
  const third = await run(['drop', 'ST-9', '--reason', 'x'], builtIn.root);
  expect(third.code, third.err).toBe(0);
  expect(third.out).toBe('branch: drop/ST-9\nbase: main\ntitle: drop: ST-9\n');
  expect(third.err).toBe('');
}, 240_000);

it('risk:regression with no chore in branch_types the drop keeps drop/<id> and one printable warning line names chore', async () => {
  const c = copy();
  adopt(c, TYPED + 'branch_types: [feat, fix]\n');
  const r = await run(['drop', 'ST-9', '--reason', 'x'], c.root);
  expect(r.code, r.err).toBe(0);
  expect(r.out).toBe('branch: drop/ST-9\nbase: main\ntitle: drop: ST-9\n');
  const warned = lines(r.err).filter((l) => l.startsWith('warning:'));
  expect(warned).toHaveLength(1);
  expect(warned[0]).toContain('chore');
  expect(warned[0]).toMatch(/^[\x20-\x7e]*$/);
}, 180_000);

it('risk:regression when origin already holds the branch the drop would push, the refusal and its delete hint name that branch', async () => {
  const c = copy();
  adopt(c, TYPED);
  // the default branch holds that tip: left behind by a merge, so deleting it loses nothing
  c.git('push', '-q', 'origin', 'main:refs/heads/chore/ST-9-drop');
  const r = await run(['drop', 'ST-9', '--reason', 'x'], c.root);
  expect(r.code).toBe(2);
  expect(r.err).toContain('chore/ST-9-drop already exists on origin - delete it with git push origin --delete chore/ST-9-drop, then run accord drop again - nothing was created');
  expect(r.err).not.toContain('drop/ST-9 ');
}, 180_000);

/** A commit a teammate pushes to `branch` on origin from another clone: the default branch lacks it, and `c` has it only once it fetches that branch. */
function theirDraft(c: Clone, branch: string): void {
  const o = c.otherClone();
  writeFiles(o, { 'theirs.md': 'theirs\n' });
  commitMsg(o, 'their draft');
  gitRun(o, 'push', '-q', 'origin', 'HEAD:refs/heads/' + branch);
}

const DROP_TAKEN = 'chore/ST-9-drop already exists on origin and the default branch does not hold it - merge its pull request, or ask whoever pushed it, then run accord drop again - nothing was created';
const QUEUE_TAKEN =
  "chore/Q-1-fix-login already exists on origin and the default branch does not hold it, so it may be another person's draft - pick another id, or merge that pull request first - nothing was created";
const queueQ1 = (c: Clone) => run(['new', 'ticket', 'Q-1', '--queue', '--lane', 'M', '--title', 'Fix login', '--no-dup-check'], c.root);
const everyRef = (c: Clone): string => gitRun(c.remote, 'for-each-ref') + c.git('for-each-ref', 'refs/heads') + c.git('worktree', 'list', '--porcelain');

for (const fetched of [true, false]) {
  const where = fetched ? 'this clone has' : 'this clone never fetches';
  it(`risk:data-loss a name taken on origin by a commit ${where}, which the default branch lacks, gets no delete command from drop or queue`, async () => {
    const c = copy();
    adopt(c, TYPED);
    if (!fetched) c.git('config', 'remote.origin.fetch', '+refs/heads/main:refs/remotes/origin/main');
    theirDraft(c, 'chore/ST-9-drop');
    theirDraft(c, 'chore/Q-1-fix-login');
    const before = everyRef(c);

    const dropped = await run(['drop', 'ST-9', '--reason', 'x'], c.root);
    expect(dropped.code).toBe(2);
    expect(dropped.err).toContain(DROP_TAKEN);
    expect(dropped.err).not.toContain('--delete');

    const queued = await queueQ1(c);
    expect(queued.code).toBe(2);
    expect(queued.err).toContain(QUEUE_TAKEN);
    expect(queued.err).not.toContain('--delete');
    expect(everyRef(c)).toBe(before);
  }, 180_000);
}

it('risk:regression a name taken on origin by a branch the default branch took by a merge commit keeps the delete command of queue', async () => {
  const c = copy();
  adopt(c, TYPED);
  const o = c.otherClone();
  gitRun(o, 'switch', '-q', '-c', 'theirs');
  writeFiles(o, { 'theirs.md': 'theirs\n' });
  commitMsg(o, 'their draft');
  gitRun(o, 'push', '-q', 'origin', 'theirs:refs/heads/chore/Q-1-fix-login');
  gitRun(o, 'switch', '-q', 'main');
  mergeMsg(o, 'theirs', 'merge their draft');
  gitRun(o, 'push', '-q', 'origin', 'main');
  const r = await queueQ1(c);
  expect(r.code).toBe(2);
  expect(r.err).toContain('chore/Q-1-fix-login already exists on origin - pick another id, or delete it with git push origin --delete chore/Q-1-fix-login, then try again - nothing was created');
}, 180_000);

it('risk:data-loss an answer of ls-remote that names no hash, or another ref, counts as not merged', () => {
  const c = copy();
  const main = sha(c, 'refs/remotes/origin/main');
  const ref = 'refs/remotes/origin/main';
  expect(heldByDefault(c.root, `${main}\trefs/heads/x`, 'x', ref)).toBe(true);
  for (const answer of ['', 'not-a-hash\trefs/heads/x', `HEAD\trefs/heads/x`, `${main.slice(0, 12)}\trefs/heads/x`, `${main}\trefs/heads/refs/heads/x`, `${'0'.repeat(40)}\trefs/heads/x`]) {
    expect(heldByDefault(c.root, answer, 'x', ref), answer).toBe(false);
  }
}, 180_000);

it('risk:regression a failed push names the branch the drop really uses', async () => {
  const c = copy();
  adopt(c, TYPED);
  const hook = `${c.remote}/hooks/pre-receive`;
  writeFileSync(hook, '#!/bin/sh\nexit 1\n');
  chmodSync(hook, 0o755);
  const r = await run(['drop', 'ST-9', '--reason', 'x'], c.root);
  expect(r.code).toBe(2);
  expect(r.err).toMatch(/git push origin [0-9a-f]{40}:refs\/heads\/chore\/ST-9-drop/);
  expect(has(c.remote, 'refs/heads/chore/ST-9-drop')).toBe(false);
}, 180_000);

/** The git verb of one argument list: the first word that is neither a flag nor the value of `-c`. */
function verbOf(argv: string[]): string {
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '-c') i++;
    else if (!argv[i].startsWith('-')) return argv[i];
  }
  return '?';
}

/** A sandbox on main with `count` unmerged local branches chore/Q-<n>-fix-login, each adding one draft Q-<n> in a queue commit 100 days old by q@x.io; the names hold no date. */
function templatedDrafts(count: number): string {
  const repo = makeEmptyRepo();
  dirs.push(repo);
  gitRun(repo, 'symbolic-ref', 'HEAD', 'refs/heads/main');
  gitRun(repo, 'config', 'user.email', 'a@x.io');
  gitRun(repo, 'config', 'user.name', 'a');
  writeFiles(repo, { 'accord/config.yml': CONFIG + TYPED, 'accord/product/conventions.md': '# Conventions\n\n<!-- One rule per line. -->\n' });
  commitMsg(repo, 'add config', new Date(Date.now() - 3 * 24 * 3600 * 1000));
  for (let i = 1; i <= count; i++) {
    gitRun(repo, 'switch', '-q', '-c', `chore/Q-${i}-fix-login`, 'main');
    gitRun(repo, 'config', 'user.email', 'q@x.io');
    writeFiles(repo, { [`accord/tickets/Q-${i}.md`]: laneTicket(`Q-${i}`) });
    commitMsg(repo, `backlog: queue Q-${i}`, new Date(Date.now() - (100 * 24 + 1) * 3600 * 1000));
    gitRun(repo, 'switch', '-q', 'main');
    gitRun(repo, 'config', 'user.email', 'a@x.io');
  }
  return repo;
}

it('risk:resource accord audit reads the age and the creator of template-named drafts from the one for-each-ref, however many there are', async () => {
  const audit = async (count: number): Promise<{ argv: string[][]; gaps: string[] }> => {
    const repo = templatedDrafts(count);
    spawnLog.calls = [];
    spawnLog.on = true;
    let r: { code: number; out: string; err: string };
    try {
      r = await run(['audit'], repo);
    } finally {
      spawnLog.on = false;
    }
    expect(r.code, r.out + r.err).toBe(0);
    return { argv: spawnLog.calls.map((c) => [...c]), gaps: r.out.split('\n').filter((l) => l.startsWith('gap: draft-stale:')) };
  };
  const few = await audit(2);
  const many = await audit(12);
  for (const argv of [...few.argv, ...many.argv]) {
    const named = argv.filter((a) => /^refs\/(heads|remotes\/origin)\/chore\/Q-/.test(a));
    expect(verbOf(argv) === 'log' && named.length > 0, `a log on a template-named ref: ${argv.join(' ')}`).toBe(false);
  }
  const forEachRef = (all: string[][]): number => all.filter((a) => verbOf(a) === 'for-each-ref').length;
  expect(forEachRef(many.argv)).toBe(forEachRef(few.argv));
  expect(few.gaps).toHaveLength(2);
  expect(many.gaps).toHaveLength(12);
  for (const n of [1, 2]) {
    const gap = few.gaps.find((g) => g.startsWith(`gap: draft-stale: Q-${n} `));
    expect(gap, few.gaps.join('\n')).toContain(`Q-${n} created by q@x.io has waited on chore/Q-${n}-fix-login, not merged, for 100 days (stale_draft_days 90)`);
  }
}, 180_000);

/** A clone whose default branch holds the typed template, with draft Q-1 queued and its branch also local. */
async function queuedAndLocal(): Promise<Clone> {
  const c = copy();
  adopt(c, TYPED);
  const r = await run(['new', 'ticket', 'Q-1', '--queue', '--lane', 'M', '--title', 'Fix login', '--no-dup-check'], c.root);
  expect(r.code, r.err).toBe(0);
  c.git('fetch', '-q', 'origin');
  c.git('branch', 'chore/Q-1-fix-login', 'origin/chore/Q-1-fix-login');
  return c;
}

/** The pull requests of `names` merge into origin's main; the branches stay on origin, as a host that keeps merged branches leaves them. */
function mergeOnOrigin(c: Clone, ...names: string[]): void {
  const mate = c.otherClone();
  gitRun(mate, 'fetch', '-q', 'origin');
  for (const n of names) gitRun(mate, 'merge', '-q', '--no-ff', '-m', 'merge ' + n, 'origin/' + n);
  gitRun(mate, 'push', '-q', 'origin', 'main');
}

it('risk:data-loss accord worktree clean deletes a merged template-named draft branch as it deletes backlog/*, and keeps a claim branch of the same shape', async () => {
  const c = await queuedAndLocal();
  c.git('switch', '-q', '-c', 'chore/Q-2-fix-login', 'main');
  commitMsg(c.root, 'claim: Q-2', undefined, true);
  c.git('push', '-q', 'origin', 'chore/Q-2-fix-login');
  c.git('switch', '-q', 'main');
  mergeOnOrigin(c, 'chore/Q-1-fix-login', 'chore/Q-2-fix-login');
  const draft = sha(c, 'refs/heads/chore/Q-1-fix-login');
  const claim = sha(c, 'refs/heads/chore/Q-2-fix-login');

  const r = await run(['worktree', 'clean'], c.root, {});
  expect(r.code, r.err).toBe(0);
  expect(lines(r.out)).toContain(withAction(`deleted chore/Q-1-fix-login: merged into origin/main (was ${draft})`));
  expect(r.out).not.toContain('Q-2');
  expect(has(c.root, 'refs/heads/chore/Q-1-fix-login')).toBe(false);
  expect(sha(c, 'refs/heads/chore/Q-2-fix-login')).toBe(claim);
  expect(has(c.remote, 'refs/heads/chore/Q-1-fix-login')).toBe(true);
}, 240_000);

it('risk:data-loss accord worktree clean keeps an unmerged template-named draft branch and names why, as for backlog/*', async () => {
  const c = await queuedAndLocal();
  const r = await run(['worktree', 'clean'], c.root, {});
  expect(r.code, r.err).toBe(0);
  expect(lines(r.out)).toContain(withAction('kept chore/Q-1-fix-login: it has commits origin/main lacks'));
  expect(has(c.root, 'refs/heads/chore/Q-1-fix-login')).toBe(true);
}, 240_000);

it('risk:regression accord worktree clean keeps a template-named draft that has a commit on top of the queue commit and names why', async () => {
  const c = await queuedAndLocal();
  c.git('switch', '-q', 'chore/Q-1-fix-login');
  writeFiles(c.root, { 'note.txt': 'a change asked for on review\n' });
  commitMsg(c.root, 'answer the review');
  c.git('switch', '-q', 'main');
  const r = await run(['worktree', 'clean'], c.root, {});
  expect(r.code, r.err).toBe(0);
  expect(lines(r.out)).toContain(withAction('kept chore/Q-1-fix-login: it has commits origin/main lacks'));
  expect(has(c.root, 'refs/heads/chore/Q-1-fix-login')).toBe(true);
}, 240_000);

/** A clone whose queued draft Q-1 has merged on origin, with its branch left there and fetched. */
async function mergedDraft(): Promise<Clone> {
  const c = copy();
  adopt(c, TYPED);
  const queued = await run(['new', 'ticket', 'Q-1', '--queue', '--lane', 'M', '--title', 'Fix login', '--no-dup-check'], c.root);
  expect(queued.code, queued.err).toBe(0);
  mergeOnOrigin(c, 'chore/Q-1-fix-login');
  c.git('fetch', '-q', 'origin');
  c.git('merge', '-q', '--ff-only', 'origin/main');
  return c;
}

it('risk:regression a claim of a ticket whose queued draft merged and whose branch stayed on origin takes the same name off the default branch and moves it forward', async () => {
  const c = await mergedDraft();
  const draftTip = sha(c, 'refs/remotes/origin/chore/Q-1-fix-login');
  const r = await run(['worktree', 'open', 'Q-1', '--change', 'chore'], c.root);
  expect(r.code, r.out + r.err).toBe(0);
  expect(has(c.root, 'refs/heads/chore/Q-1-fix-login')).toBe(true);
  expect(sha(c, 'refs/heads/chore/Q-1-fix-login')).not.toBe(draftTip);
  expect(c.git('log', '-1', '--format=%s', 'chore/Q-1-fix-login').trim()).toBe('claim: Q-1');
  // the old draft tip is below the new claim commit, so the push is a fast-forward
  expect(c.git('merge-base', '--is-ancestor', draftTip, 'chore/Q-1-fix-login')).toBeDefined();
  c.git('push', '-q', 'origin', 'chore/Q-1-fix-login');
  expect(gitRun(c.remote, 'log', '-1', '--format=%s', 'refs/heads/chore/Q-1-fix-login').trim()).toBe('claim: Q-1');
  c.git('fetch', '-q', 'origin');
  expect(view(c).claims?.['Q-1']).toBe('fixture@example.invalid');
}, 240_000);

it('risk:data-loss a claim of a ticket whose draft was squash merged is refused, sent to the pull request of that branch, and nothing is created', async () => {
  const c = copy();
  adopt(c, TYPED);
  const queued = await run(['new', 'ticket', 'Q-1', '--queue', '--lane', 'M', '--title', 'Fix login', '--no-dup-check'], c.root);
  expect(queued.code, queued.err).toBe(0);
  // the pull request is squash merged: main holds the ticket by a new commit and the draft's own tip stays behind on origin
  const mate = c.otherClone();
  gitRun(mate, 'fetch', '-q', 'origin');
  gitRun(mate, 'merge', '-q', '--squash', 'origin/chore/Q-1-fix-login');
  commitMsg(mate, 'queue Q-1 (squash)');
  gitRun(mate, 'push', '-q', 'origin', 'main');
  c.git('fetch', '-q', 'origin');
  c.git('merge', '-q', '--ff-only', 'origin/main');
  const before = lines(c.git('worktree', 'list', '--porcelain'));
  const r = await run(['worktree', 'open', 'Q-1', '--change', 'chore'], c.root);
  expect(r.code, r.out + r.err).toBe(2);
  expect(r.err).toContain('chore/Q-1-fix-login already exists on origin and the default branch does not hold its tip - nothing was created; look at its pull request');
  expect(r.err).not.toContain('push origin --delete');
  expect(r.err).not.toContain('branch -dr');
  expect(lines(c.git('worktree', 'list', '--porcelain'))).toEqual(before);
  expect(has(c.root, 'refs/heads/chore/Q-1-fix-login')).toBe(false);
}, 240_000);

const QUEUED_REFUSAL = 'Q-1 is a queued draft on chore/Q-1-fix-login: its pull request must be merged before the ticket is opened - nothing was created\n';

it('risk:regression opening a queued draft whose pull request is not merged names the branch it waits on, with and without --continue', async () => {
  const c = await queuedAndLocal();
  for (const extra of [[], ['--continue']]) {
    const r = await run(['worktree', 'open', 'Q-1', ...extra], c.root);
    expect(r.code, r.out + r.err).toBe(2);
    expect(r.err).toBe(QUEUED_REFUSAL);
    expect(r.out + r.err).not.toContain('no ticket');
    expect(r.out + r.err).not.toContain('not a ticket');
  }
}, 240_000);

it('risk:data-loss a refused open of a queued draft leaves the worktrees, the local branches and the branches of the remote as they were', async () => {
  const c = await queuedAndLocal();
  const state = () => ({
    worktrees: c.git('worktree', 'list', '--porcelain'),
    local: c.git('for-each-ref', '--format=%(refname) %(objectname)', 'refs/heads'),
    remote: gitRun(c.remote, 'for-each-ref', '--format=%(refname) %(objectname)', 'refs/heads'),
  });
  const before = state();
  for (const extra of [[], ['--continue']]) {
    const r = await run(['worktree', 'open', 'Q-1', ...extra], c.root);
    expect(r.code, r.out + r.err).toBe(2);
  }
  expect(state()).toEqual(before);
}, 240_000);

/** A clone whose default branch holds `branch: <template>`, with draft Q-1 queued on the claim's own name and its pull request not merged; `local` also makes a copy of that branch here. */
async function queuedUnder(template: string, local: boolean): Promise<{ c: Clone; branch: string }> {
  const c = copy();
  adopt(c, `branch: "${template}"\n`);
  const r = await run(['new', 'ticket', 'Q-1', '--queue', '--lane', 'M', '--title', 'Fix login', '--no-dup-check'], c.root);
  expect(r.code, r.err).toBe(0);
  c.git('fetch', '-q', 'origin');
  const branch = template.replace('{id}', 'Q-1');
  if (local) c.git('branch', branch, 'origin/' + branch);
  return { c, branch };
}

/** Every worktree and every branch, here and on the remote. */
const refsOf = (c: Clone) => ({
  worktrees: c.git('worktree', 'list', '--porcelain'),
  local: c.git('for-each-ref', '--format=%(refname) %(objectname)', 'refs/heads'),
  remote: gitRun(c.remote, 'for-each-ref', '--format=%(refname) %(objectname)', 'refs/heads'),
});

const WAITS = 'Q-1 is a queued draft on feature/Q-1: its pull request must be merged before the ticket is opened - nothing was created\n';

/** Both forms of the open are refused as a waiting draft, name no command that deletes it, and change no worktree and no branch. */
async function refusedAsWaiting(c: Clone): Promise<void> {
  for (const extra of [[], ['--continue']]) {
    const before = refsOf(c);
    const r = await run(['worktree', 'open', 'Q-1', ...extra], c.root);
    expect(r.code, r.out + r.err).toBe(2);
    expect(r.err, extra.join(' ')).toBe(WAITS);
    expect(r.out + r.err).not.toContain('push origin --delete');
    expect(r.out + r.err).not.toContain('branch -dr');
    expect(refsOf(c)).toEqual(before);
  }
}

/** A teammate adds a commit to the draft's branch on origin. */
function secondCommit(c: Clone, branch: string): void {
  const mate = c.otherClone();
  gitRun(mate, 'fetch', '-q', 'origin');
  gitRun(mate, 'switch', '-q', '--detach', 'origin/' + branch);
  writeFiles(mate, { 'note.txt': 'a change asked for on review\n' });
  commitMsg(mate, 'answer the review');
  gitRun(mate, 'push', '-q', 'origin', 'HEAD:refs/heads/' + branch);
}

/** The pull request of `branch` is squash merged; `then` changes main before the push. */
function squashOnOrigin(c: Clone, branch: string, then?: (mate: string) => void): void {
  const mate = c.otherClone();
  gitRun(mate, 'fetch', '-q', 'origin');
  gitRun(mate, 'merge', '-q', '--squash', 'origin/' + branch);
  then?.(mate);
  commitMsg(mate, 'queue Q-1 (squash)');
  gitRun(mate, 'push', '-q', 'origin', 'main');
  c.git('fetch', '-q', 'origin');
  c.git('merge', '-q', '--ff-only', 'origin/main');
}

for (const local of [false, true]) {
  const where = local ? 'with a local copy of its branch' : 'with its branch on origin alone';
  it(`risk:data-loss under feature/{id} opening a waiting draft ${where} is refused as waiting and names no delete`, async () => {
    const { c } = await queuedUnder('feature/{id}', local);
    await refusedAsWaiting(c);
  }, 240_000);

  it(`risk:data-loss under feature/{id} a waiting draft ${where} that a teammate added a commit to is refused the same way`, async () => {
    const { c, branch } = await queuedUnder('feature/{id}', local);
    secondCommit(c, branch);
    await refusedAsWaiting(c);
  }, 240_000);
}

for (const [name, then] of [
  ['the ticket', undefined],
  ['the archived ticket', (mate: string) => {
    mkdirSync(`${mate}/accord/archive`, { recursive: true });
    renameSync(`${mate}/accord/tickets/Q-1.md`, `${mate}/accord/archive/Q-1.md`);
  }],
] as const) {
  it(`risk:data-loss under feature/{id} a squash-merged draft is sent to its pull request and gets no delete, the default branch holding ${name}`, async () => {
    const { c, branch } = await queuedUnder('feature/{id}', false);
    squashOnOrigin(c, branch, then);
    const before = refsOf(c);
    const r = await run(['worktree', 'open', 'Q-1'], c.root);
    expect(r.code, r.out + r.err).toBe(2);
    expect(r.err).toContain('feature/Q-1 already exists on origin and the default branch does not hold its tip - nothing was created; look at its pull request');
    expect(r.err).not.toContain('push origin --delete');
    expect(r.err).not.toContain('branch -dr');
    expect(refsOf(c)).toEqual(before);
  }, 240_000);
}

it('risk:regression under feature/{id} a draft merged with a merge commit is claimed on the same name as before', async () => {
  const { c, branch } = await queuedUnder('feature/{id}', false);
  mergeOnOrigin(c, branch);
  c.git('fetch', '-q', 'origin');
  c.git('merge', '-q', '--ff-only', 'origin/main');
  const r = await run(['worktree', 'open', 'Q-1'], c.root);
  expect(r.code, r.out + r.err).toBe(0);
  expect(c.git('log', '-1', '--format=%s', branch).trim()).toBe('claim: Q-1');
}, 240_000);

it('risk:regression under feature/{id} a worktree that already stands on the branch of a waiting draft is still entered', async () => {
  const { c, branch } = await queuedUnder('feature/{id}', true);
  c.git('worktree', 'add', '-q', c.sibling('Q-1'), branch);
  const r = await run(['worktree', 'open', 'Q-1', '--continue'], c.root);
  expect(r.code, r.out + r.err).toBe(0);
  expect(r.out).toContain(c.sibling('Q-1'));
}, 240_000);
