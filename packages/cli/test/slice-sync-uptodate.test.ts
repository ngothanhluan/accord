// A slice sync with nothing to merge says so in one line with its next step, as the other sync outcomes do; a sync with something to merge prints the line it always printed.
// Real git in temporary sandboxes: a main checkout with a bare origin, ticket ST-9 with a plan of three slices, and its worktree on t/ST-9.
import { mkdtempSync, readdirSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { CONFIG, laneTicket } from '../../../test/helpers/lane.js';
import { nextLine } from '../src/commands/next-action.js';
import { cleanup, commitMsg, gitRun, run, writeFiles } from './helpers/repo.js';

const IDENTITY = [
  ['user.email', 'fixture@example.invalid'],
  ['user.name', 'fixture'],
  ['commit.gpgsign', 'false'],
];

const task = (n: number, file: string, ac: number): string =>
  [`## Task ${n}: Step ${n}`, `covers: @ac-${ac}`, `files: ${file}`, `verify: ${ac === 1 ? 'export#writes-csv' : 'export#escapes-commas'} (@ac-${ac})`, 'after: none', `Change ${file}.`, ''].join('\n');
const SLICES = ['## Slice 1: Export', 'tasks: 1', 'covers: @ac-1', '', '## Slice 2: Escape', 'tasks: 2', 'covers: @ac-2', '', '## Slice 3: Docs', 'tasks: 3', 'covers: @ac-2', ''].join('\n');
const PLAN = ['---', 'baseline: abc1234', '---', '', '# Plan', '', task(1, 'src/a.ts', 1), task(2, 'src/b.ts', 2), task(3, 'src/c.ts', 2), SLICES].join('\n');

interface Box {
  main: string;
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

function sandbox(): Box {
  const remote = realpathSync.native(mkdtempSync(join(tmpdir(), 'accord-su-remote-')));
  gitRun(remote, 'init', '--bare', '-q', '-b', 'main');
  boxes.push(remote);
  const made = realpathSync.native(mkdtempSync(join(tmpdir(), 'accord-su-')));
  gitRun(made, 'init', '-q', '-b', 'main');
  for (const [k, v] of IDENTITY) gitRun(made, 'config', k, v);
  const main = gitRun(made, 'rev-parse', '--show-toplevel').trim();
  boxes.push(main);
  writeFiles(main, { 'accord/config.yml': CONFIG, '.gitignore': 'reports/\n', 'accord/tickets/ST-9.md': laneTicket('ST-9'), 'accord/tickets/ST-9/plan.md': PLAN, 'src/a.ts': 'a\n' });
  commitMsg(main, 'base');
  gitRun(main, 'remote', 'add', 'origin', remote);
  gitRun(main, 'push', '-q', '-u', 'origin', 'main');
  gitRun(main, 'remote', 'set-head', 'origin', 'main');
  const wt = `${main}-st-9`;
  gitRun(main, 'worktree', 'add', '-q', '-b', 't/ST-9', wt, 'main');
  commitMsg(wt, 'claim: ST-9', undefined, true);
  writeFiles(wt, { 'src/a.ts': 'a1\n' });
  commitMsg(wt, 'slice 1 work');
  return { main, wt };
}

const head = (dir: string): string => gitRun(dir, 'rev-parse', 'HEAD').trim();

it('risk:regression sync on a slice branch that already holds the claim branch prints one synced line with its next step and exits 0', async () => {
  const box = sandbox();
  expect((await run(['worktree', 'slice', 'ST-9', '2'], box.wt)).code).toBe(0);
  writeFiles(box.wt, { 'src/b.ts': 'b\n' });
  commitMsg(box.wt, 'slice 2 work');
  const before = head(box.wt);
  const r = await run(['worktree', 'sync', 'ST-9'], box.wt);
  expect({ code: r.code, out: r.out, err: r.err }).toEqual({ code: 0, out: `synced: slice/ST-9/2 already holds t/ST-9 - ${nextLine('synced')}\n`, err: '' });
  expect(head(box.wt)).toBe(before);
}, 120_000);

it("risk:regression sync on slice 3 that already holds slice 2's branch names that branch, in one line", async () => {
  const box = sandbox();
  expect((await run(['worktree', 'slice', 'ST-9', '2'], box.wt)).code).toBe(0);
  writeFiles(box.wt, { 'src/b.ts': 'b\n' });
  commitMsg(box.wt, 'slice 2 work');
  expect((await run(['worktree', 'slice', 'ST-9', '3'], box.wt)).code).toBe(0);
  const r = await run(['worktree', 'sync', 'ST-9'], box.wt);
  expect({ code: r.code, out: r.out, err: r.err }).toEqual({ code: 0, out: `synced: slice/ST-9/3 already holds slice/ST-9/2 - ${nextLine('synced')}\n`, err: '' });
}, 120_000);

it('risk:regression sync with something to merge still prints its merged line alone, and the run after it says the branch holds the previous slice', async () => {
  const box = sandbox();
  expect((await run(['worktree', 'slice', 'ST-9', '2'], box.wt)).code).toBe(0);
  writeFiles(box.wt, { 'src/b.ts': 'b\n' });
  commitMsg(box.wt, 'slice 2 work');
  const dir = `${box.main}-st-9-fix`;
  gitRun(box.main, 'worktree', 'add', '-q', dir, 't/ST-9');
  writeFiles(dir, { 'src/fix.ts': 'fix\n' });
  commitMsg(dir, 'review fix');
  gitRun(box.main, 'worktree', 'remove', dir);
  const first = await run(['worktree', 'sync', 'ST-9'], box.wt);
  expect({ code: first.code, out: first.out, err: first.err }).toEqual({ code: 0, out: `merged: 1 commit of t/ST-9 into slice/ST-9/2 - ${nextLine('synced')}\n`, err: '' });
  const second = await run(['worktree', 'sync', 'ST-9'], box.wt);
  expect({ code: second.code, out: second.out }).toEqual({ code: 0, out: `synced: slice/ST-9/2 already holds t/ST-9 - ${nextLine('synced')}\n` });
}, 180_000);
