// Phase 22 WR-01, B part: a link written on the claim branch (`accord pr link <id> --slice 1 <PR>`) and a start written on a slice branch (`accord worktree slice <id> 2`) merge without a conflict when
// `accord worktree sync` takes the claim branch forward into the slice branch. gh is answered in-process (a recorded argv array, never a spawn); git stays real in temporary sandboxes with a bare origin.
import { mkdtempSync, readdirSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { CONFIG, laneTicket } from '../../../test/helpers/lane.js';
import { cleanup, commitMsg, gitRun, run, writeFiles } from './helpers/repo.js';

/** What the fake `gh` answers: a string is stdout, an Error is a failed call. Set per case. */
const gh = vi.hoisted(() => ({
  calls: [] as string[][],
  answer: (() => '[]') as (args: string[]) => string | Error,
}));
vi.mock('node:child_process', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:child_process')>();
  return {
    ...actual,
    execFileSync: (file: string, args: string[], opts: unknown) => {
      if (file !== 'gh') return (actual.execFileSync as unknown as (...a: unknown[]) => unknown)(file, args, opts);
      gh.calls.push(args);
      const out = gh.answer(args);
      if (out instanceof Error) throw out;
      return out;
    },
  };
});
beforeEach(() => {
  gh.calls.length = 0;
  gh.answer = () => '[]';
});

const IDENTITY = [
  ['user.email', 'fixture@example.invalid'],
  ['user.name', 'fixture'],
  ['commit.gpgsign', 'false'],
];

const task = (n: number, file: string, ac: number): string =>
  [`## Task ${n}: Step ${n}`, `covers: @ac-${ac}`, `files: ${file}`, `verify: ${ac === 1 ? 'export#writes-csv' : 'export#escapes-commas'} (@ac-${ac})`, 'after: none', `Change ${file}.`, ''].join('\n');
const SLICES = ['## Slice 1: Export', 'tasks: 1', 'covers: @ac-1', '', '## Slice 2: Escape', 'tasks: 2', 'covers: @ac-2', '', '## Slice 3: Docs', 'tasks: 3', 'covers: @ac-2', ''].join('\n');
const PLAN = ['---', 'baseline: abc1234', '---', '', '# Plan', '', task(1, 'src/a.ts', 1), task(2, 'src/b.ts', 2), task(3, 'src/c.ts', 2), SLICES].join('\n');

const boxes: string[] = [];
afterEach(() => {
  for (const main of boxes.splice(0)) {
    const parent = dirname(main);
    for (const name of readdirSync(parent)) if (name.startsWith(basename(main) + '-')) cleanup(join(parent, name));
    cleanup(main);
  }
});

interface Box {
  main: string;
  /** The ticket's worktree on t/ST-9, holding its `claim: ST-9` commit and one commit of slice 1's work. */
  wt: string;
  tip: string;
}

/** A main checkout with a bare origin, ticket ST-9 with a three-slice plan, and the ticket's worktree on t/ST-9. */
function sandbox(): Box {
  const remote = realpathSync.native(mkdtempSync(join(tmpdir(), 'accord-slm-remote-')));
  gitRun(remote, 'init', '--bare', '-q', '-b', 'main');
  boxes.push(remote);
  const made = realpathSync.native(mkdtempSync(join(tmpdir(), 'accord-slm-')));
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
  const tip = commitMsg(wt, 'slice 1 work');
  return { main, wt, tip };
}

const show = (dir: string, path: string): string => gitRun(dir, 'show', `HEAD:${path}`).replace(/\r\n/g, '\n');

it('risk:regression a slice 1 link written on the claim branch and a slice 2 start written on its slice branch sync without a conflict', async () => {
  const box = sandbox();
  // slice 2 is opened: its start is committed on slice/ST-9/2 and the ticket's worktree stays on that branch
  const opened = await run(['worktree', 'slice', 'ST-9', '2'], box.wt);
  expect(opened.code, opened.out + opened.err).toBe(0);
  gitRun(box.main, 'push', '-q', 'origin', 't/ST-9');
  // the claim branch is checked out in a temporary worktree and slice 1 is linked there: its pull request is open with the claim branch's tip as head
  const claimDir = `${box.main}-st-9-claim`;
  gitRun(box.main, 'worktree', 'add', '-q', claimDir, 't/ST-9');
  gh.answer = (args) =>
    args[0] === 'pr' && args[1] === 'view'
      ? JSON.stringify({ number: 12, state: 'OPEN', headRefOid: box.tip, headRefName: 't/ST-9', baseRefName: 'main' })
      : new Error('unexpected gh call: ' + args.join(' '));
  const claimBefore = gitRun(box.main, 'rev-parse', 't/ST-9').trim();
  const linked = await run(['pr', 'link', 'ST-9', '--slice', '1', '12'], claimDir);
  expect(linked.code, linked.out + linked.err).toBe(0);
  expect(linked.out, linked.out + linked.err).toContain('linked: slice 1 of ST-9 -> #12');
  // the link changed the claim branch's record file and nothing else: ledger.md is not written by it
  expect(gitRun(box.main, 'diff', '--name-only', claimBefore, 't/ST-9').trim().split('\n'), 'files the link changed').toEqual(['accord/tickets/ST-9/slices/claim.md']);
  gitRun(box.main, 'worktree', 'remove', '--force', claimDir);
  // the ticket's worktree takes the claim branch forward: the link and the start were written by two branches and must merge
  const synced = await run(['worktree', 'sync', 'ST-9'], box.wt);
  expect(synced.code, synced.out + synced.err).toBe(0);
  expect(synced.out, synced.out + synced.err).toContain('merged: 1 commit of t/ST-9 into slice/ST-9/2');
  expect(gitRun(box.wt, 'ls-files', '-u').trim(), 'unmerged paths').toBe('');
  expect(gitRun(box.wt, 'status', '--porcelain', '--untracked-files=no').trim(), 'tree').toBe('');
  expect(show(box.wt, 'accord/tickets/ST-9/slices/2.md')).toContain('- slice 2 start ');
  expect(gitRun(box.wt, 'ls-tree', '--name-only', 'HEAD', 'accord/tickets/ST-9/ledger.md').trim(), 'ledger.md after the sync').toBe('');
  expect(show(box.wt, 'accord/tickets/ST-9/slices/claim.md')).toContain('- slice 1 pr #12');
}, 300_000);
