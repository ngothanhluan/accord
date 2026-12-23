// Phase 22 WR-02: accord's record writer holds the holds lock only to read, change and write the record file; git add and git commit, with every team hook, run after it is released. A slow hook must never make
// another accord command in the same clone fail with "the hold file is locked", and a record file that another writer changed after accord wrote it is left written, never committed. Real git in temporary sandboxes.
import { appendFileSync, chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { CONFIG, laneTicket } from '../../../test/helpers/lane.js';
import { recordSliceStart } from '@accord-dev/accord-core';
import { cleanup, commitMsg, gitRun, run, writeFiles } from './helpers/repo.js';
import { useRepoSandboxes } from './helpers/repos.js';

useRepoSandboxes();

// The mock delegates to the real lock. Armed, it runs `between` just before the second lock taken inside one writeSliceRecord, which is another writer changing the record file in the window after accord wrote it.
// `when` replaces that choice of lock for a case that reaches the writer through a command, which takes the lock for other writes first.
const lock = vi.hoisted(() => ({ calls: 0, between: undefined as undefined | (() => void), when: undefined as undefined | (() => boolean) }));
vi.mock('../src/load/lock.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/load/lock.js')>();
  return {
    ...actual,
    withHoldsLock: <T>(dir: string, fn: (dir: string) => T, fail?: (message: string, cause: unknown) => Error): T => {
      lock.calls += 1;
      if (lock.when?.() ?? lock.calls === 2) lock.between?.();
      return actual.withHoldsLock(dir, fn, fail);
    },
  };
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
  lock.calls = 0;
  lock.between = undefined;
  lock.when = undefined;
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
}

/** A main checkout with a bare origin, ticket ST-9 with a three-slice plan, and the ticket's worktree on t/ST-9 (the sandbox of slice-open-record.test.ts). */
function sandbox(): Box {
  const remote = realpathSync.native(mkdtempSync(join(tmpdir(), 'accord-rl-remote-')));
  gitRun(remote, 'init', '--bare', '-q', '-b', 'main');
  boxes.push(remote);
  const made = realpathSync.native(mkdtempSync(join(tmpdir(), 'accord-rl-')));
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

const fwd = (path: string): string => path.replace(/\\/g, '/');

it('risk:concurrency a team hook runs while no holds lock is held, and the hook still runs (WR-02)', async () => {
  const box = sandbox();
  const common = fwd(gitRun(box.wt, 'rev-parse', '--path-format=absolute', '--git-common-dir').trim());
  const hooks = fwd(mkdtempSync(join(tmpdir(), 'accord-rl-hooks-')));
  boxes.push(hooks);
  const mark = hooks + '/mark.txt';
  const hook = hooks + '/pre-commit';
  // the hook reports, at the moment git runs it, whether accord's holds lock file exists
  writeFileSync(hook, `#!/bin/sh\nif [ -e '${common}/accord/holds.lock' ]; then echo held >> '${mark}'; else echo free >> '${mark}'; fi\nexit 0\n`);
  chmodSync(hook, 0o755);
  gitRun(box.main, 'config', 'core.hooksPath', hooks);
  const r = await run(['worktree', 'slice', 'ST-9', '2'], box.wt);
  expect(r.err).toBe('');
  expect(r.code).toBe(0);
  expect(gitRun(box.wt, 'log', '-1', '--format=%s', 'HEAD').trim()).toBe('accord: ST-9 slice 2 start');
  // the mark file exists, so the hook ran (none was skipped); it saw no lock
  expect(readFileSync(mark, 'utf8').replace(/\r\n/g, '\n')).toBe('free\n');
}, 120_000);

it('risk:concurrency a record file another writer changed between accord\'s write and its commit is left written, not committed (WR-02, T-22-67)', async () => {
  const box = sandbox();
  mkdirSync(join(box.wt, 'accord', 'tickets', 'ST-9', 'slices'), { recursive: true });
  const { writeSliceRecord } = await import('../src/load/ledger-commit.js');
  const file = join(box.wt, 'accord', 'tickets', 'ST-9', 'slices', '2.md');
  const head = gitRun(box.wt, 'rev-parse', 'HEAD').trim();
  lock.calls = 0;
  lock.between = () => appendFileSync(file, '- slice 9 pr #99\n');
  const result = writeSliceRecord(box.wt, 'ST-9', '2', (t) => recordSliceStart(t, 2, 'a'.repeat(40)), 'accord: ST-9 slice 2 start');
  expect(result).toBe('written');
  expect(gitRun(box.wt, 'rev-parse', 'HEAD').trim()).toBe(head);
  const text = readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  expect(text).toContain('- slice 2 start ' + 'a'.repeat(40));
  expect(text).toContain('- slice 9 pr #99');
}, 120_000);

it('risk:concurrency a holds lock that stays busy after the record is written answers written, and the command says to commit the file', async () => {
  const box = sandbox();
  const common = fwd(gitRun(box.wt, 'rev-parse', '--path-format=absolute', '--git-common-dir').trim());
  const held = common + '/accord/holds.lock';
  const { writeSliceRecord } = await import('../src/load/ledger-commit.js');
  const file = join(box.wt, 'accord', 'tickets', 'ST-9', 'slices', '2.md');
  const head = gitRun(box.wt, 'rev-parse', 'HEAD').trim();
  // the first lock taken once the record file exists is the second look: another live process (this one's pid) takes the lock just before it
  lock.when = () => existsSync(file);
  lock.between = () => writeFileSync(held, String(process.pid));
  expect(writeSliceRecord(box.wt, 'ST-9', '2', (t) => recordSliceStart(t, 2, 'a'.repeat(40)), 'accord: ST-9 slice 2 start')).toBe('written');
  expect(gitRun(box.wt, 'rev-parse', 'HEAD').trim()).toBe(head);
  expect(readFileSync(file, 'utf8')).toContain('- slice 2 start ' + 'a'.repeat(40));
  rmSync(held);
  // the same through the command, from a checkout with no record of slice 2
  rmSync(file);
  const r = await run(['worktree', 'slice', 'ST-9', '2'], box.wt);
  rmSync(held);
  expect(r.code, r.out + r.err).toBe(0);
  expect(r.out).toContain('note: commit accord/tickets/ST-9/slices/2.md with your next commit\n');
  expect(r.out).not.toContain('was not recorded');
  expect(readFileSync(file, 'utf8')).toMatch(/^- slice 2 start [0-9a-f]{40}$/m);
}, 120_000);

it("risk:concurrency a commit that finds git's index locked is tried again and lands once the other git command is done", async () => {
  const box = sandbox();
  const indexLock = gitRun(box.wt, 'rev-parse', '--path-format=absolute', '--git-path', 'index.lock').trim();
  const { writeSliceRecord } = await import('../src/load/ledger-commit.js');
  const file = join(box.wt, 'accord', 'tickets', 'ST-9', 'slices', '2.md');
  const head = gitRun(box.wt, 'rev-parse', 'HEAD').trim();
  // another git command holds the index through the first try and has let go by the second
  let looks = 0;
  lock.when = () => existsSync(file);
  lock.between = () => {
    looks += 1;
    if (looks === 1) writeFileSync(indexLock, '');
    else rmSync(indexLock, { force: true });
  };
  expect(writeSliceRecord(box.wt, 'ST-9', '2', (t) => recordSliceStart(t, 2, 'a'.repeat(40)), 'accord: ST-9 slice 2 start')).toBe('committed');
  expect(gitRun(box.wt, 'rev-list', '--count', `${head}..HEAD`).trim()).toBe('1');
}, 120_000);

it('risk:concurrency an index that stays locked ends in written, and the lock is left to whoever holds it', async () => {
  const box = sandbox();
  const indexLock = gitRun(box.wt, 'rev-parse', '--path-format=absolute', '--git-path', 'index.lock').trim();
  const { writeSliceRecord } = await import('../src/load/ledger-commit.js');
  const file = join(box.wt, 'accord', 'tickets', 'ST-9', 'slices', '2.md');
  const head = gitRun(box.wt, 'rev-parse', 'HEAD').trim();
  lock.when = () => existsSync(file);
  lock.between = () => writeFileSync(indexLock, '');
  expect(writeSliceRecord(box.wt, 'ST-9', '2', (t) => recordSliceStart(t, 2, 'a'.repeat(40)), 'accord: ST-9 slice 2 start')).toBe('written');
  expect(existsSync(indexLock)).toBe(true);
  rmSync(indexLock);
  expect(gitRun(box.wt, 'rev-parse', 'HEAD').trim()).toBe(head);
  expect(readFileSync(file, 'utf8')).toContain('- slice 2 start ' + 'a'.repeat(40));
}, 120_000);

it('risk:concurrency a branch switched while the commit waits for the index leaves the record written, not committed on the other branch', async () => {
  const box = sandbox();
  const indexLock = gitRun(box.wt, 'rev-parse', '--path-format=absolute', '--git-path', 'index.lock').trim();
  const { writeSliceRecord } = await import('../src/load/ledger-commit.js');
  const file = join(box.wt, 'accord', 'tickets', 'ST-9', 'slices', '2.md');
  const head = gitRun(box.wt, 'rev-parse', 'HEAD').trim();
  // the git command that holds the index is a switch: it has moved HEAD by the time it lets go
  let looks = 0;
  lock.when = () => existsSync(file);
  lock.between = () => {
    looks += 1;
    if (looks === 1) writeFileSync(indexLock, '');
    else {
      rmSync(indexLock, { force: true });
      if (looks === 2) gitRun(box.wt, 'switch', '-q', '-c', 'other');
    }
  };
  expect(writeSliceRecord(box.wt, 'ST-9', '2', (t) => recordSliceStart(t, 2, 'a'.repeat(40)), 'accord: ST-9 slice 2 start')).toBe('written');
  expect(gitRun(box.wt, 'rev-parse', 'other').trim()).toBe(head);
  expect(gitRun(box.wt, 'rev-parse', 't/ST-9').trim()).toBe(head);
}, 120_000);

it('risk:concurrency a slow team hook that fails and names index.lock is run once', async () => {
  const box = sandbox();
  const hooks = fwd(mkdtempSync(join(tmpdir(), 'accord-rl-hooks-')));
  boxes.push(hooks);
  const mark = hooks + '/mark.txt';
  const hook = hooks + '/pre-commit';
  writeFileSync(hook, `#!/bin/sh\necho run >> '${mark}'\nsleep 3\necho 'could not remove index.lock' >&2\nexit 1\n`);
  chmodSync(hook, 0o755);
  gitRun(box.main, 'config', 'core.hooksPath', hooks);
  const { writeSliceRecord } = await import('../src/load/ledger-commit.js');
  expect(writeSliceRecord(box.wt, 'ST-9', '2', (t) => recordSliceStart(t, 2, 'a'.repeat(40)), 'accord: ST-9 slice 2 start')).toBe('written');
  expect(readFileSync(mark, 'utf8').replace(/\r\n/g, '\n')).toBe('run\n');
}, 120_000);
