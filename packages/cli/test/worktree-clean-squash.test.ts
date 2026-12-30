// Phase 08.9 D-07, split from worktree-clean.test.ts: a squash- or rebase-merged ticket branch is judged merged by `accord worktree clean` (ST-LN-96 t1-ac-5).
import { existsSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import * as limit from '../src/commands/fetch-limit.js';
import { spawnLog } from './helpers/git-spawns.js';
import { commitMsg, gitRun, mergeMsg, run, writeFiles } from './helpers/repo.js';
import { copy, doneTicket, has, lines, pushMain, ticketWorktree, useSandboxes, verifyStage, withAction, type Clone } from './helpers/worktree.js';

vi.mock('../src/load/proc.js', async (orig) => {
  const real = await orig<typeof import('../src/load/proc.js')>();
  return { ...real, processTable: vi.fn(real.processTable) };
});
vi.mock('../src/commands/fetch-limit.js', async (orig) => {
  const real = await orig<typeof import('../src/commands/fetch-limit.js')>();
  return { ...real, fetchLimitMs: vi.fn(real.fetchLimitMs), cleanBudgetMs: vi.fn(real.cleanBudgetMs) };
});
vi.mock('node:child_process', async (orig) => (await import('./helpers/git-spawns.js')).wrapChildProcess(await orig<typeof import('node:child_process')>()));

afterEach(() => {
  vi.mocked(limit.cleanBudgetMs).mockReset();
  spawnLog.on = false;
  spawnLog.after = undefined;
  spawnLog.fail = undefined;
  spawnLog.calls = [];
});

useSandboxes([
  {},
]);

/**
 * ST-LN-96 t1-ac-5: ticket `id` (a worktree made by ticketWorktree, its code file `<id>.txt` holding one line) is verified on its branch by a
 * teammate and merged into the remote main by `how`, the way a host's squash or rebase button does it; no merge commit, so the branch tip is never
 * an ancestor of main. The branch's last commit (the one after the verified commit) sets the code file to `code`, deletes it, and adds `bulk`
 * files; `update` has the branch merge the remote main before it is merged; `later` is a commit on main after the merge; `extra` is a commit on the branch after the merge that main lacks (`null` deletes a file). The local branch is then
 * brought to the origin tip, so both are judged at it.
 */
function mergedBy(c: Clone, id: string, how: 'squash' | 'rebase', o: { file?: string; code?: string | null; bulk?: number; later?: string; extra?: Record<string, string | null>; verified?: string; update?: boolean } = {}): { tip: string } {
  const other = c.otherClone();
  gitRun(other, 'fetch', '-q', 'origin');
  gitRun(other, 'switch', '-q', '--detach', `origin/t/${id}`);
  verifyStage(other, id);
  const v = gitRun(other, 'rev-parse', 'HEAD').trim();
  const files: Record<string, string> = { [`accord/tickets/${id}.md`]: doneTicket(id, o.verified ?? v) };
  const file = o.file ?? `${id}.txt`;
  if (typeof o.code === 'string') files[file] = o.code;
  for (let i = 0; i < (o.bulk ?? 0); i++) files[`bulk/f${i}.txt`] = `f${i}\n`;
  writeFiles(other, files);
  if (o.code === null) rmSync(`${other}/${file}`);
  let tip = commitMsg(other, 'verify: ' + id);
  if (o.update === true) tip = mergeMsg(other, 'origin/main', 'update from main');
  gitRun(other, 'push', '-q', 'origin', `${tip}:refs/heads/t/${id}`);
  gitRun(other, 'switch', '-q', 'main');
  if (how === 'squash') {
    gitRun(other, 'merge', '--squash', '-q', tip);
    commitMsg(other, 'merge ' + id);
  } else {
    // main moves first, so the replayed commits get new shas
    writeFiles(other, { 'elsewhere.txt': 'elsewhere\n' });
    commitMsg(other, 'elsewhere');
    gitRun(other, 'switch', '-q', '-c', 'replay', tip);
    gitRun(other, 'rebase', '-q', 'main');
    gitRun(other, 'switch', '-q', 'main');
    gitRun(other, 'merge', '--ff-only', '-q', 'replay');
  }
  if (o.later !== undefined) {
    writeFiles(other, { [file]: o.later });
    commitMsg(other, 'main edits ' + id);
  }
  gitRun(other, 'push', '-q', 'origin', 'main');
  c.git('fetch', '-q', 'origin');
  gitRun(c.sibling(id), 'merge', '--ff-only', '-q', `origin/t/${id}`);
  if (o.extra !== undefined) {
    for (const [path, text] of Object.entries(o.extra)) {
      if (text === null) rmSync(`${c.sibling(id)}/${path}`);
      else writeFiles(c.sibling(id), { [path]: text });
    }
    gitRun(c.sibling(id), 'add', '-A');
    commitMsg(c.sibling(id), 'after the merge');
    gitRun(c.sibling(id), 'push', '-q', 'origin', `t/${id}`);
  }
  return { tip: gitRun(c.sibling(id), 'rev-parse', 'HEAD').trim() };
}

for (const how of ['squash', 'rebase'] as const) {
  it(`risk:data-loss worktree clean treats a ${how}-merged branch as merged, even after main edits its files (ST-LN-96 t1-ac-5)`, async () => {
    for (const later of [undefined, 'ST-9 later\n']) {
      const c = copy();
      ticketWorktree(c, 'ST-9');
      const { tip } = mergedBy(c, 'ST-9', how, { code: 'ST-9 fixed\n', later });
      const r = await run(['worktree', 'clean'], c.root, {});
      expect(r.code).toBe(0);
      expect(lines(r.out), `${how}, main edited after: ${later !== undefined}`).toEqual([withAction(`removed ${c.sibling('ST-9')}`), withAction(`deleted t/ST-9 (was ${tip})`), withAction(`deleted origin/t/ST-9 (was ${tip})`)]);
      expect(has(c.root, 'refs/heads/t/ST-9')).toBe(false);
      expect(has(c.remote, 'refs/heads/t/ST-9')).toBe(false);
    }
  }, 120_000);

  it(`risk:data-loss worktree clean keeps a ${how}-merged branch with content main lacks (ST-LN-96 t1-ac-5)`, async () => {
    const reason = withAction('kept t/ST-9: merging it into origin/main conflicts');
    // one more commit after the merge that adds a file main lacks
    const plain = copy();
    ticketWorktree(plain, 'ST-9');
    mergedBy(plain, 'ST-9', how, { code: 'ST-9 fixed\n', extra: { 'extra.txt': 'extra\n' } });
    expect(lines((await run(['worktree', 'clean'], plain.root, {})).out)).toEqual([withAction('kept t/ST-9: it has commits after its verified commit')]);
    // the extra commit conflicts with a later edit on main, and main never held its blob
    const edited = copy();
    ticketWorktree(edited, 'ST-9');
    const { tip } = mergedBy(edited, 'ST-9', how, { code: 'ST-9 fixed\n', later: 'ST-9 later\n', extra: { 'ST-9.txt': 'ST-9 extra\n' } });
    expect(lines((await run(['worktree', 'clean'], edited.root, {})).out)).toEqual([reason]);
    expect(edited.git('rev-parse', 'refs/heads/t/ST-9').trim()).toBe(tip);
    expect(existsSync(edited.sibling('ST-9'))).toBe(true);
    // the branch's own change deleted a file that main has again, edited
    const deleted = copy();
    pushMain(deleted, 'shared.txt', 'shared\n');
    deleted.git('fetch', '-q', 'origin');
    ticketWorktree(deleted, 'ST-9');
    mergedBy(deleted, 'ST-9', how, { file: 'shared.txt', code: null, later: 'shared later\n' });
    expect(lines((await run(['worktree', 'clean'], deleted.root, {})).out)).toEqual([reason]);
    expect(has(deleted.remote, 'refs/heads/t/ST-9')).toBe(true);
    // more than 200 changed paths are never looked up
    const bulk = copy();
    ticketWorktree(bulk, 'ST-9');
    mergedBy(bulk, 'ST-9', how, { code: 'ST-9 fixed\n', later: 'ST-9 later\n', bulk: 201 });
    expect(lines((await run(['worktree', 'clean'], bulk.root, {})).out)).toEqual([reason]);
    expect(has(bulk.root, 'refs/heads/t/ST-9')).toBe(true);
  }, 180_000);
}


/**
 * A finished ticket whose branch puts its file back: main holds `A`, then `B`, then the branch leaves; the ticket is verified and squash-merged; one
 * more commit on the branch sets the file back to `A`, which main lacks; main writes `C` to the same file, so merging the branch conflicts.
 * `mergedMain` has the branch merge main once before the ticket is merged.
 */
function putsBack(mergedMain: boolean): { c: Clone; tip: string } {
  const c = copy();
  pushMain(c, 'ST-9.txt', 'A\n');
  pushMain(c, 'ST-9.txt', 'B\n');
  c.git('fetch', '-q', 'origin');
  ticketWorktree(c, 'ST-9');
  if (mergedMain) {
    pushMain(c, 'other.txt', 'other\n');
    c.git('fetch', '-q', 'origin');
    mergeMsg(c.sibling('ST-9'), 'origin/main', 'merge main into t/ST-9');
    gitRun(c.sibling('ST-9'), 'push', '-q', 'origin', 't/ST-9');
  }
  const { tip } = mergedBy(c, 'ST-9', 'squash', { code: 'ST-9 fixed\n', later: 'C\n', extra: { 'ST-9.txt': 'A\n' } });
  return { c, tip };
}

for (const mergedMain of [false, true]) {
  it(`risk:data-loss worktree clean keeps a branch that puts back text main held only before it left${mergedMain ? ', also after the branch merged main once' : ''}`, async () => {
    const { c, tip } = putsBack(mergedMain);
    const r = await run(['worktree', 'clean'], c.root, {});
    expect(r.code).toBe(0);
    expect(lines(r.out)).toEqual([withAction('kept t/ST-9: merging it into origin/main conflicts')]);
    expect(c.git('rev-parse', 'refs/heads/t/ST-9').trim()).toBe(tip);
    expect(gitRun(c.remote, 'rev-parse', 'refs/heads/t/ST-9').trim()).toBe(tip);
    expect(existsSync(c.sibling('ST-9'))).toBe(true);
  }, 120_000);
}

/** A clone whose main holds `shared.txt`, fetched. */
function withShared(): Clone {
  const c = copy();
  pushMain(c, 'shared.txt', 'shared\n');
  c.git('fetch', '-q', 'origin');
  return c;
}

/** A commit of main the branch has not merged, made before the branch is merged; its sha. */
function olderMain(c: Clone): string {
  pushMain(c, 'm.txt', 'm\n');
  c.git('fetch', '-q', 'origin');
  return c.git('rev-parse', 'origin/main').trim();
}

/** Ticket ST-9 is finished, its branch is merged by `how`, and `extra` is a commit on the branch after that, pushed. */
function ticketTakesBack(how: 'squash' | 'rebase', extra: Record<string, string | null>, mergeOlder = false): { c: Clone; tip: string } {
  const c = withShared();
  ticketWorktree(c, 'ST-9');
  const older = mergeOlder ? olderMain(c) : undefined;
  let { tip } = mergedBy(c, 'ST-9', how, { file: 'shared.txt', code: 'shared changed\n', extra });
  if (older !== undefined) {
    mergeMsg(c.sibling('ST-9'), older, 'merge an older main');
    gitRun(c.sibling('ST-9'), 'push', '-q', 'origin', 't/ST-9');
    tip = gitRun(c.sibling('ST-9'), 'rev-parse', 'HEAD').trim();
  }
  return { c, tip };
}

/** The clean keeps ST-9: the worktree, the branch here and the branch on origin stay at `tip`. */
async function ticketStays(c: Clone, tip: string) {
  const r = await run(['worktree', 'clean'], c.root, {});
  expect(r.code).toBe(0);
  expect(lines(r.out)).toEqual([withAction('kept t/ST-9: it has commits after its verified commit')]);
  expect(c.git('rev-parse', 'refs/heads/t/ST-9').trim()).toBe(tip);
  expect(gitRun(c.remote, 'rev-parse', 'refs/heads/t/ST-9').trim()).toBe(tip);
  expect(existsSync(c.sibling('ST-9'))).toBe(true);
}

/** A local `backlog/x` branch of two commits, merged into the remote main by `how`, then one more commit that puts `shared.txt` back. */
function backlogTakesBack(how: 'squash' | 'rebase', mergeOlder = false): { c: Clone; tip: string } {
  const c = withShared();
  c.git('switch', '-q', '-c', 'backlog/x', 'origin/main');
  writeFiles(c.root, { 'shared.txt': 'shared changed\n' });
  commitMsg(c.root, 'backlog: change');
  writeFiles(c.root, { 'x.txt': 'x\n' });
  const merged = commitMsg(c.root, 'backlog: add');
  c.git('push', '-q', 'origin', 'backlog/x');
  c.git('switch', '-q', 'main');
  const older = mergeOlder ? olderMain(c) : undefined;
  const o = c.otherClone();
  gitRun(o, 'fetch', '-q', 'origin');
  if (how === 'squash') {
    gitRun(o, 'merge', '--squash', '-q', merged);
    commitMsg(o, 'merge backlog/x');
  } else {
    writeFiles(o, { 'elsewhere.txt': 'elsewhere\n' });
    commitMsg(o, 'elsewhere');
    gitRun(o, 'switch', '-q', '-c', 'replay', merged);
    gitRun(o, 'rebase', '-q', 'main');
    gitRun(o, 'switch', '-q', 'main');
    gitRun(o, 'merge', '--ff-only', '-q', 'replay');
  }
  gitRun(o, 'push', '-q', 'origin', 'main');
  c.git('fetch', '-q', 'origin');
  c.git('switch', '-q', 'backlog/x');
  writeFiles(c.root, { 'shared.txt': 'shared\n' });
  commitMsg(c.root, 'put back');
  if (older !== undefined) mergeMsg(c.root, older, 'merge an older main');
  const tip = c.git('rev-parse', 'HEAD').trim();
  c.git('switch', '-q', 'main');
  return { c, tip };
}

async function backlogStays(c: Clone, tip: string) {
  const r = await run(['worktree', 'clean'], c.root, {});
  expect(r.code).toBe(0);
  expect(lines(r.out)).toEqual([withAction('kept backlog/x: it has commits origin/main lacks')]);
  expect(c.git('rev-parse', 'refs/heads/backlog/x').trim()).toBe(tip);
}

for (const how of ['squash', 'rebase'] as const) {
  it(`risk:data-loss worktree clean keeps a ${how}-merged ticket branch that then puts a merged file back`, async () => {
    const { c, tip } = ticketTakesBack(how, { 'shared.txt': 'shared\n' });
    await ticketStays(c, tip);
  }, 180_000);

  it(`risk:data-loss worktree clean keeps a ${how}-merged backlog branch that then puts a merged file back`, async () => {
    const { c, tip } = backlogTakesBack(how);
    await backlogStays(c, tip);
  }, 180_000);
}

it('risk:data-loss worktree clean keeps a ticket branch that puts a merged file back and then merges an older commit of main', async () => {
  const { c, tip } = ticketTakesBack('squash', { 'shared.txt': 'shared\n' }, true);
  await ticketStays(c, tip);
}, 180_000);

it('risk:data-loss worktree clean keeps a backlog branch that puts a merged file back and then merges an older commit of main', async () => {
  const { c, tip } = backlogTakesBack('squash', true);
  await backlogStays(c, tip);
}, 180_000);

/** Twenty lines, `l1` to `l20`, with the lines of `changed` replaced. */
const twenty = (changed: Record<number, string> = {}) => Array.from({ length: 20 }, (_, i) => (changed[i + 1] ?? `l${i + 1}`) + '\n').join('');

/**
 * A ticket branch squash merged twice: line 1 of `shared.txt` first, line 8 with the finished ticket. The branch then takes line 8 back, which nobody
 * merges, and main edits line 1, so merging the branch conflicts and the file it holds is the very one the first squash brought.
 * Without `verified` the ticket names a commit no clone holds, so the whole branch is judged by the merge proofs.
 */
function wentBack(verified: boolean): { c: Clone; tip: string } {
  const c = copy();
  pushMain(c, 'shared.txt', twenty());
  c.git('fetch', '-q', 'origin');
  ticketWorktree(c, 'ST-9');
  const branch = c.sibling('ST-9');
  const commit = (text: string, message: string) => {
    writeFiles(branch, { 'shared.txt': text });
    commitMsg(branch, message);
    gitRun(branch, 'push', '-q', 'origin', 't/ST-9');
  };
  commit(twenty({ 1: 'A' }), 'line 1');
  const first = c.otherClone();
  gitRun(first, 'fetch', '-q', 'origin');
  gitRun(first, 'merge', '--squash', '-q', 'origin/t/ST-9');
  commitMsg(first, 'merge the first part');
  gitRun(first, 'push', '-q', 'origin', 'main');
  commit(twenty({ 1: 'A', 8: 'B' }), 'line 8');
  const { tip } = mergedBy(c, 'ST-9', 'squash', {
    file: 'shared.txt',
    later: twenty({ 1: 'M', 8: 'B' }),
    extra: { 'shared.txt': twenty({ 1: 'A' }) },
    ...(verified ? {} : { verified: '0'.repeat(40) }),
  });
  return { c, tip };
}

for (const verified of [false, true]) {
  it(`risk:data-loss worktree clean keeps a twice squash-merged branch that went back, where the merge conflicts, ${verified ? 'with' : 'without'} a verified commit`, async () => {
    const { c, tip } = wentBack(verified);
    const r = await run(['worktree', 'clean'], c.root, {});
    expect(r.code).toBe(0);
    expect(lines(r.out)).toEqual([withAction('kept t/ST-9: merging it into origin/main conflicts')]);
    expect(c.git('rev-parse', 'refs/heads/t/ST-9').trim()).toBe(tip);
    expect(gitRun(c.remote, 'rev-parse', 'refs/heads/t/ST-9').trim()).toBe(tip);
    expect(existsSync(c.sibling('ST-9'))).toBe(true);
  }, 180_000);
}

it('risk:data-loss worktree clean keeps a branch that deleted a file after its verified commit when main holds it under another name', async () => {
  const c = copy();
  ticketWorktree(c, 'ST-9');
  const { tip } = mergedBy(c, 'ST-9', 'squash', { extra: { 'ST-9.txt': null } });
  // neither side has the old path: only the deletion, made after the verified commit, is left to see
  const main = c.otherClone();
  gitRun(main, 'mv', 'ST-9.txt', 'moved.txt');
  commitMsg(main, 'main renames ST-9.txt');
  gitRun(main, 'push', '-q', 'origin', 'main');
  await ticketStays(c, tip);
}, 120_000);

it('risk:regression worktree clean asks no merge of a branch whose commits after its verified commit remove no path', async () => {
  const c = copy();
  ticketWorktree(c, 'ST-9');
  // the one commit after the verified commit writes the ticket's record
  const { tip } = mergedBy(c, 'ST-9', 'squash');
  spawnLog.on = true;
  const r = await run(['worktree', 'clean'], c.root, {});
  spawnLog.on = false;
  expect(lines(r.out)).toEqual([withAction(`removed ${c.sibling('ST-9')}`), withAction(`deleted t/ST-9 (was ${tip})`), withAction(`deleted origin/t/ST-9 (was ${tip})`)]);
  expect(spawnLog.calls.some((args) => args.includes('diff'))).toBe(true);
  expect(spawnLog.calls.filter((args) => args.includes('merge-tree'))).toEqual([]);
}, 120_000);

it('risk:regression worktree clean cleans a branch that added and deleted a scratch file after its verified commit', async () => {
  const c = copy();
  ticketWorktree(c, 'ST-9');
  mergedBy(c, 'ST-9', 'squash', { extra: { 'scratch.txt': 'scratch\n' } });
  const branch = c.sibling('ST-9');
  rmSync(`${branch}/scratch.txt`);
  const tip = commitMsg(branch, 'drop the scratch file');
  gitRun(branch, 'push', '-q', 'origin', 't/ST-9');
  pushMain(c, 'other.txt', 'other\n');
  const r = await run(['worktree', 'clean'], c.root, {});
  expect(r.code).toBe(0);
  expect(lines(r.out)).toEqual([withAction(`removed ${branch}`), withAction(`deleted t/ST-9 (was ${tip})`), withAction(`deleted origin/t/ST-9 (was ${tip})`)]);
  expect(has(c.remote, 'refs/heads/t/ST-9')).toBe(false);
}, 120_000);

/**
 * A ticket branch changes line 2 and then line 9 of `shared.txt`; main cherry-picks the second commit and squash merges the ticket; the branch then
 * takes the first change back, which nobody merges, and main edits the lines beside both. The file the branch holds is the one the cherry-pick brought,
 * before that last commit. Without `verified` the ticket names a commit no clone holds.
 */
function revertedAfterPick(verified: boolean): { c: Clone; tip: string } {
  const c = copy();
  pushMain(c, 'shared.txt', twenty());
  c.git('fetch', '-q', 'origin');
  ticketWorktree(c, 'ST-9');
  const branch = c.sibling('ST-9');
  const commit = (text: string, message: string, when?: Date) => {
    writeFiles(branch, { 'shared.txt': text });
    const sha = commitMsg(branch, message, when);
    gitRun(branch, 'push', '-q', 'origin', 't/ST-9');
    return sha;
  };
  commit(twenty({ 2: 'A' }), 'line 2');
  const second = commit(twenty({ 2: 'A', 9: 'B' }), 'line 9');
  const main = c.otherClone();
  gitRun(main, 'fetch', '-q', 'origin');
  gitRun(main, '-c', 'user.email=fixture@example.invalid', '-c', 'user.name=fixture', 'cherry-pick', second);
  gitRun(main, 'push', '-q', 'origin', 'main');
  mergedBy(c, 'ST-9', 'squash', { file: 'shared.txt', later: twenty({ 2: 'A', 3: 'M', 9: 'B', 10: 'N' }), ...(verified ? {} : { verified: '0'.repeat(40) }) });
  // a minute after everything above: the clean reads dates, and one second can hold several commits
  const tip = commit(twenty({ 9: 'B' }), 'take line 2 back', new Date(Date.now() + 60_000));
  return { c, tip };
}

for (const verified of [false, true]) {
  it(`risk:data-loss worktree clean keeps work made after the merge whose file main had before it, ${verified ? 'with' : 'without'} a verified commit`, async () => {
    const { c, tip } = revertedAfterPick(verified);
    const r = await run(['worktree', 'clean'], c.root, {});
    expect(r.code).toBe(0);
    expect(lines(r.out)).toEqual([withAction('kept t/ST-9: merging it into origin/main conflicts')]);
    expect(c.git('rev-parse', 'refs/heads/t/ST-9').trim()).toBe(tip);
    expect(gitRun(c.remote, 'rev-parse', 'refs/heads/t/ST-9').trim()).toBe(tip);
    expect(existsSync(c.sibling('ST-9'))).toBe(true);
  }, 180_000);
}

it('risk:data-loss worktree clean keeps a branch in a shallow clone, where the commits since its verified commit may not be read whole', async () => {
  const c = copy();
  ticketWorktree(c, 'ST-9');
  const { tip } = mergedBy(c, 'ST-9', 'squash');
  // git is told the history is cut at its first commit, which has no parent to lose: nothing changes but that the clone is shallow
  writeFileSync(join(c.root, '.git', 'shallow'), c.git('rev-list', '--max-parents=0', 'origin/main'));
  expect(c.git('rev-parse', '--is-shallow-repository').trim()).toBe('true');
  await ticketStays(c, tip);
}, 120_000);

it('risk:data-loss worktree clean keeps work made after the merge when a later commit of main changed only the mode of the file', async () => {
  const c = copy();
  pushMain(c, 'shared.txt', twenty());
  c.git('fetch', '-q', 'origin');
  ticketWorktree(c, 'ST-9');
  const branch = c.sibling('ST-9');
  const commit = (text: string, message: string, when?: Date) => {
    writeFiles(branch, { 'shared.txt': text });
    const sha = commitMsg(branch, message, when);
    gitRun(branch, 'push', '-q', 'origin', 't/ST-9');
    return sha;
  };
  commit(twenty({ 2: 'A' }), 'line 2');
  const second = commit(twenty({ 2: 'A', 9: 'B' }), 'line 9');
  const main = c.otherClone();
  gitRun(main, 'fetch', '-q', 'origin');
  gitRun(main, '-c', 'user.email=fixture@example.invalid', '-c', 'user.name=fixture', 'cherry-pick', second);
  // the mode is the one the index holds, on Linux too; the date is ten minutes on, after the branch's take-back below
  gitRun(main, 'config', 'core.filemode', 'false');
  gitRun(main, 'update-index', '--chmod=+x', 'shared.txt');
  commitMsg(main, 'main makes shared.txt executable', new Date(Date.now() + 600_000));
  gitRun(main, 'push', '-q', 'origin', 'main');
  mergedBy(c, 'ST-9', 'squash', { file: 'shared.txt', later: twenty({ 2: 'A', 3: 'M', 9: 'B', 10: 'N' }) });
  // a minute after everything above, and before the change of mode: the clean reads dates, and one second can hold several commits
  const tip = commit(twenty({ 9: 'B' }), 'take line 2 back', new Date(Date.now() + 60_000));
  const r = await run(['worktree', 'clean'], c.root, {});
  expect(r.code).toBe(0);
  expect(lines(r.out)).toEqual([withAction('kept t/ST-9: merging it into origin/main conflicts')]);
  expect(c.git('rev-parse', 'refs/heads/t/ST-9').trim()).toBe(tip);
  expect(gitRun(c.remote, 'rev-parse', 'refs/heads/t/ST-9').trim()).toBe(tip);
  expect(existsSync(c.sibling('ST-9'))).toBe(true);
}, 180_000);

for (const how of ['removed', 'renamed'] as const) {
  it(`risk:regression worktree clean cleans a branch that ${how} a file before its verified commit and then updated from main`, async () => {
    const c = copy();
    pushMain(c, 'shared.txt', twenty());
    pushMain(c, 'gone.txt', 'gone\n');
    c.git('fetch', '-q', 'origin');
    ticketWorktree(c, 'ST-9');
    const branch = c.sibling('ST-9');
    writeFiles(branch, { 'shared.txt': twenty({ 4: 'A' }) });
    if (how === 'renamed') gitRun(branch, 'mv', 'gone.txt', 'moved.txt');
    else rmSync(`${branch}/gone.txt`);
    commitMsg(branch, 'the work');
    gitRun(branch, 'push', '-q', 'origin', 't/ST-9');
    pushMain(c, 'other.txt', 'other\n');
    const { tip } = mergedBy(c, 'ST-9', 'squash', { file: 'shared.txt', later: twenty({ 4: 'M' }), update: true });
    const r = await run(['worktree', 'clean'], c.root, {});
    expect(r.code).toBe(0);
    expect(lines(r.out)).toEqual([withAction(`removed ${branch}`), withAction(`deleted t/ST-9 (was ${tip})`), withAction(`deleted origin/t/ST-9 (was ${tip})`)]);
    expect(has(c.remote, 'refs/heads/t/ST-9')).toBe(false);
  }, 180_000);
}

it('risk:data-loss worktree clean keeps a branch whose update left out a file of main that main then renamed', async () => {
  const c = copy();
  ticketWorktree(c, 'ST-9');
  const branch = c.sibling('ST-9');
  mergedBy(c, 'ST-9', 'squash');
  pushMain(c, 'theirs.txt', 'theirs\n');
  pushMain(c, 'other.txt', 'other\n');
  c.git('fetch', '-q', 'origin');
  // the merge leaves the file of main out: nobody has merged that
  gitRun(branch, '-c', 'user.email=fixture@example.invalid', '-c', 'user.name=fixture', 'merge', '-q', '--no-ff', '--no-commit', 'origin/main');
  gitRun(branch, 'rm', '-q', '-f', 'theirs.txt');
  const tip = commitMsg(branch, 'update without theirs.txt');
  gitRun(branch, 'push', '-q', 'origin', 't/ST-9');
  const main = c.otherClone();
  gitRun(main, 'mv', 'theirs.txt', 'renamed.txt');
  commitMsg(main, 'main renames theirs.txt');
  gitRun(main, 'push', '-q', 'origin', 'main');
  const r = await run(['worktree', 'clean'], c.root, {});
  expect(r.code).toBe(0);
  expect(lines(r.out)).toEqual([withAction('kept t/ST-9: merging it into origin/main conflicts')]);
  expect(c.git('rev-parse', 'refs/heads/t/ST-9').trim()).toBe(tip);
  expect(gitRun(c.remote, 'rev-parse', 'refs/heads/t/ST-9').trim()).toBe(tip);
}, 180_000);

/**
 * A committed `.gitattributes` gives `log` to git's `attribute` merge. A finished ticket is merged by a squash; the branch then takes the line `A`
 * back, which nobody merges, and main adds a line beside it. git's own merge keeps main's text, so it finds nothing to add.
 */
function takesLineBack(attribute: 'union' | 'ours', verified: boolean): { c: Clone; tip: string } {
  const c = copy();
  pushMain(c, '.gitattributes', `log merge=${attribute}\n`);
  pushMain(c, 'log', 'top\nA\n');
  c.git('config', 'merge.ours.driver', 'true');
  c.git('fetch', '-q', 'origin');
  // the checkout the clean runs in holds the attribute file, as a team's main checkout does
  c.git('merge', '-q', '--ff-only', 'origin/main');
  ticketWorktree(c, 'ST-9');
  const { tip } = mergedBy(c, 'ST-9', 'squash', { extra: { log: 'top\n' }, ...(verified ? {} : { verified: '0'.repeat(40) }) });
  pushMain(c, 'log', 'top\nA\nB\n');
  return { c, tip };
}

for (const [attribute, verified] of [['union', true], ['union', false], ['ours', true]] as const) {
  it(`risk:data-loss worktree clean keeps a line taken back in a merge=${attribute} file, ${verified ? 'with' : 'without'} a verified commit`, async () => {
    const { c, tip } = takesLineBack(attribute, verified);
    const r = await run(['worktree', 'clean'], c.root, {});
    expect(r.code).toBe(0);
    expect(lines(r.out)).toEqual([withAction('kept t/ST-9: merging it into origin/main conflicts')]);
    expect(c.git('rev-parse', 'refs/heads/t/ST-9').trim()).toBe(tip);
    expect(gitRun(c.remote, 'rev-parse', 'refs/heads/t/ST-9').trim()).toBe(tip);
    expect(existsSync(c.sibling('ST-9'))).toBe(true);
  }, 180_000);
}

for (const update of [false, true]) {
  it(`risk:regression worktree clean cleans a merge=union branch whose file main holds as the branch left it${update ? ', after an update from main' : ''}`, async () => {
    const c = copy();
    pushMain(c, '.gitattributes', 'log merge=union\n');
    pushMain(c, 'log', 'top\n');
    c.git('fetch', '-q', 'origin');
    c.git('merge', '-q', '--ff-only', 'origin/main');
    ticketWorktree(c, 'ST-9');
    const branch = c.sibling('ST-9');
    writeFiles(branch, { log: 'top\nmine\n' });
    commitMsg(branch, 'an entry');
    gitRun(branch, 'push', '-q', 'origin', 't/ST-9');
    if (update) pushMain(c, 'log', 'top\ntheirs\n');
    // no verified commit any clone holds, so the whole branch is judged by the merge proofs
    const { tip } = mergedBy(c, 'ST-9', 'squash', { verified: '0'.repeat(40), update });
    const r = await run(['worktree', 'clean'], c.root, {});
    expect(r.code).toBe(0);
    expect(lines(r.out)).toEqual([withAction(`removed ${branch}`), withAction(`deleted t/ST-9 (was ${tip})`), withAction(`deleted origin/t/ST-9 (was ${tip})`)]);
    expect(has(c.remote, 'refs/heads/t/ST-9')).toBe(false);
  }, 180_000);
}
