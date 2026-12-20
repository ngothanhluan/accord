// Issue #454: on a sliced lane M ticket, slice 1 is built, reviewed and verified on the claim branch before the later slices are built. `accord worktree sync <id>` judges slice 1 by its own
// tasks and review there (not the whole ticket's stage, which stays build while a later slice's task is open), and `accord anchor` names the stage file of the slice in work. Real git in temporary sandboxes.
import { existsSync, mkdtempSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { approvedHash, loadSnapshot, setFrontmatterKey } from '@accord-dev/accord-core';
import { CONFIG, laneTicket } from '../../../test/helpers/lane.js';
import { cleanup, commitMsg, gitRun, mergeMsg, run, writeFiles } from './helpers/repo.js';

const IDENTITY = [
  ['user.email', 'fixture@example.invalid'],
  ['user.name', 'fixture'],
  ['commit.gpgsign', 'false'],
];

const task = (n: number, file: string, ac: number): string =>
  [`## Task ${n}: Step ${n}`, `covers: @ac-${ac}`, `files: ${file}`, `verify: ${ac === 1 ? 'export#writes-csv' : 'export#escapes-commas'} (@ac-${ac})`, 'after: none', `Change ${file}.`, ''].join('\n');
const TASKS = [task(1, 'src/a.ts', 1), task(2, 'src/b.ts', 1), task(3, 'src/c.ts', 2), task(4, 'src/d.ts', 2)];
const SLICES = ['## Slice 1: Export', 'tasks: 1, 2', 'covers: @ac-1', '', '## Slice 2: Escape', 'tasks: 3', 'covers: @ac-2', '', '## Slice 3: Docs', 'tasks: 4', 'covers: @ac-2', ''].join('\n');
const PLAN = ['---', 'baseline: abc1234', '---', '', '# Plan', '', ...TASKS, SLICES].join('\n');
const UNSLICED = ['---', 'baseline: abc1234', '---', '', '# Plan', '', ...TASKS].join('\n');

const ledger = (...done: number[]): string => '## Tasks\n' + done.map((n) => `- task ${n} done abc1234\n`).join('');
const REFUSAL = (who: string, stage: string): string => `${who} is at stage ${stage}, and accord worktree sync runs only at verify, after review - nothing was merged\n`;

interface Box {
  /** The main checkout, on main, whose pushes move origin's main. */
  main: string;
  /** The ticket's worktree `<main>-st-9`, on t/ST-9: claim, plan-ready commit, slice 1's work. */
  wt: string;
}
const boxes: string[] = [];
afterEach(() => {
  for (const main of boxes.splice(0)) {
    const parent = dirname(main);
    for (const name of readdirSync(parent)) if (name.startsWith(basename(main) + '-')) cleanup(join(parent, name));
    cleanup(main);
  }
});

/** An approved ticket ST-9 whose plan (`plan`) is committed ready on t/ST-9, with the ledger lines of `done` and, when `review` is given, that review.md, all committed; `git` adds a git: block to the config. */
function sandbox(o: { plan?: string; done?: number[]; review?: string; git?: string } = {}): Box {
  const remote = realpathSync.native(mkdtempSync(join(tmpdir(), 'accord-ss-remote-')));
  gitRun(remote, 'init', '--bare', '-q', '-b', 'main');
  boxes.push(remote);
  const made = realpathSync.native(mkdtempSync(join(tmpdir(), 'accord-ss-')));
  gitRun(made, 'init', '-q', '-b', 'main');
  for (const [k, v] of IDENTITY) gitRun(made, 'config', k, v);
  const main = gitRun(made, 'rev-parse', '--show-toplevel').trim();
  boxes.push(main);
  let ticket = laneTicket('ST-9');
  ticket = setFrontmatterKey(ticket, 'approved_hash', approvedHash(loadSnapshot({ files: { 'accord/config.yml': CONFIG, 'accord/tickets/ST-9.md': ticket }, tree: [] }).tickets['ST-9']));
  writeFiles(main, {
    'accord/config.yml': CONFIG + (o.git === undefined ? '' : 'git:\n' + o.git + '\n'),
    '.gitignore': 'reports/\n',
    'accord/tickets/ST-9.md': ticket,
    'src/a.ts': 'a\n',
  });
  commitMsg(main, 'base');
  gitRun(main, 'remote', 'add', 'origin', remote);
  gitRun(main, 'push', '-q', '-u', 'origin', 'main');
  gitRun(main, 'remote', 'set-head', 'origin', 'main');
  const wt = `${main}-st-9`;
  gitRun(main, 'worktree', 'add', '-q', '-b', 't/ST-9', wt, 'main');
  commitMsg(wt, 'claim: ST-9', undefined, true);
  writeFiles(wt, { 'accord/tickets/ST-9/plan.md': o.plan ?? PLAN });
  commitMsg(wt, 'plan: ST-9 ready');
  writeFiles(wt, { 'src/a.ts': 'a1\n', 'accord/tickets/ST-9/ledger.md': ledger(...(o.done ?? [1, 2])) });
  commitMsg(wt, 'slice 1 work');
  if (o.review !== undefined) {
    writeFiles(wt, { 'accord/tickets/ST-9/review.md': o.review });
    commitMsg(wt, 'review: ST-9');
  }
  return { main, wt };
}

/** A commit on origin's main the ticket branch does not hold. */
function pushMain(box: Box, file: string): void {
  writeFiles(box.main, { [file]: file + '\n' });
  commitMsg(box.main, file);
  gitRun(box.main, 'push', '-q', 'origin', 'main');
}

const head = (dir: string): string => gitRun(dir, 'rev-parse', 'HEAD').trim();
const stageFile = (out: string): string | undefined => /^Stage file: (.+)$/m.exec(out)?.[1];

it('risk:regression worktree sync on slice 1 merges main once its tasks are done and its review converged, and the anchor names verify.md (#454)', async () => {
  const box = sandbox({ review: 'verdict: converged\n' });
  const anchor = await run(['anchor', 'ST-9'], box.wt);
  expect(anchor.code, anchor.err).toBe(0);
  expect(anchor.out).toContain('Stage: build 2/4, slice 1 of 3: its tasks are done\n');
  expect(stageFile(anchor.out)).toBe('verify.md');
  pushMain(box, 'next.txt');
  const r = await run(['worktree', 'sync', 'ST-9'], box.wt);
  expect(r.err).toBe('');
  expect(r.code).toBe(0);
  expect(existsSync(join(box.wt, 'next.txt'))).toBe(true);
  // the default merge strategy: one merge commit, the slice's own history kept
  expect(gitRun(box.wt, 'rev-list', '--parents', '-n', '1', 'HEAD').trim().split(' ')).toHaveLength(3);
  expect(gitRun(box.wt, 'status', '--porcelain')).toBe('');
  // the merge sync made is no hand-made change: the slice stays at verify
  expect(stageFile((await run(['anchor', 'ST-9'], box.wt)).out)).toBe('verify.md');
}, 120_000);

it('risk:regression a hand-made commit after slice 1\'s last review round sends it back to review, as for an unsliced ticket: sync refused, anchor names review.md (#454 review)', async () => {
  const box = sandbox({ review: 'verdict: converged\n' });
  writeFiles(box.wt, { 'src/a.ts': 'a2\n' });
  commitMsg(box.wt, 'unreviewed change');
  expect(stageFile((await run(['anchor', 'ST-9'], box.wt)).out)).toBe('review.md');
  pushMain(box, 'next.txt');
  const before = head(box.wt);
  const r = await run(['worktree', 'sync', 'ST-9'], box.wt);
  expect([r.code, r.out, r.err]).toEqual([2, '', REFUSAL('slice 1 of ST-9', 'review')]);
  expect(head(box.wt)).toBe(before);
}, 120_000);

it("risk:regression a teammate's hand-made commit that arrives as a merge's second parent sends slice 1 back to review, as for the whole ticket (#454 re-check)", async () => {
  const box = sandbox({ review: 'verdict: converged\n' });
  gitRun(box.wt, 'push', '-q', 'origin', 't/ST-9');
  const remote = gitRun(box.main, 'remote', 'get-url', 'origin').trim();
  const mate = realpathSync.native(mkdtempSync(join(tmpdir(), 'accord-ss-mate-')));
  boxes.push(mate);
  gitRun(mate, 'clone', '-q', '-b', 't/ST-9', remote, '.');
  for (const [k, v] of IDENTITY) gitRun(mate, 'config', k, v);
  writeFiles(mate, { 'src/b.ts': 'teammate\n' });
  commitMsg(mate, 'teammate change');
  gitRun(mate, 'push', '-q', 'origin', 't/ST-9');
  // a records-only commit here, then the pull: M(V, Y) with Y on the second parent
  writeFiles(box.wt, { 'accord/tickets/ST-9/notes.md': 'note\n' });
  commitMsg(box.wt, 'notes: ST-9');
  gitRun(box.wt, 'fetch', '-q', 'origin');
  mergeMsg(box.wt, 'origin/t/ST-9', 'merge teammate');
  expect(stageFile((await run(['anchor', 'ST-9'], box.wt)).out)).toBe('review.md');
  pushMain(box, 'next.txt');
  const r = await run(['worktree', 'sync', 'ST-9'], box.wt);
  expect([r.code, r.err]).toEqual([2, REFUSAL('slice 1 of ST-9', 'review')]);
}, 180_000);

it('risk:regression a conflict of a merge of the default branch resolved by hand sends slice 1 back to review (#454 re-check)', async () => {
  const box = sandbox({ review: 'verdict: converged\n' });
  writeFiles(box.main, { 'src/a.ts': 'main\n' });
  commitMsg(box.main, 'main edits a');
  gitRun(box.main, 'push', '-q', 'origin', 'main');
  gitRun(box.wt, 'fetch', '-q', 'origin');
  expect(() => gitRun(box.wt, 'merge', '-q', 'origin/main')).toThrow();
  writeFiles(box.wt, { 'src/a.ts': 'resolved by hand\n' });
  commitMsg(box.wt, 'merge origin/main');
  expect(gitRun(box.wt, 'rev-list', '--parents', '-n', '1', 'HEAD').trim().split(' ')).toHaveLength(3);
  expect(stageFile((await run(['anchor', 'ST-9'], box.wt)).out)).toBe('review.md');
}, 180_000);

it('risk:regression in a shallow clone the slice stage is not known: the anchor keeps build.md, never verify.md after a hand-made commit (#454 re-check)', async () => {
  const box = sandbox({ review: 'verdict: converged\n' });
  writeFiles(box.wt, { 'src/a.ts': 'a2\n' });
  // the subject the plan-ready reading looks for, so a depth-1 clone, whose one commit shows every file added, still reads the plan as ready and the slice path is the one judged
  commitMsg(box.wt, 'plan: ST-9 ready');
  expect(stageFile((await run(['anchor', 'ST-9'], box.wt)).out)).toBe('review.md');
  gitRun(box.wt, 'push', '-q', 'origin', 't/ST-9');
  const remote = gitRun(box.main, 'remote', 'get-url', 'origin').trim();
  const shallow = realpathSync.native(mkdtempSync(join(tmpdir(), 'accord-ss-shallow-')));
  boxes.push(shallow);
  gitRun(shallow, 'clone', '-q', '--depth', '1', '-b', 't/ST-9', 'file:///' + remote.replace(/\\/g, '/').replace(/^\/+/, ''), '.');
  for (const [k, v] of IDENTITY) gitRun(shallow, 'config', k, v);
  expect(gitRun(shallow, 'rev-parse', '--is-shallow-repository').trim()).toBe('true');
  expect(stageFile((await run(['anchor', 'ST-9'], shallow)).out)).toBe('build.md');
}, 180_000);

it('risk:data-loss under git.merge rebase, sync on the claim branch is refused once a slice 2 branch exists even when the whole ticket is at verify (#454 re-check)', async () => {
  const box = sandbox({ done: [1, 2, 3, 4], review: 'verdict: converged\n', git: '  merge: rebase' });
  gitRun(box.wt, 'branch', 'slice/ST-9/2');
  pushMain(box, 'next.txt');
  const before = head(box.wt);
  const r = await run(['worktree', 'sync', 'ST-9'], box.wt);
  expect(r.code).toBe(2);
  expect(r.err).toContain('slice/ST-9/2');
  expect(r.err).toContain('nothing was merged');
  expect(head(box.wt)).toBe(before);
}, 180_000);

it('risk:regression a plan with a slice in another repository judges slice 1 by its own rounds: the anchor names review.md while review.md holds no round, and sync refuses (#454 review)', async () => {
  const plan = PLAN.replace('## Slice 3: Docs\ntasks: 4', '## Slice 3: Docs\nrepo: web\ntasks: 4');
  expect(plan).not.toBe(PLAN);
  const box = sandbox({ plan, review: 'verdict: converged\n' });
  // review.md of such a plan also holds the rounds of the slices built elsewhere, so a record with no round is not slice 1's review
  expect(stageFile((await run(['anchor', 'ST-9'], box.wt)).out)).toBe('review.md');
  pushMain(box, 'next.txt');
  const r = await run(['worktree', 'sync', 'ST-9'], box.wt);
  expect([r.code, r.out, r.err]).toEqual([2, '', REFUSAL('slice 1 of ST-9', 'review')]);
}, 120_000);

it('risk:data-loss under git.merge rebase, a slice 2 a teammate pushed after the last fetch stops the sync of slice 1 before anything is rewritten (#454 review)', async () => {
  const box = sandbox({ review: 'verdict: converged\n', git: '  merge: rebase' });
  gitRun(box.wt, 'push', '-q', 'origin', 't/ST-9');
  const remote = gitRun(box.main, 'remote', 'get-url', 'origin').trim();
  const mate = realpathSync.native(mkdtempSync(join(tmpdir(), 'accord-ss-mate-')));
  boxes.push(mate);
  gitRun(mate, 'clone', '-q', remote, '.');
  gitRun(mate, 'push', '-q', 'origin', 'refs/remotes/origin/t/ST-9:refs/heads/slice/ST-9/2');
  pushMain(box, 'next.txt');
  const before = head(box.wt);
  const r = await run(['worktree', 'sync', 'ST-9'], box.wt);
  expect(r.code).toBe(2);
  expect(r.err).toContain('slice/ST-9/2');
  expect(r.err).toContain('nothing was merged');
  expect(head(box.wt)).toBe(before);
  expect(existsSync(join(box.wt, 'next.txt'))).toBe(false);
}, 180_000);

it('risk:regression sync stays refused on slice 1 while a task of it is open or its review has no verdict, and the anchor names build.md or review.md (#454)', async () => {
  // a converged verdict does not count while a task of the slice is still open
  const open = sandbox({ done: [1], review: 'verdict: converged\n' });
  expect(stageFile((await run(['anchor', 'ST-9'], open.wt)).out)).toBe('build.md');
  pushMain(open, 'next.txt');
  const before = head(open.wt);
  const a = await run(['worktree', 'sync', 'ST-9'], open.wt);
  expect([a.code, a.out, a.err]).toEqual([2, '', REFUSAL('slice 1 of ST-9', 'build')]);
  expect(head(open.wt)).toBe(before);

  const unreviewed = sandbox();
  expect(stageFile((await run(['anchor', 'ST-9'], unreviewed.wt)).out)).toBe('review.md');
  pushMain(unreviewed, 'next.txt');
  const tip = head(unreviewed.wt);
  const b = await run(['worktree', 'sync', 'ST-9'], unreviewed.wt);
  expect([b.code, b.out, b.err]).toEqual([2, '', REFUSAL('slice 1 of ST-9', 'review')]);
  expect(head(unreviewed.wt)).toBe(tip);
  expect(existsSync(join(unreviewed.wt, 'next.txt'))).toBe(false);
}, 120_000);

it('risk:regression an unsliced ticket with tasks still open is refused at build as before, whatever review.md says (#454)', async () => {
  const box = sandbox({ plan: UNSLICED, review: 'verdict: converged\n' });
  expect(stageFile((await run(['anchor', 'ST-9'], box.wt)).out)).toBe('build.md');
  pushMain(box, 'next.txt');
  const before = head(box.wt);
  const r = await run(['worktree', 'sync', 'ST-9'], box.wt);
  expect([r.code, r.out, r.err]).toEqual([2, '', REFUSAL('ST-9', 'build')]);
  expect(head(box.wt)).toBe(before);
}, 120_000);

it('risk:data-loss under git.merge rebase, sync on slice 1 rebases it before slice 2 is cut and is refused once slice 2 stacks on it (#454)', async () => {
  const box = sandbox({ review: 'verdict: converged\n', git: '  merge: rebase' });
  pushMain(box, 'next.txt');
  const first = await run(['worktree', 'sync', 'ST-9'], box.wt);
  expect(first.code, first.err).toBe(0);
  expect(existsSync(join(box.wt, 'next.txt'))).toBe(true);
  expect(gitRun(box.wt, 'rev-list', '--merges', 'origin/main..HEAD').trim()).toBe('');
  // slice 2 is cut at slice 1's tip; a rebase of slice 1 now would rewrite commits slice 2 holds
  expect((await run(['worktree', 'slice', 'ST-9', '2'], box.wt)).code).toBe(0);
  expect((await run(['worktree', 'slice', 'ST-9', '1'], box.wt)).code).toBe(0);
  pushMain(box, 'later.txt');
  const before = head(box.wt);
  const r = await run(['worktree', 'sync', 'ST-9'], box.wt);
  expect(r.code).toBe(2);
  expect(r.out).toBe('');
  expect(r.err).toContain('slice/ST-9/2');
  expect(r.err).toContain('nothing was merged');
  expect(head(box.wt)).toBe(before);
  expect(existsSync(join(box.wt, 'later.txt'))).toBe(false);
}, 180_000);

it('risk:regression on slice 2 the anchor names review.md once its tasks are done, never verify.md from slice 1\'s verdict, and build.md while one is open (#454)', async () => {
  const box = sandbox({ review: 'verdict: converged\n' });
  expect((await run(['worktree', 'slice', 'ST-9', '2'], box.wt)).code).toBe(0);
  const building = await run(['anchor', 'ST-9'], box.wt);
  expect(building.out).toContain('Slice: 2 of 3');
  expect(stageFile(building.out)).toBe('build.md');
  writeFiles(box.wt, { 'src/c.ts': 'c\n', 'accord/tickets/ST-9/ledger.md': ledger(1, 2, 3) });
  commitMsg(box.wt, 'slice 2 work');
  const built = await run(['anchor', 'ST-9'], box.wt);
  expect(built.out).toContain('slice 2 of 3: its tasks are done');
  expect(stageFile(built.out)).toBe('review.md');
  expect(readFileSync(join(box.wt, 'accord', 'tickets', 'ST-9', 'review.md'), 'utf8')).toBe('verdict: converged\n');
}, 120_000);
