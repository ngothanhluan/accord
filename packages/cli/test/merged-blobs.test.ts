// `blobsOnRef` decides, for a squash or rebase merge, whether `accord worktree clean` may delete a branch here and on origin. Each case below is one
// history, made with real git in a temporary repository with no remote and no accord files, and asks the function directly: `true` means the branch
// is deleted, `false` means it is kept. git 2.39, the oldest one accord supports, runs this file too.
//
// Two answers are wrong about the work and accepted on purpose:
// - "squash onto a release line whose file changed again before main merged it: not merged" keeps the branch although the work was merged.
// - "main's own edit brings the same content after the branch left: merged" deletes the branch although none of its commits reached main: git holds
//   the trees of a squash and nothing tells the two apart. The branch's content is in main's history after the branch left.
// A third history is kept although merged: a branch that had merged a side branch which main took only after it had squashed the branch.
import { afterEach, expect, it, vi } from 'vitest';
import { blobsOnRef } from '../src/load/merged-state.js';
import { spawnLog } from './helpers/git-spawns.js';
import { cleanup, commitMsg, gitRun, makeEmptyRepo, writeFiles } from './helpers/repo.js';

vi.mock('node:child_process', async (orig) => (await import('./helpers/git-spawns.js')).wrapChildProcess(await orig<typeof import('node:child_process')>()));
vi.setConfig({ testTimeout: 60_000 });

const made: string[] = [];
afterEach(() => {
  spawnLog.on = false;
  spawnLog.fail = undefined;
  spawnLog.calls = [];
  vi.unstubAllEnvs();
  for (const dir of made.splice(0)) cleanup(dir);
});

/** An empty repository on `main`. Every commit has its own message, since two commits with one tree, parent, message and second get one name. */
function history() {
  const dir = makeEmptyRepo();
  made.push(dir);
  gitRun(dir, 'symbolic-ref', 'HEAD', 'refs/heads/main');
  for (const [key, value] of [['user.email', 'fixture@example.invalid'], ['user.name', 'fixture'], ['commit.gpgsign', 'false'], ['core.autocrlf', 'false']]) {
    gitRun(dir, 'config', key, value);
  }
  let clock = 1_600_000_000;
  let messages = 0;
  /** Sets both dates of the next commit: a minute after the last one, or `at`. */
  const dated = (at = (clock += 60)) => {
    vi.stubEnv('GIT_AUTHOR_DATE', `@${at} +0000`);
    vi.stubEnv('GIT_COMMITTER_DATE', `@${at} +0000`);
  };
  const git = (...args: string[]) => {
    dated();
    return gitRun(dir, ...args);
  };
  const commit = (files: Record<string, string>, at?: number) => {
    dated(at);
    writeFiles(dir, files);
    return commitMsg(dir, `commit ${++messages}`);
  };
  const tipOf = (branch: string) => gitRun(dir, 'rev-parse', branch).trim();
  return {
    dir,
    git,
    commit,
    tipOf,
    /** A new branch from where the checkout stands, or from `from`, and switched to. */
    branch: (name: string, from = 'HEAD') => git('switch', '-q', '-c', name, from),
    on: (name: string) => git('switch', '-q', name),
    merge: (ref: string, ...flags: string[]) => git('merge', '-q', '--no-ff', ...flags, '-m', `merge ${++messages}`, ref),
    squash: (ref: string, at?: number) => {
      git('merge', '--squash', '-q', ref);
      dated(at);
      return commitMsg(dir, `squash ${++messages}`);
    },
    /** The answer for branch `t`. A branch with no change of its own would be answered `true` without a lookup, so the history must give it one. */
    merged: () => {
      const tip = tipOf('t');
      expect(gitRun(dir, 'diff', '--name-only', gitRun(dir, 'merge-base', 'main', tip).trim(), tip), 'the branch changed something').not.toBe('');
      return blobsOnRef(dir, tip, 'main');
    },
  };
}

/** `main` holds `A`, then `B` in `f`, and branch `t` is checked out where `main` stands. */
function left() {
  const h = history();
  h.commit({ f: 'A\n' });
  h.commit({ f: 'B\n' });
  h.branch('t');
  return h;
}

/** As `left`, and `t` sets `f` to `X`, content `main` never held. */
function worked() {
  const h = left();
  h.commit({ f: 'X\n' });
  h.on('main');
  return h;
}

/** As `left`, and `t` puts `f` back to `A`, which `main` held before the branch left. */
function putBack() {
  const h = left();
  h.commit({ f: 'A\n' });
  h.on('main');
  return h;
}

it('risk:data-loss a branch that puts old content back: not merged', () => {
  const h = putBack();
  h.commit({ f: 'C\n' });
  expect(h.merged()).toBe(false);
});

it('risk:data-loss the same after the branch merged main: not merged', () => {
  const h = putBack();
  h.commit({ other: 'other\n' });
  h.on('t');
  h.merge('main');
  h.on('main');
  h.commit({ f: 'C\n' });
  expect(h.merged()).toBe(false);
});

it('risk:data-loss the same on a branch far behind main: not merged', () => {
  const h = putBack();
  for (let i = 0; i < 12; i++) h.commit({ [`later-${i}`]: `${i}\n` });
  h.commit({ f: 'C\n' });
  expect(h.merged()).toBe(false);
});

it('risk:data-loss the same after the branch was rebased onto a newer main: not merged', () => {
  const h = putBack();
  h.commit({ other: 'other\n' });
  h.on('t');
  h.git('rebase', '-q', 'main');
  h.on('main');
  h.commit({ f: 'C\n' });
  expect(h.merged()).toBe(false);
});

it('risk:data-loss an old side branch that removed the content and was merged later: not merged', () => {
  const h = history();
  h.commit({ f: 'A\n' });
  h.branch('old');
  h.commit({ f: 'Y\n' });
  h.on('main');
  h.commit({ f: 'B\n' });
  h.branch('t');
  h.commit({ f: 'A\n' });
  h.on('main');
  h.merge('old', '-X', 'ours');
  h.commit({ f: 'C\n' });
  expect(h.merged()).toBe(false);
});

it('risk:data-loss a side commit that held the content and lost in the merge: not merged', () => {
  const h = worked();
  h.branch('side');
  h.commit({ f: 'X\n' });
  h.on('main');
  h.commit({ f: 'D\n' });
  h.merge('side', '-X', 'ours');
  expect(h.merged()).toBe(false);
});

it('risk:data-loss a merge on main’s own line that only takes the content away: not merged', () => {
  const h = history();
  h.commit({ f: 'A\n' });
  h.branch('line');
  h.on('main');
  h.commit({ f: 'B\n' });
  h.branch('t');
  h.commit({ f: 'A\n' });
  // the line still holds A; its merge of main brings B, and main then takes the line as its own
  h.on('line');
  h.merge('main');
  h.on('main');
  h.git('merge', '-q', '--ff-only', 'line');
  h.commit({ f: 'C\n' });
  expect(h.merged()).toBe(false);
});

it('risk:data-loss a line that merged main before the branch left and later became main’s own line: not merged', () => {
  const h = history();
  h.commit({ f: 'seed\n' });
  h.branch('line');
  h.on('main');
  h.commit({ f: 'A\n' });
  h.on('line');
  h.commit({ other: 'line\n' });
  h.merge('main');
  h.on('main');
  h.commit({ f: 'B\n' });
  h.branch('t');
  h.commit({ f: 'A\n' });
  // main now takes the line: the line's first merge, which brought A in, is on main's first-parent line although it is older than the branch
  h.on('line');
  h.merge('main');
  h.on('main');
  h.git('merge', '-q', '--ff-only', 'line');
  h.commit({ f: 'C\n' });
  expect(h.merged()).toBe(false);
});

it('risk:data-loss content that only another file name held, with log.follow set by the user: not merged', () => {
  const lines = (last: string) => `one\ntwo\nthree\nfour\n${last}\n`;
  const h = history();
  h.git('config', 'log.follow', 'true');
  h.commit({ old: 'seed\n' });
  h.branch('t');
  h.commit({ new: lines('X') });
  h.on('main');
  h.commit({ old: lines('X') });
  h.commit({ old: lines('Y') });
  h.git('mv', 'old', 'new');
  h.commit({});
  expect(h.merged()).toBe(false);
});

it('risk:regression a squash that main then edited: merged', () => {
  const h = worked();
  h.squash('t');
  h.commit({ f: 'C\n' });
  expect(h.merged()).toBe(true);
});

it('risk:regression a rebase merge that main then edited: merged', () => {
  const h = worked();
  h.commit({ other: 'other\n' });
  h.branch('replay', 't');
  h.git('rebase', '-q', 'main');
  h.on('main');
  h.git('merge', '-q', '--ff-only', 'replay');
  h.commit({ f: 'C\n' });
  expect(h.merged()).toBe(true);
});

it('risk:regression a squash after the branch merged main twice: merged', () => {
  const h = worked();
  for (const name of ['first', 'second']) {
    h.commit({ [name]: `${name}\n` });
    h.on('t');
    h.merge('main');
    h.on('main');
  }
  h.squash('t');
  h.commit({ f: 'C\n' });
  expect(h.merged()).toBe(true);
});

it('risk:regression a squash of a rebased branch: merged', () => {
  const h = worked();
  h.commit({ other: 'other\n' });
  h.on('t');
  h.git('rebase', '-q', 'main');
  h.on('main');
  h.squash('t');
  h.commit({ f: 'C\n' });
  expect(h.merged()).toBe(true);
});

it('risk:regression a new file that main later deleted and added again: merged', () => {
  const h = left();
  h.commit({ added: 'X\n' });
  h.on('main');
  h.squash('t');
  h.git('rm', '-q', 'added');
  h.commit({});
  h.commit({ added: 'Z\n' });
  expect(h.merged()).toBe(true);
});

it('risk:regression a squash that reaches main’s own line through a merge whose second parent is main: merged', () => {
  const h = worked();
  h.branch('feature');
  h.commit({ feature: 'feature\n' });
  h.on('main');
  h.squash('t');
  h.on('feature');
  h.merge('main');
  h.on('main');
  h.git('merge', '-q', '--ff-only', 'feature');
  h.commit({ f: 'C\n' });
  expect(h.merged()).toBe(true);
});

it('risk:regression a squash onto a release line that main merged as it was, then edited: merged', () => {
  const h = worked();
  h.branch('release');
  h.commit({ release: 'release\n' });
  h.squash('t');
  h.on('main');
  h.commit({ other: 'other\n' });
  h.merge('release');
  h.commit({ f: 'C\n' });
  expect(h.merged()).toBe(true);
});

it("risk:regression main's own edit brings the same content after the branch left: merged", () => {
  const h = putBack();
  h.commit({ f: 'C\n' });
  // none of the branch's commits reached main, but these are the trees of a squash: git cannot tell the two apart, and the branch's content
  // is in main's history after the branch left
  h.commit({ f: 'A\n' });
  h.commit({ f: 'D\n' });
  expect(h.merged()).toBe(true);
});

it('risk:regression a squash onto a release line whose file changed again before main merged it: not merged', () => {
  const h = worked();
  h.branch('release');
  h.squash('t');
  h.commit({ f: 'X2\n' });
  h.on('main');
  h.commit({ other: 'other\n' });
  h.merge('release');
  h.commit({ f: 'C\n' });
  expect(h.merged()).toBe(false);
});

it('risk:regression a side branch that main merged only after it had squashed the branch: not merged', () => {
  const h = history();
  h.commit({ f: 'B\n' });
  h.branch('side');
  h.commit({ side: 'side\n' });
  h.branch('t', 'main');
  h.commit({ f: 'X\n' });
  h.merge('side');
  h.on('main');
  h.squash('t');
  h.merge('side');
  h.commit({ f: 'C\n' });
  expect(h.merged()).toBe(false);
});

it('risk:regression a squash committed with a date older than the branch: merged', () => {
  const h = worked();
  h.squash('t', 1_000_000_000);
  h.commit({ f: 'C\n' });
  expect(h.merged()).toBe(true);
});

it('risk:regression old content committed with a date newer than the branch: not merged', () => {
  const h = history();
  h.commit({ f: 'A\n' }, 2_000_000_000);
  h.commit({ f: 'B\n' });
  h.branch('t');
  h.commit({ f: 'A\n' });
  h.on('main');
  h.commit({ f: 'C\n' });
  expect(h.merged()).toBe(false);
});

it('risk:regression a branch that changed nothing: merged', () => {
  const h = left();
  h.on('main');
  h.commit({ f: 'C\n' });
  expect(blobsOnRef(h.dir, h.tipOf('t'), 'main')).toBe(true);
});

it('risk:regression a branch that deleted a file: not merged', () => {
  const h = left();
  h.git('rm', '-q', 'f');
  h.commit({});
  h.on('main');
  h.squash('t');
  expect(h.merged()).toBe(false);
});

it('risk:data-loss a git call that fails: not merged', () => {
  const h = worked();
  h.squash('t');
  h.commit({ f: 'C\n' });
  expect(h.merged()).toBe(true);
  expect(blobsOnRef(h.dir, h.tipOf('t'), 'no-such-ref')).toBe(false);
  spawnLog.on = true;
  spawnLog.fail = (args) => args.includes('log');
  expect(blobsOnRef(h.dir, h.tipOf('t'), 'main')).toBe(false);
  expect(spawnLog.calls.some((args) => args.includes('log'))).toBe(true);
});
