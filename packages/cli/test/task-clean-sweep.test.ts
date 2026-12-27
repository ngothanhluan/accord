// `accord worktree task clean` prints `removed:` only for a folder that is gone. git can unregister a worktree and still leave files or links behind (a locked file,
// npm's junctions on Windows): the command then sweeps the names the repository calls disposable, keeps everything else, and keeps the branch until the folder is
// gone. Real git in temporary sandboxes; the `after` hook of spawnLog puts content back once `git worktree remove` ran, so the cases run on every system.
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { gone, link } from './helpers/done.js';
import { spawnLog } from './helpers/git-spawns.js';
import { cleanup, commitMsg, gitRun, run, writeFiles } from './helpers/repo.js';
import { CONFIG, laneTicket } from '../../../test/helpers/lane.js';

vi.mock('node:child_process', async (orig) => (await import('./helpers/git-spawns.js')).wrapChildProcess(await orig<typeof import('node:child_process')>()));

interface Box {
  main: string;
  /** The ticket's worktree, on t/T-1: every task command runs here. */
  ticket: string;
  task(n: number): string;
}
const boxes: string[] = [];
afterEach(() => {
  spawnLog.on = false;
  spawnLog.after = undefined;
  spawnLog.calls = [];
  for (const main of boxes.splice(0)) {
    const parent = dirname(main);
    for (const name of readdirSync(parent)) if (name.startsWith(basename(main) + '-')) cleanup(join(parent, name));
    cleanup(main);
  }
});

/** A main checkout on main and the ticket's worktree `<main>-t-1` on t/T-1 holding its claim commit. */
function sandbox(config = CONFIG): Box {
  const made = realpathSync.native(mkdtempSync(join(tmpdir(), 'accord-sw-')));
  gitRun(made, 'init', '-q', '-b', 'main');
  for (const [k, v] of [['user.email', 'fixture@example.invalid'], ['user.name', 'fixture'], ['commit.gpgsign', 'false']]) gitRun(made, 'config', k, v);
  const main = gitRun(made, 'rev-parse', '--show-toplevel').trim();
  boxes.push(main);
  writeFiles(main, { 'accord/config.yml': config, 'accord/tickets/T-1.md': laneTicket('T-1'), 'src/a.ts': 'a\n' });
  commitMsg(main, 'base');
  const ticket = `${main}-t-1`;
  gitRun(main, 'worktree', 'add', '-q', '-b', 't/T-1', ticket, 'main');
  commitMsg(ticket, 'claim: T-1', undefined, true);
  return { main, ticket, task: (n) => `${main}-t-1+t${n}` };
}

const BRANCH = 'refs/heads/accord-task/T-1/2';
const has = (dir: string, ref: string): boolean => {
  try {
    gitRun(dir, 'rev-parse', '--verify', '-q', ref);
    return true;
  } catch {
    return false;
  }
};
const clean = (b: Box, n = 2) => run(['worktree', 'task', 'clean', 'T-1', String(n)], b.ticket);
async function opened(config?: string): Promise<Box> {
  const b = sandbox(config);
  const o = await run(['worktree', 'task', 'open', 'T-1', '2'], b.ticket);
  expect(o.code, o.err).toBe(0);
  return b;
}
/** `task clean` of task 2 while `leave` puts content back into the folder `git worktree remove` has just removed. */
async function cleanLeaving(b: Box, leave: (folder: string) => void) {
  let ran = false;
  spawnLog.after = (args) => {
    if (args[0] !== 'worktree' || args[1] !== 'remove') return;
    ran = true;
    leave(b.task(2));
  };
  spawnLog.on = true;
  try {
    const r = await clean(b);
    expect(ran, 'git worktree remove ran').toBe(true);
    return r;
  } finally {
    spawnLog.on = false;
    spawnLog.after = undefined;
  }
}
const kept = (b: Box, left: string): string => `kept task 2 of T-1: ${b.task(2)} is still on disk: ${left}\n`;

it('risk:data-loss task clean sweeps the disposable content git leaves behind, prints removed and deletes the branch', async () => {
  const b = await opened();
  const r = await cleanLeaving(b, (folder) => writeFiles(folder, { 'node_modules/p/index.js': 'x\n', 'packages/core/dist/index.js': 'x\n' }));
  expect(r.err).toBe('');
  expect(r.out).toBe(`removed: ${b.task(2)}\n`);
  expect(r.code).toBe(0);
  expect(gone(b.task(2))).toBe(true);
  expect(has(b.ticket, BRANCH)).toBe(false);
}, 120_000);

it('risk:data-loss task clean keeps a file that is not disposable and the branch, and a second run finishes once the file is gone', async () => {
  const b = await opened();
  const first = await cleanLeaving(b, (folder) => writeFiles(folder, { 'left.txt': 'mine\n', 'node_modules/p/index.js': 'x\n' }));
  expect(first.err).toBe('');
  expect(first.out).toBe(kept(b, 'left.txt'));
  expect(first.code).toBe(1);
  expect(readFileSync(`${b.task(2)}/left.txt`, 'utf8')).toBe('mine\n');
  expect(gone(`${b.task(2)}/node_modules`)).toBe(true);
  expect(has(b.ticket, BRANCH)).toBe(true);

  // git no longer lists the folder, so the second run reads it at the task's path
  const again = await clean(b);
  expect(again.out).toBe(kept(b, 'left.txt'));
  expect(again.code).toBe(1);
  expect(has(b.ticket, BRANCH)).toBe(true);

  rmSync(`${b.task(2)}/left.txt`);
  const done = await clean(b);
  expect(done.err).toBe('');
  expect(done.out).toBe(`removed: ${b.task(2)}\n`);
  expect(done.code).toBe(0);
  expect(gone(b.task(2))).toBe(true);
  expect(has(b.ticket, BRANCH)).toBe(false);
}, 120_000);

it('risk:data-loss a second task clean never deletes a branch that has since gained a commit the ticket branch lacks', async () => {
  const b = await opened();
  expect((await cleanLeaving(b, (folder) => writeFiles(folder, { 'left.txt': 'mine\n' }))).code).toBe(1);
  const work = gitRun(b.ticket, 'commit-tree', 'HEAD^{tree}', '-p', 'HEAD', '-m', 'more').trim();
  gitRun(b.ticket, 'update-ref', BRANCH, work);
  rmSync(`${b.task(2)}/left.txt`);
  const r = await clean(b);
  expect(r.code).toBe(1);
  expect(r.out).toContain("task 2's branch holds commits the ticket branch lacks");
  expect(gitRun(b.ticket, 'rev-parse', BRANCH).trim()).toBe(work);
  expect(existsSync(b.task(2))).toBe(true);
}, 120_000);

it('risk:data-loss task clean keeps the folder git refuses to remove, names git\'s first line and deletes nothing', async () => {
  const b = await opened();
  writeFiles(b.task(2), { 'new.txt': 'unsaved\n', 'node_modules/p/index.js': 'x\n' });
  const r = await clean(b);
  expect(r.err).toBe('');
  expect(r.code).toBe(1);
  expect(r.out).toMatch(/^kept task 2 of T-1: git worktree remove failed: fatal: .*contains modified or untracked files.*\n$/);
  expect(readFileSync(`${b.task(2)}/new.txt`, 'utf8')).toBe('unsaved\n');
  expect(existsSync(`${b.task(2)}/node_modules/p/index.js`)).toBe(true);
  expect(has(b.ticket, BRANCH)).toBe(true);
}, 120_000);

it('risk:data-loss task clean sweeps only the names the repository lists as disposable', async () => {
  const b = await opened(CONFIG + 'disposable: [node_modules]\n');
  const r = await cleanLeaving(b, (folder) => writeFiles(folder, { 'dist/index.js': 'x\n' }));
  expect(r.out).toBe(kept(b, 'dist/index.js'));
  expect(r.code).toBe(1);
  expect(existsSync(`${b.task(2)}/dist/index.js`)).toBe(true);
  expect(has(b.ticket, BRANCH)).toBe(true);
}, 120_000);

it('risk:data-loss task clean removes a link git left as a link and never touches what it points to', async () => {
  const b = await opened();
  const outside = `${b.main}-outside`;
  writeFiles(outside, { 'keep.txt': 'keep\n', 'node_modules/p/index.js': 'x\n' });
  const r = await cleanLeaving(b, (folder) => link(outside, `${folder}/shared`));
  expect(r.err).toBe('');
  expect(r.out).toBe(`removed: ${b.task(2)}\n`);
  expect(gone(b.task(2))).toBe(true);
  expect(readFileSync(`${outside}/keep.txt`, 'utf8')).toBe('keep\n');
  expect(existsSync(`${outside}/node_modules/p/index.js`)).toBe(true);
}, 120_000);

it.skipIf(process.platform !== 'win32')('risk:data-loss task clean removes a node_modules junction and keeps the packages it points to', async () => {
  const b = await opened();
  writeFiles(`${b.ticket}-packages`, { 'p/index.js': 'x\n' });
  const r = await cleanLeaving(b, (folder) => {
    writeFiles(folder, { 'package.json': '{}\n' });
    rmSync(`${folder}/package.json`);
    symlinkSync(`${b.ticket}-packages`, `${folder}/node_modules`, 'junction');
  });
  expect(r.out).toBe(`removed: ${b.task(2)}\n`);
  expect(gone(b.task(2))).toBe(true);
  expect(readFileSync(`${b.ticket}-packages/p/index.js`, 'utf8')).toBe('x\n');
}, 120_000);

it('risk:data-loss task clean never follows a link that stands at the task folder itself', async () => {
  const b = await opened();
  expect((await cleanLeaving(b, (folder) => writeFiles(folder, { 'left.txt': 'mine\n' }))).code).toBe(1);
  const outside = `${b.main}-outside`;
  writeFiles(outside, { 'node_modules/p/index.js': 'x\n' });
  rmSync(b.task(2), { recursive: true });
  link(outside, b.task(2));
  const r = await clean(b);
  expect(r.out).toBe(kept(b, '.'));
  expect(r.code).toBe(1);
  expect(existsSync(`${outside}/node_modules/p/index.js`)).toBe(true);
  expect(has(b.ticket, BRANCH)).toBe(true);
}, 120_000);

it("risk:data-loss task clean never sweeps a folder that is another worktree's", async () => {
  const b = await opened();
  // the inner worktree lies under a disposable name and has lost its .git file, so only git's list says it is one
  const r = await cleanLeaving(b, (folder) => {
    gitRun(b.ticket, 'worktree', 'add', '-q', '-b', 'side', `${folder}/node_modules/inner`, 'HEAD');
    rmSync(`${folder}/node_modules/inner/.git`);
  });
  expect(r.out).toBe(kept(b, 'node_modules/inner'));
  expect(r.code).toBe(1);
  expect(existsSync(`${b.task(2)}/node_modules/inner/src/a.ts`)).toBe(true);
  expect(has(b.ticket, BRANCH)).toBe(true);
}, 120_000);

/** What a person keeps under names the repository calls disposable; no worktree of accord's ever stood here to make them spent. */
const MINE = { 'dist/notes.md': 'the only copy\n', 'node_modules/mine/x.js': 'x\n' };

/** A folder a person made at a task's path: their files, an empty folder and a link to a folder outside. Returns the check that all of it still stands. */
function handMade(b: Box, folder: string): () => void {
  const outside = `${b.main}-outside`;
  writeFiles(outside, { 'keep.txt': 'keep\n' });
  writeFiles(folder, MINE);
  mkdirSync(`${folder}/reports`);
  link(outside, `${folder}/shared`);
  return () => {
    for (const [path, text] of Object.entries(MINE)) expect(readFileSync(`${folder}/${path}`, 'utf8')).toBe(text);
    expect(existsSync(`${folder}/reports`)).toBe(true);
    expect(lstatSync(`${folder}/shared`).isSymbolicLink()).toBe(true);
    expect(readFileSync(`${outside}/keep.txt`, 'utf8')).toBe('keep\n');
  };
}

it('risk:data-loss task clean keeps a folder whole that git does not list and that has no task branch, on every run', async () => {
  const b = sandbox();
  const whole = handMade(b, b.task(3));
  for (let run = 1; run <= 2; run++) {
    const r = await clean(b, 3);
    expect(r.out, `run ${run}`).toBe(`kept task 3 of T-1: ${b.task(3)} is still on disk: dist/notes.md\n`);
    expect(r.code).toBe(1);
    whole();
  }
}, 120_000);

it('risk:data-loss task clean keeps a hand-made folder whole where only a prunable record is left, its task branch gone', async () => {
  const b = await opened();
  rmSync(b.task(2), { recursive: true });
  gitRun(b.ticket, 'update-ref', '-d', BRANCH);
  const whole = handMade(b, b.task(2));
  for (let run = 1; run <= 2; run++) {
    const r = await clean(b);
    expect(r.out, `run ${run}`).toContain(kept(b, 'dist/notes.md'));
    expect(r.out).not.toContain('removed:');
    expect(r.code).toBe(1);
    whole();
  }
}, 120_000);

it.each([
  ['git still lists its missing worktree as prunable', []],
  ['its record is pruned and only the branch is left', ['worktree', 'prune']],
])('risk:regression task clean sweeps the disposable content of a task whose branch exists, when %s', async (_state, then) => {
  const b = await opened();
  rmSync(b.task(2), { recursive: true });
  if (then.length > 0) gitRun(b.ticket, ...then);
  writeFiles(b.task(2), { 'node_modules/p/index.js': 'x\n' });
  const r = await clean(b);
  expect(r.out).toContain(`removed: ${b.task(2)}\n`);
  expect(r.code).toBe(0);
  expect(gone(b.task(2))).toBe(true);
  expect(has(b.ticket, BRANCH)).toBe(false);
}, 120_000);

it('risk:regression a left folder with no branch that holds only empty folders and a link is removed, and the link is not followed', async () => {
  const b = sandbox();
  const outside = `${b.main}-outside`;
  writeFiles(outside, { 'keep.txt': 'keep\n' });
  mkdirSync(`${b.task(2)}/reports`, { recursive: true });
  link(outside, `${b.task(2)}/node_modules`);
  const r = await clean(b);
  expect(r.out).toBe(`removed: ${b.task(2)}\n`);
  expect(gone(b.task(2))).toBe(true);
  expect(readFileSync(`${outside}/keep.txt`, 'utf8')).toBe('keep\n');
  expect((await clean(b, 4)).out).toBe('removed: nothing for task 4\n');
}, 120_000);
