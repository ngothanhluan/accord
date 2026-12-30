// Phase 08.9 D-02 and D-08: the git processes the offline dry clean of `accord audit` starts per surviving branch. Its facts are read once per clean
// (the owner's snapshot-once ruling of 2026-11-24), so twelve branches start as many as two; the per-branch read, run on the same sandboxes, grows.
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { afterAll, afterEach, expect, it, vi } from 'vitest';
import { loadSnapshot } from '@accord-dev/accord-core';
import { worktreeClean } from '../src/commands/worktree.js';
import * as limit from '../src/commands/fetch-limit.js';
import { loadFromFs } from '../src/load/fs.js';
import * as proc from '../src/load/proc.js';
import { readCleanFacts } from '../src/load/clean-facts.js';
import type { CleanFacts } from '../src/load/clean-facts.js';
import type { CommandContext } from '../src/run.js';
import { countedSync, spawnLog } from './helpers/git-spawns.js';
import { commitMsg, writeFiles } from './helpers/repo.js';
import { clones, copy, copyClone, doneOnRemote, dropOnRemote, useSandboxes } from './helpers/worktree.js';
import type { Clone } from './helpers/worktree.js';

vi.mock('../src/load/proc.js', async (orig) => {
  const real = await orig<typeof import('../src/load/proc.js')>();
  return { ...real, processTable: vi.fn(real.processTable) };
});
vi.mock('../src/commands/fetch-limit.js', async (orig) => {
  const real = await orig<typeof import('../src/commands/fetch-limit.js')>();
  return { ...real, fetchLimitMs: vi.fn(real.fetchLimitMs), cleanBudgetMs: vi.fn(real.cleanBudgetMs) };
});
vi.mock('../src/load/clean-facts.js', async (orig) => {
  const real = await orig<typeof import('../src/load/clean-facts.js')>();
  return { ...real, readCleanFacts: vi.fn(real.readCleanFacts) };
});
vi.mock('node:child_process', async (orig) => (await import('./helpers/git-spawns.js')).wrapChildProcess(await orig<typeof import('node:child_process')>()));

afterEach(() => {
  vi.mocked(limit.cleanBudgetMs).mockReset();
  spawnLog.on = false;
  spawnLog.after = undefined;
  spawnLog.fail = undefined;
  spawnLog.calls = [];
});

useSandboxes([{ tickets: ['ST-9'] }, { tickets: Array.from({ length: 24 }, (_, i) => `ST-${101 + i}`) }, { tickets: Array.from({ length: 48 }, (_, i) => `ST-${201 + i}`) }]);

/** The git verb of one argument list: the first word that is neither a flag nor the value of `-c`. */
function verbOf(argv: string[]): string {
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '-c') i++;
    else if (!argv[i].startsWith('-')) return argv[i];
  }
  return '?';
}

const histogram = (all: string[][]): string => {
  const counts = new Map<string, number>();
  for (const argv of all) counts.set(verbOf(argv), (counts.get(verbOf(argv)) ?? 0) + 1);
  return [...counts].sort(([a], [b]) => a.localeCompare(b)).map(([verb, n]) => `${verb}=${n}`).join(' ');
};

const isRefsTable = (a: string[]) => a[0] === 'for-each-ref' && a.some((x) => x.includes('objecttype'));

/** The git argument lists one offline dry clean starts; `perBranch` has the facts lookup answer nothing, so every read is today's per-branch read. */
function spawns(c: Clone, perBranch: boolean): string[][] {
  const ctx = { root: c.root, snapshot: loadSnapshot(loadFromFs(c.root)), stdout: new PassThrough(), stderr: new PassThrough(), env: {} } as CommandContext;
  vi.mocked(readCleanFacts).mockClear();
  if (perBranch) vi.mocked(readCleanFacts).mockReturnValueOnce(undefined as unknown as CleanFacts);
  return countedSync(() => worktreeClean(ctx, { fetched: 'ok', dry: 'offline' })).argv;
}

/**
 * Phase 18 D-04: the builders make as few git processes as the clone allows. Commits are made with `commit-tree` and refs with `update-ref` only, so the clone needs no push and the clean (offline) sees them as they are.
 * Every commit of a builder carries the tree of `origin/main` as the builder found it (`mainOf` reads the sha and the tree in one process, after the builder's last fetch), and `sameTree` proves at the end of the builder that
 * `origin/main` still has that tree, so the one read stands for every read the builders made per commit before. The refs a builder makes are collected and written by one `git update-ref --stdin`.
 */
function commitOn(c: Clone, tree: string, message: string, ...parents: string[]): string {
  return c.git('commit-tree', tree, ...parents.flatMap((p) => ['-p', p]), '-m', message).trim();
}

/** The sha and the tree of `origin/main`, read by one process. */
function mainOf(c: Clone): { main: string; tree: string } {
  const [main, tree] = c.git('rev-parse', 'origin/main', 'origin/main^{tree}').trim().split('\n');
  return { main, tree };
}

/** The refs of a builder, `[ref, sha]` in the order the builder made them, written by one `git update-ref --stdin` (one transaction; a ref is written once). */
type Refs = Array<[string, string]>;
function writeRefs(c: Clone, refs: Refs): void {
  // the same guard `gitRun` has: only a sandbox under the temporary folder is written to
  if (!realpathSync.native(c.root).startsWith(realpathSync.native(tmpdir()))) throw new Error('refusing to write refs outside a temporary sandbox: ' + c.root);
  expect(new Set(refs.map(([ref]) => ref)).size, 'a ref is written once').toBe(refs.length);
  execFileSync('git', ['update-ref', '--stdin'], { cwd: c.root, input: refs.map(([ref, sha]) => `update ${ref} ${sha}\n`).join(''), encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] });
}

/** The tree every commit of the builder used is the tree `origin/main` has after the refs are written. */
function sameTree(c: Clone, tree: string): void {
  expect(c.git('rev-parse', 'origin/main^{tree}').trim(), 'origin/main keeps the tree the builder committed').toBe(tree);
}

/** `count` teammates' live claim branches on origin only, and `count` local backlog branches that one merge commit on origin's main holds. */
function claimAndBacklog(count: number): Clone {
  const c = copy({ tickets: ['ST-9'] });
  vi.mocked(proc.processTable).mockReturnValue([]);
  const { main, tree } = mainOf(c);
  const refs: Refs = [];
  const tips: string[] = [];
  for (let i = 1; i <= count; i++) {
    refs.push([`refs/remotes/origin/t/ZZ-${i}`, commitOn(c, tree, `claim: ZZ-${i}`, main)]);
    const tip = commitOn(c, tree, `backlog ${i}`, main);
    tips.push(tip);
    refs.push([`refs/heads/backlog/p89-${i}`, tip]);
  }
  refs.push(['refs/remotes/origin/main', commitOn(c, tree, 'merge the backlog branches', main, ...tips)]);
  writeRefs(c, refs);
  sameTree(c, tree);
  return c;
}

// Phase 08.9 D-02 and D-08: the facts of the offline dry clean are read once, so no read grows with the branches.
it('risk:resource the offline dry clean starts as many git processes for twelve live claim and merged backlog branches as for two (D-02 D-08)', () => {
  const few = claimAndBacklog(2);
  const many = claimAndBacklog(12);
  const batchedFew = spawns(few, false);
  const batchedMany = spawns(many, false);
  const singleFew = spawns(few, true);
  const singleMany = spawns(many, true);
  const say = `batched ${batchedMany.length} (${histogram(batchedMany)}) with 12, ${batchedFew.length} (${histogram(batchedFew)}) with 2; per-branch ${singleMany.length} (${histogram(singleMany)}) with 12, ${singleFew.length} (${histogram(singleFew)}) with 2`;
  expect(histogram(batchedMany), say).toBe(histogram(batchedFew));
  expect(batchedMany.length, say).toBe(batchedFew.length);
  expect(batchedFew.filter(isRefsTable), say).toHaveLength(1);
  expect(batchedMany.filter(isRefsTable), say).toHaveLength(1);
  expect(singleMany.length - singleFew.length, say).toBeGreaterThan(batchedMany.length - batchedFew.length);
}, 180_000);

const DONE_IDS = Array.from({ length: 24 }, (_, i) => `ST-${101 + i}`);

/** Every ticket done on origin's main by one commit each; `count` of them have a merged branch on origin only, the next `count` a merged local branch. */
function mergedDone(count: number): Clone {
  const c = copy({ tickets: DONE_IDS });
  vi.mocked(proc.processTable).mockReturnValue([]);
  doneOnRemote(c, DONE_IDS.slice(0, 2 * count));
  c.git('fetch', '-q', 'origin');
  const { main, tree } = mainOf(c);
  const refs: Refs = [];
  for (const id of DONE_IDS.slice(0, count)) refs.push([`refs/remotes/origin/t/${id}`, main]);
  for (const id of DONE_IDS.slice(count, 2 * count)) refs.push([`refs/heads/t/${id}`, main]);
  writeRefs(c, refs);
  sameTree(c, tree);
  return c;
}

/**
 * Phase 18 D-04, lever (c): the merged-done clone of a count is built once for the file and the two tests that need it (the merged-done test reads it as built; the detached-worktree test takes a copy of it and adds its worktrees to
 * the copy). It is built outside the afterEach cleanup list and removed in afterAll; each use sets the `processTable` mock it relies on, which afterEach resets. The merged-done test proves what makes sharing safe: the offline
 * dry clean leaves the clone's refs, status and `.git/accord/` as it found them.
 */
const sharedDone = new Map<number, Clone>();
function sharedMergedDone(count: number): Clone {
  vi.mocked(proc.processTable).mockReturnValue([]);
  let c = sharedDone.get(count);
  if (c === undefined) {
    c = mergedDone(count);
    clones.splice(clones.indexOf(c), 1);
    sharedDone.set(count, c);
  }
  return c;
}
afterAll(() => {
  for (const c of sharedDone.values()) c.cleanupAll();
  sharedDone.clear();
});

/** What the offline dry clean must leave alone: every ref with its object, the working tree's status with ignored files, and the entries under `.git/accord/`. */
function stateOf(c: Clone): { refs: string; status: string; accord: string[] } {
  const dir = join(c.root, '.git', 'accord');
  return { refs: c.git('for-each-ref'), status: c.git('status', '--porcelain', '--ignored'), accord: existsSync(dir) ? readdirSync(dir, { recursive: true }).map(String).sort() : [] };
}

// Phase 08.9 D-02 and D-08: a merged done ticket's branch costs no git process of its own, on origin only or local, its verified commit included.
it('risk:resource the offline dry clean starts as many git processes for twelve merged done ticket branches as for two (D-02 D-08)', () => {
  const few = sharedMergedDone(2);
  const many = sharedMergedDone(12);
  const before = [stateOf(few), stateOf(many)];
  const batchedFew = spawns(few, false);
  const batchedMany = spawns(many, false);
  const singleFew = spawns(few, true);
  const singleMany = spawns(many, true);
  expect([stateOf(few), stateOf(many)], 'the offline dry clean leaves a clone as it found it, so the clone can be shared').toEqual(before);
  const say = `batched ${batchedMany.length} (${histogram(batchedMany)}) with 12, ${batchedFew.length} (${histogram(batchedFew)}) with 2; per-branch ${singleMany.length} (${histogram(singleMany)}) with 12, ${singleFew.length} (${histogram(singleFew)}) with 2`;
  expect(histogram(batchedMany), say).toBe(histogram(batchedFew));
  expect(batchedMany.length, say).toBe(batchedFew.length);
  expect(batchedFew.filter(isRefsTable), say).toHaveLength(1);
  expect(batchedMany.filter(isRefsTable), say).toHaveLength(1);
  expect(singleMany.length - singleFew.length, say).toBeGreaterThan(batchedMany.length - batchedFew.length);
}, 180_000);

/** Every ticket dropped on origin's main by one commit; `count` of them have a branch on origin only with work the default branch lacks, the next `count` a local-only branch whose commit origin lacks. */
function droppedBranches(count: number): Clone {
  const c = copy({ tickets: DONE_IDS });
  vi.mocked(proc.processTable).mockReturnValue([]);
  dropOnRemote(c, DONE_IDS.slice(0, 2 * count));
  c.git('fetch', '-q', 'origin');
  const { main, tree } = mainOf(c);
  const refs: Refs = [];
  for (const id of DONE_IDS.slice(0, count)) refs.push([`refs/remotes/origin/t/${id}`, commitOn(c, tree, `work on ${id}`, main)]);
  for (const id of DONE_IDS.slice(count, 2 * count)) refs.push([`refs/heads/t/${id}`, commitOn(c, tree, `work on ${id}`, main)]);
  writeRefs(c, refs);
  sameTree(c, tree);
  return c;
}

// Phase 08.9 D-02 and D-08: a dropped branch's ticket, research blobs and count of commits origin lacks are read once, so no read grows with the dropped branches.
it('risk:resource the offline dry clean starts as many git processes for twelve dropped ticket branches as for two (D-02 D-08)', () => {
  const few = droppedBranches(2);
  const many = droppedBranches(12);
  const batchedFew = spawns(few, false);
  const batchedMany = spawns(many, false);
  const singleFew = spawns(few, true);
  const singleMany = spawns(many, true);
  const say = `batched ${batchedMany.length} (${histogram(batchedMany)}) with 12, ${batchedFew.length} (${histogram(batchedFew)}) with 2; per-branch ${singleMany.length} (${histogram(singleMany)}) with 12, ${singleFew.length} (${histogram(singleFew)}) with 2`;
  expect(histogram(batchedMany), say).toBe(histogram(batchedFew));
  expect(batchedMany.length, say).toBe(batchedFew.length);
  expect(batchedFew.filter(isRefsTable), say).toHaveLength(1);
  expect(batchedMany.filter(isRefsTable), say).toHaveLength(1);
  expect(singleMany.length - singleFew.length, say).toBeGreaterThan(batchedMany.length - batchedFew.length);
}, 180_000);

/** The argument lists without the `merge-tree` steps, the judgement step the real clean shares, and the number of those steps. */
const withoutMergeTree = (all: string[][]) => all.filter((a) => !a.includes('merge-tree'));
const mergeTrees = (all: string[][]) => all.filter((a) => a.includes('merge-tree')).length;

/** `count` merged done ticket branches on origin only and `count` local, and two detached worktrees (added to a copy of the shared merged-done clone). */
function detachedWorktrees(count: number): Clone {
  const c = copyClone(sharedMergedDone(count));
  clones.push(c);
  for (const name of ['det1', 'det2']) c.git('worktree', 'add', '-q', '--detach', c.sibling(name), 'origin/main');
  return c;
}

// Phase 08.9 D-02 and D-08: a detached worktree's stopped-rebase check is read once per clean, not once per judged branch.
it('risk:resource the offline dry clean reads each detached worktree rebase once whatever the number of branches (D-02 D-08)', () => {
  const few = detachedWorktrees(2);
  const many = detachedWorktrees(12);
  const batchedFew = spawns(few, false);
  const batchedMany = spawns(many, false);
  const singleFew = spawns(few, true);
  const singleMany = spawns(many, true);
  const say = `batched ${batchedMany.length} (${histogram(batchedMany)}) with 12, ${batchedFew.length} (${histogram(batchedFew)}) with 2; per-branch ${singleMany.length} (${histogram(singleMany)}) with 12, ${singleFew.length} (${histogram(singleFew)}) with 2`;
  expect(histogram(batchedMany), say).toBe(histogram(batchedFew));
  expect(batchedMany.length, say).toBe(batchedFew.length);
  expect(batchedFew.filter(isRefsTable), say).toHaveLength(1);
  expect(batchedMany.filter(isRefsTable), say).toHaveLength(1);
  expect(singleMany.length - singleFew.length, say).toBeGreaterThan(batchedMany.length - batchedFew.length);
}, 180_000);

/** `count` local backlog branches at a commit origin's main lacks and whose merge changes nothing, so the clean judges each safe. */
function unmergedBacklog(count: number): Clone {
  const c = copy({ tickets: ['ST-9'] });
  vi.mocked(proc.processTable).mockReturnValue([]);
  const { main, tree } = mainOf(c);
  const refs: Refs = [];
  for (let i = 1; i <= count; i++) refs.push([`refs/heads/backlog/p89-u${i}`, commitOn(c, tree, `unmerged backlog ${i}`, main)]);
  writeRefs(c, refs);
  sameTree(c, tree);
  return c;
}

// Phase 08.9 D-02 and D-08: an unmerged local backlog branch costs its merge-tree judgement and no other git process; the default ref's tree is read once.
it('risk:resource the only git process the offline dry clean adds per unmerged local backlog branch of one commit is its merge-tree (D-02 D-08)', () => {
  const few = unmergedBacklog(2);
  const many = unmergedBacklog(12);
  const batchedFew = spawns(few, false);
  const batchedMany = spawns(many, false);
  const singleFew = spawns(few, true);
  const singleMany = spawns(many, true);
  const say = `batched ${batchedMany.length} (${histogram(batchedMany)}) with 12, ${batchedFew.length} (${histogram(batchedFew)}) with 2; per-branch ${singleMany.length} (${histogram(singleMany)}) with 12, ${singleFew.length} (${histogram(singleFew)}) with 2`;
  expect(mergeTrees(batchedFew), say).toBe(2);
  expect(mergeTrees(batchedMany), say).toBe(12);
  expect(histogram(withoutMergeTree(batchedMany)), say).toBe(histogram(withoutMergeTree(batchedFew)));
  expect(withoutMergeTree(batchedMany).length, say).toBe(withoutMergeTree(batchedFew).length);
  expect(batchedFew.filter(isRefsTable), say).toHaveLength(1);
  expect(batchedMany.filter(isRefsTable), say).toHaveLength(1);
  expect(singleMany.length - singleFew.length, say).toBeGreaterThan(batchedMany.length - batchedFew.length);
}, 180_000);

/** One local backlog branch of `commits` commits that origin's main took by a squash, editing another part of its file after. */
function squashedBacklog(commits: number): Clone {
  const c = copy({ tickets: ['ST-9'] });
  vi.mocked(proc.processTable).mockReturnValue([]);
  const page = (two: string, fifteen = '15') => Array.from({ length: 20 }, (_, i) => (i === 1 ? two : i === 14 ? fifteen : String(i + 1)) + '\n').join('');
  writeFiles(c.root, { 'page.txt': page('2') });
  const base = commitMsg(c.root, 'page');
  c.git('switch', '-q', '-c', 'backlog/p89-long');
  for (let i = 1; i <= commits; i++) {
    writeFiles(c.root, { 'page.txt': page(`two ${i}`) });
    commitMsg(c.root, `long ${i}`);
  }
  c.git('switch', '-q', '-c', 'taken', base);
  writeFiles(c.root, { 'page.txt': page(`two ${commits}`) });
  commitMsg(c.root, 'squash');
  writeFiles(c.root, { 'page.txt': page(`two ${commits}`, 'fifteen') });
  const main = commitMsg(c.root, 'main edits');
  c.git('update-ref', 'refs/remotes/origin/main', main);
  c.git('switch', '-q', 'main');
  c.git('branch', '-q', '-D', 'taken');
  return c;
}

// A branch with commits before its tip is asked whether it took any of them back, by reads that each cover every commit at once.
it('risk:resource an unmerged local backlog branch with commits before its tip costs the offline dry clean the same reads whatever their number', () => {
  const few = squashedBacklog(3);
  const many = squashedBacklog(12);
  const batchedFew = spawns(few, false);
  const batchedMany = spawns(many, false);
  const say = `batched ${batchedMany.length} (${histogram(batchedMany)}) with 12 commits, ${batchedFew.length} (${histogram(batchedFew)}) with 3`;
  expect(mergeTrees(batchedFew), say).toBe(2);
  expect(histogram(batchedMany), say).toBe(histogram(batchedFew));
}, 180_000);

const KIND_IDS = Array.from({ length: 48 }, (_, i) => `ST-${201 + i}`);

/** Every kind of surviving branch, `count` of each, and one detached worktree: merged done on origin only and local, dropped on origin with work and local-only, live claims, merged and unmerged local backlog. */
function everyKind(count: number): Clone {
  const c = copy({ tickets: KIND_IDS });
  vi.mocked(proc.processTable).mockReturnValue([]);
  const done = KIND_IDS.slice(0, 24);
  const dropped = KIND_IDS.slice(24);
  doneOnRemote(c, done.slice(0, 2 * count));
  dropOnRemote(c, dropped.slice(0, 2 * count));
  c.git('fetch', '-q', 'origin');
  const { main, tree } = mainOf(c);
  const refs: Refs = [];
  for (const id of done.slice(0, count)) refs.push([`refs/remotes/origin/t/${id}`, main]);
  for (const id of done.slice(count, 2 * count)) refs.push([`refs/heads/t/${id}`, main]);
  for (const id of dropped.slice(0, count)) refs.push([`refs/remotes/origin/t/${id}`, commitOn(c, tree, `work on ${id}`, main)]);
  for (const id of dropped.slice(count, 2 * count)) refs.push([`refs/heads/t/${id}`, commitOn(c, tree, `work on ${id}`, main)]);
  const merged: string[] = [];
  for (let i = 1; i <= count; i++) {
    refs.push([`refs/remotes/origin/t/ZZ-${i}`, commitOn(c, tree, `claim: ZZ-${i}`, main)]);
    const tip = commitOn(c, tree, `merged backlog ${i}`, main);
    merged.push(tip);
    refs.push([`refs/heads/backlog/p89-m${i}`, tip]);
    refs.push([`refs/heads/backlog/p89-u${i}`, commitOn(c, tree, `unmerged backlog ${i}`, main)]);
  }
  refs.push(['refs/remotes/origin/main', commitOn(c, tree, 'merge the backlog branches', main, ...merged)]);
  writeRefs(c, refs);
  sameTree(c, tree);
  c.git('worktree', 'add', '-q', '--detach', c.sibling('det'), 'origin/main');
  return c;
}

// Phase 08.9 D-02 and D-08, the summary proof of plan 08.9-10: with every kind of surviving branch together the offline dry clean starts the same git processes at twelve as at two,
// apart from one merge-tree per unmerged local backlog branch (a judgement step the real clean shares), and the per-branch path grows by more.
it('risk:resource the offline dry clean starts the same git processes for twelve surviving branches of every kind as for two apart from merge-tree (D-02 D-08)', () => {
  const few = everyKind(2);
  const many = everyKind(12);
  const batchedFew = spawns(few, false);
  const batchedMany = spawns(many, false);
  const singleFew = spawns(few, true);
  const singleMany = spawns(many, true);
  const say = `batched ${batchedMany.length} (${histogram(batchedMany)}) with 12, ${batchedFew.length} (${histogram(batchedFew)}) with 2; per-branch ${singleMany.length} (${histogram(singleMany)}) with 12, ${singleFew.length} (${histogram(singleFew)}) with 2`;
  expect(mergeTrees(batchedFew), say).toBe(2);
  expect(mergeTrees(batchedMany), say).toBe(12);
  expect(histogram(withoutMergeTree(batchedMany)), say).toBe(histogram(withoutMergeTree(batchedFew)));
  expect(withoutMergeTree(batchedMany).length, say).toBe(withoutMergeTree(batchedFew).length);
  expect(batchedFew.filter(isRefsTable), say).toHaveLength(1);
  expect(batchedMany.filter(isRefsTable), say).toHaveLength(1);
  expect(singleMany.length - singleFew.length, say).toBeGreaterThan(batchedMany.length - batchedFew.length);
}, 420_000);
