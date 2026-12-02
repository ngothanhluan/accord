// Issue #455: after `accord worktree slice <id> <n>` the ticket's checkout is on `slice/<id>/<n>`, where slices.md builds slice n. `accord brief <id> <n>`, `accord brief <id> --fix` and
// `accord worktree task open|merge|clean` take the ticket's own slice branch as its checkout, and a task merges back into that slice branch, never into the claim branch; a slice branch of
// another ticket is refused as before. Real git in temporary sandboxes.
import { existsSync, mkdtempSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { loadSnapshot, workOf } from '@accord-dev/accord-core';
import { CONFIG, laneTicket } from '../../../test/helpers/lane.js';
import { cleanup, commitMsg, gitRun, run, writeFiles } from './helpers/repo.js';

const IDENTITY = [
  ['user.email', 'fixture@example.invalid'],
  ['user.name', 'fixture'],
  ['commit.gpgsign', 'false'],
];

const task = (n: number, file: string, ac: number): string =>
  [`## Task ${n}: Step ${n}`, `covers: @ac-${ac}`, `files: ${file}`, `verify: ${ac === 1 ? 'export#writes-csv' : 'export#escapes-commas'} (@ac-${ac})`, 'after: none', `Change ${file}.`, ''].join('\n');
const SLICES = ['## Slice 1: Export', 'tasks: 1, 2', 'covers: @ac-1', '', '## Slice 2: Escape', 'tasks: 3, 4', 'covers: @ac-2', ''].join('\n');
const BODY = ['---', 'baseline: abc1234', '---', '', '# Plan', '', task(1, 'src/a.ts', 1), task(2, 'src/b.ts', 1), task(3, 'src/c.ts', 2), task(4, 'src/d.ts', 2), SLICES].join('\n');
// the plan_hash a passing `accord gate plan` would write
const PLAN_HASH = workOf(loadSnapshot({ files: { 'accord/config.yml': CONFIG, 'accord/tickets/T-1.md': laneTicket('T-1'), 'accord/tickets/T-1/plan.md': BODY }, tree: [] }), 'T-1')?.plan?.bodyHash;
const PLAN = BODY.replace('baseline: abc1234\n', `baseline: abc1234\nplan_hash: "${PLAN_HASH}"\n`);

interface Box {
  main: string;
  /** The ticket's worktree `<main>-t-1`, on slice/T-1/2 once `accord worktree slice T-1 2` ran there. */
  ticket: string;
  /** The claim branch's tip when slice 2 was cut. */
  claimTip: string;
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

/** A main checkout and T-1's worktree on t/T-1 with its claim and slice 1's commit, then switched to slice 2 by `accord worktree slice T-1 2`. */
async function sandbox(): Promise<Box> {
  const made = realpathSync.native(mkdtempSync(join(tmpdir(), 'accord-st-')));
  gitRun(made, 'init', '-q', '-b', 'main');
  for (const [k, v] of IDENTITY) gitRun(made, 'config', k, v);
  const main = gitRun(made, 'rev-parse', '--show-toplevel').trim();
  boxes.push(main);
  writeFiles(main, {
    'accord/config.yml': CONFIG,
    '.gitignore': 'reports/\n',
    'accord/tickets/T-1.md': laneTicket('T-1'),
    'accord/tickets/T-1/plan.md': PLAN,
    'src/a.ts': 'a\n',
    'src/b.ts': 'b\n',
    'src/c.ts': 'c\n',
    'src/d.ts': 'd\n',
  });
  commitMsg(main, 'base');
  const ticket = `${main}-t-1`;
  gitRun(main, 'worktree', 'add', '-q', '-b', 't/T-1', ticket, 'main');
  commitMsg(ticket, 'claim: T-1', undefined, true);
  writeFiles(ticket, { 'src/a.ts': 'a1\n' });
  const claimTip = commitMsg(ticket, 'slice 1 work');
  const sliced = await run(['worktree', 'slice', 'T-1', '2'], ticket);
  expect(sliced.code, sliced.err).toBe(0);
  expect(gitRun(ticket, 'branch', '--show-current').trim()).toBe('slice/T-1/2');
  return { main, ticket, claimTip, task: (n) => `${main}-t-1+t${n}` };
}

const head = (dir: string): string => gitRun(dir, 'rev-parse', 'HEAD').trim();
const dirOf = (out: string): string => /^Work dir: (.+)$/m.exec(out)?.[1] ?? '';

/** A findings file outside the sandbox, as a skill writes it. */
function findingsFile(): string {
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'accord-st-findings-')));
  boxes.push(dir);
  const file = join(dir, 'findings.md');
  writeFileSync(file, '1. src/c.ts:1 - the escape misses a quote.\n');
  return file;
}

it("risk:regression on the ticket's slice 2 branch brief, brief --fix and the task worktree commands run, and a task merges into the slice branch, not the claim branch (#455)", async () => {
  const b = await sandbox();
  const brief = await run(['brief', 'T-1', '3'], b.ticket);
  expect(brief.err).toBe('');
  expect(brief.code).toBe(0);
  expect(realpathSync.native(dirOf(brief.out))).toBe(realpathSync.native(b.ticket));

  const opened = await run(['worktree', 'task', 'open', 'T-1', '3'], b.ticket);
  expect(opened.err).toBe('');
  expect(opened.code).toBe(0);
  expect(opened.out).toBe(`path: ${b.task(3)}\nbranch: accord-task/T-1/3\n`);
  // the task worktree is cut from the slice branch's HEAD
  const sliceStart = head(b.ticket);
  expect(head(b.task(3))).toBe(sliceStart);
  const inTask = await run(['brief', 'T-1', '3'], b.ticket);
  expect(inTask.code, inTask.err).toBe(0);
  expect(dirOf(inTask.out)).toBe(b.task(3));
  writeFiles(b.task(3), { 'src/c.ts': 'task 3\n' });
  const work = commitMsg(b.task(3), 'task 3');

  const merged = await run(['worktree', 'task', 'merge', 'T-1', '3'], b.ticket);
  expect(merged.err).toBe('');
  expect(merged.code).toBe(0);
  expect(merged.out).toMatch(/^merged: task 3 at [0-9a-f]{12}\n$/);
  expect(gitRun(b.ticket, 'branch', '--show-current').trim()).toBe('slice/T-1/2');
  expect(head(b.ticket)).toBe(work);
  // the claim branch, slice 1's pull request, holds nothing of slice 2
  expect(gitRun(b.ticket, 'rev-parse', 'refs/heads/t/T-1').trim()).toBe(b.claimTip);

  const cleaned = await run(['worktree', 'task', 'clean', 'T-1', '3'], b.ticket);
  expect(cleaned.err).toBe('');
  expect(cleaned.code).toBe(0);
  expect(cleaned.out).toBe(`removed: ${b.task(3)}\n`);
  expect(existsSync(b.task(3))).toBe(false);

  const fix = await run(['brief', 'T-1', '--fix', findingsFile()], b.ticket);
  expect(fix.err).toBe('');
  expect(fix.code).toBe(0);
  expect(realpathSync.native(dirOf(fix.out))).toBe(realpathSync.native(b.ticket));
}, 180_000);

it('risk:data-loss a task of another slice is refused by brief and the task commands on a slice branch and on the claim branch, naming its slice (#455 review)', async () => {
  const b = await sandbox();
  const tip = head(b.ticket);
  for (const argv of [
    ['brief', 'T-1', '1'],
    ['worktree', 'task', 'open', 'T-1', '1'],
    ['worktree', 'task', 'merge', 'T-1', '2'],
  ]) {
    const r = await run(argv, b.ticket);
    expect(r.code, argv.join(' ')).toBe(2);
    expect(r.out, argv.join(' ')).toBe('');
    expect(r.err, argv.join(' ')).toContain('slice 1 of T-1');
    expect(r.err, argv.join(' ')).toContain('accord worktree slice T-1 1');
  }
  expect(head(b.ticket)).toBe(tip);
  expect(existsSync(b.task(1))).toBe(false);
  // back on the claim branch, slice 1's checkout, a task of slice 2 is refused the same way
  expect((await run(['worktree', 'slice', 'T-1', '1'], b.ticket)).code).toBe(0);
  const r = await run(['worktree', 'task', 'open', 'T-1', '3'], b.ticket);
  expect(r.code).toBe(2);
  expect(r.err).toContain('slice 2 of T-1');
  expect(r.err).toContain('accord worktree slice T-1 2');
  expect(existsSync(b.task(3))).toBe(false);
  // a task of the slice the branch holds still runs
  const own = await run(['worktree', 'task', 'open', 'T-1', '1'], b.ticket);
  expect(own.code, own.err).toBe(0);
}, 180_000);

it("risk:regression run outside the ticket's checkouts, brief names the worktree of the task's own slice when the claim branch and a slice branch are both checked out (#455 review)", async () => {
  const b = await sandbox();
  const claim = `${b.main}-claim`;
  gitRun(b.main, 'worktree', 'add', '-q', claim, 't/T-1');
  const late = await run(['brief', 'T-1', '3'], b.main);
  expect(late.code).toBe(2);
  expect(late.err).toContain(`run it in ${b.ticket};`);
  const early = await run(['brief', 'T-1', '1'], b.main);
  expect(early.code).toBe(2);
  expect(early.err).toContain(`run it in ${claim};`);
}, 180_000);

it("risk:security a slice branch of another ticket is still refused by brief, brief --fix and the task worktree commands, naming T-1's checkout (#455)", async () => {
  const b = await sandbox();
  const other = `${b.main}-other`;
  gitRun(b.main, 'worktree', 'add', '-q', '-b', 'slice/T-2/2', other, 'slice/T-1/2');
  const tip = head(other);
  const runs = [
    ['brief', 'T-1', '3'],
    ['brief', 'T-1', '--fix', findingsFile()],
    ['worktree', 'task', 'open', 'T-1', '3'],
    ['worktree', 'task', 'merge', 'T-1', '3'],
    ['worktree', 'task', 'clean', 'T-1', '3'],
  ];
  for (const argv of runs) {
    const r = await run(argv, other);
    expect(r.code, argv.join(' ')).toBe(2);
    expect(r.out, argv.join(' ')).toBe('');
    expect(r.err, argv.join(' ')).toContain("runs in T-1's own checkout: run it in " + b.ticket);
    expect(r.err, argv.join(' ')).toContain('nothing was');
  }
  expect(head(other)).toBe(tip);
  expect(existsSync(b.task(3))).toBe(false);
  expect(existsSync(join(other, '.accord-reports'))).toBe(false);
}, 180_000);
