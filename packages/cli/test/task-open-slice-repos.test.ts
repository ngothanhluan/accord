// `accord worktree task open` in a plan with a slice in another repository: the branch does not say which slice is in work (the claim branch holds this repository's first slice while an earlier slice built elsewhere may
// be unfinished), so the task's slice is compared with the slice in work, which the ticks of `verified:` decide. A refused open creates nothing. A plan with no slice in another repository keeps the branch comparison.
// Real git in temporary sandboxes.
import { existsSync, mkdtempSync, readdirSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { CONFIG, laneTicket } from '../../../test/helpers/lane.js';
import { cleanup, commitMsg, gitRun, run, writeFiles } from './helpers/repo.js';

const IDENTITY = [
  ['user.email', 'fixture@example.invalid'],
  ['user.name', 'fixture'],
  ['commit.gpgsign', 'false'],
];

const task = (n: number, file: string, ac: number): string =>
  [`## Task ${n}: Step ${n}`, `covers: @ac-${ac}`, `files: ${file}`, `verify: ${ac === 1 ? 'export#writes-csv' : 'export#escapes-commas'} (@ac-${ac})`, 'after: none', `Change ${file}.`, ''].join('\n');
const TASKS = [task(1, 'src/a.ts', 1), task(2, 'src/b.ts', 1), task(3, 'src/c.ts', 2), task(4, 'src/d.ts', 2), task(5, 'src/e.ts', 2)];
// slice 1 is built in the web repository; slice 2, this repository's first, is the claim branch's; slice 3 stacks on it
const slices = (repo: boolean): string =>
  ['## Slice 1: Export', ...(repo ? ['repo: web'] : []), 'tasks: 1, 2', 'covers: @ac-1', '', '## Slice 2: Escape', 'tasks: 3, 4', 'covers: @ac-2', '', '## Slice 3: Docs', 'tasks: 5', 'covers: @ac-2', ''].join('\n');
const plan = (repo: boolean): string => ['---', 'baseline: abc1234', '---', '', '# Plan', '', ...TASKS, slices(repo)].join('\n');

interface Box {
  main: string;
  /** The ticket's worktree `<main>-t-1`, on its claim branch t/T-1. */
  ticket: string;
  task(n: number): string;
}
const boxes: string[] = [];
afterEach(() => {
  for (const main of boxes.splice(0)) {
    const parent = dirname(main);
    for (const name of readdirSync(parent)) if (name.startsWith(basename(main) + '-')) cleanup(join(parent, name));
    cleanup(main);
  }
});

/** A main checkout and T-1's worktree on t/T-1, claimed, with the plan of a ticket whose first slice is built in another repository (`repo`) or in this one. */
function sandbox(repo: boolean): Box {
  const made = realpathSync.native(mkdtempSync(join(tmpdir(), 'accord-to-')));
  gitRun(made, 'init', '-q', '-b', 'main');
  for (const [k, v] of IDENTITY) gitRun(made, 'config', k, v);
  const main = gitRun(made, 'rev-parse', '--show-toplevel').trim();
  boxes.push(main);
  writeFiles(main, { 'accord/config.yml': CONFIG, '.gitignore': 'reports/\n', 'accord/tickets/T-1.md': laneTicket('T-1'), 'accord/tickets/T-1/plan.md': plan(repo), 'src/a.ts': 'a\n' });
  commitMsg(main, 'base');
  const ticket = `${main}-t-1`;
  gitRun(main, 'worktree', 'add', '-q', '-b', 't/T-1', ticket, 'main');
  commitMsg(ticket, 'claim: T-1', undefined, true);
  return { main, ticket, task: (n) => `${main}-t-1+t${n}` };
}

const head = (dir: string): string => gitRun(dir, 'rev-parse', 'HEAD').trim();
const branches = (dir: string): string => gitRun(dir, 'branch', '--list', '--format=%(refname)');
const worktrees = (dir: string): string => gitRun(dir, 'worktree', 'list', '--porcelain');

it('risk:regression a task of this repository is refused while an earlier slice built in another repository is unfinished, naming that slice, and nothing is created', async () => {
  const b = sandbox(true);
  const tip = head(b.ticket);
  const before = [branches(b.ticket), worktrees(b.ticket)];
  const r = await run(['worktree', 'task', 'open', 'T-1', '4'], b.ticket);
  expect(r.code, r.out + r.err).toBe(2);
  expect(r.out).toBe('');
  expect(r.err).toContain('accord worktree task open: task 4 is in slice 2 of T-1, and the slice in work is slice 1 (repository web)');
  expect(r.err).toContain('build it first: accord worktree slice T-1 1');
  expect(r.err).toContain('nothing was created');
  expect(existsSync(b.task(4))).toBe(false);
  expect([branches(b.ticket), worktrees(b.ticket)]).toEqual(before);
  expect(head(b.ticket)).toBe(tip);
}, 120_000);

it('risk:regression once the criteria of the earlier slice are ticked, the same command opens the task', async () => {
  const b = sandbox(true);
  writeFiles(b.ticket, { 'accord/tickets/T-1.md': laneTicket('T-1', { frontmatter: ['verified: [ac-1]'] }) });
  commitMsg(b.ticket, 'verified: ac-1');
  const r = await run(['worktree', 'task', 'open', 'T-1', '4'], b.ticket);
  expect(r.err).toBe('');
  expect(r.code).toBe(0);
  expect(r.out).toBe(`path: ${b.task(4)}\nbranch: accord-task/T-1/4\n`);
  expect(existsSync(b.task(4))).toBe(true);
  // a task of a later slice of this repository is still refused with the branch comparison, naming that slice's branch
  const later = await run(['worktree', 'task', 'open', 'T-1', '5'], b.ticket);
  expect(later.code, later.out + later.err).toBe(2);
  expect(later.err).toContain('task 5 is in slice 3 of T-1');
  expect(later.err).toContain('accord worktree slice T-1 3');
  expect(existsSync(b.task(5))).toBe(false);
}, 120_000);

it('risk:regression a plan with no slice in another repository keeps the branch comparison: a slice 2 task on the claim branch is refused naming accord worktree slice T-1 2, as before', async () => {
  const b = sandbox(false);
  const tip = head(b.ticket);
  // slice 1 holds tasks 1 and 2, the claim branch's; task 3 is slice 2's
  const r = await run(['worktree', 'task', 'open', 'T-1', '3'], b.ticket);
  expect(r.code, r.out + r.err).toBe(2);
  expect(r.out).toBe('');
  expect(r.err).toContain('task 3 is in slice 2 of T-1, built on slice/T-1/2, and this checkout is on t/T-1');
  expect(r.err).toContain('switch to it with accord worktree slice T-1 2');
  expect(existsSync(b.task(3))).toBe(false);
  expect(head(b.ticket)).toBe(tip);
  // a task of slice 1 opens
  const own = await run(['worktree', 'task', 'open', 'T-1', '1'], b.ticket);
  expect(own.err).toBe('');
  expect(own.code).toBe(0);
}, 120_000);
