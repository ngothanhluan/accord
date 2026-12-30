// `blobsOnRef`, `takesBack` and `pathsSince` decide, for a squash or rebase merge, whether `accord worktree clean` may delete a branch here and on
// origin. Each case below is one history, made with real git in a temporary repository with no remote and no accord files, and asks a function directly:
// `blobsOnRef` true means the branch is deleted, `takesBack` true means it is kept. git 2.39, the oldest one accord supports, runs this file too.
//
// Three answers are wrong about the work and accepted on purpose:
// - "squash onto a release line whose file changed again before main merged it: not merged" keeps the branch although the work was merged.
// - "main's own edit brings the same content after the branch left: merged" deletes the branch although none of its commits reached main: git holds
//   the trees of a squash and nothing tells the two apart. The branch's content is in main's history after the branch left.
// - "not seen: an out-of-date main that took the newer main in and became main reads as merged": main's first parents then show the content as new.
// Another history is kept although merged: a branch that had merged a side branch which main took only after it had squashed the branch.
//
// Seven more are kept although merged, since git holds nothing that tells them from a commit that takes merged work back:
// - the branch changed something and put it back before it was merged (also by taking main's version while it updated), and main changed that place since;
// - the branch went back to an earlier version of a file and was merged that way, and merging it conflicts today;
// - merging it conflicts today, and main removed or set back since a line that a later commit of the branch had brought;
// - the branch rewrote one place more than once and main changed a line right beside it;
// - the branch and main have several merge bases, and the branch has work from before them or merging it conflicts;
// - more than 1000 commits to judge;
// - the branch's commits were rewritten after the merge, and merging it conflicts today.
// One more: a side branch with another version of a merged file, merged into the branch after the squash, where merging it conflicts today.
// Where merging it conflicts, a date decides too: a branch is kept when a file it holds reached main before the branch last changed that file, which
// is also so when the clock of whoever merged was behind, and when the branch only copied that file from main. A shallow clone keeps every branch of
// more than one commit that the proofs would have to judge.
import { afterEach, expect, it, vi } from 'vitest';
import { blobsOnRef, firstMerge, pathsSince, takesBack } from '../src/load/merged-state.js';
import { spawnLog } from './helpers/git-spawns.js';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { cleanup, commitMsg, gitRun, makeEmptyRepo, writeFiles } from './helpers/repo.js';

vi.mock('node:child_process', async (orig) => (await import('./helpers/git-spawns.js')).wrapChildProcess(await orig<typeof import('node:child_process')>()));
vi.setConfig({ testTimeout: 60_000 });

const made: string[] = [];
afterEach(() => {
  spawnLog.on = false;
  spawnLog.fail = undefined;
  spawnLog.after = undefined;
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
    /** A squash that may conflict; `files` are what the person who merged wrote. */
    squashAs: (ref: string, files: Record<string, string>) => {
      try {
        git('merge', '--squash', '-q', ref);
      } catch {
        // a conflict, solved by the files below
      }
      return commit(files);
    },
    /** A merge of `ref` that is stopped before its commit, conflicting or not; the next `commit` concludes it. */
    stopMerge: (ref: string) => {
      try {
        git('merge', '-q', '--no-ff', '--no-commit', ref);
      } catch {
        // a conflict, solved by the next commit
      }
    },
    remove: (...files: string[]) => git('rm', '-q', '-f', '--', ...files),
    /** What the clean's first merge of `t` into `main` gives: it asks `takesBack` only about `nothing`, and `blobsOnRef` only about `conflict`. */
    adds: () => {
      const { clean, tree } = firstMerge(dir, 'main', tipOf('t'));
      if (!clean) return 'conflict';
      return tree === gitRun(dir, 'rev-parse', 'main^{tree}').trim() ? 'nothing' : 'something';
    },
    takes: () => takesBack(dir, tipOf('t'), 'main', gitRun(dir, 'rev-parse', 'main^{tree}').trim()),
    proven: () => blobsOnRef(dir, tipOf('t'), 'main'),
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

// a date is what a clock said: where the merger's is behind the branch's, nothing shows that the content arrived after the branch was done
it('risk:regression a squash committed with a date older than the branch’s last commit: not merged', () => {
  const h = worked();
  h.squash('t', 1_000_000_000);
  h.commit({ f: 'C\n' });
  expect(h.merged()).toBe(false);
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

/** Twenty lines, `l1` to `l20`, with the lines of `changed` replaced. */
const lines = (changed: Record<number, string> = {}) => Array.from({ length: 20 }, (_, i) => (changed[i + 1] ?? `l${i + 1}`) + '\n').join('');

type History = ReturnType<typeof history>;

/** `main` holds `f`, `g` and the twenty line file `big`; branch `t` is checked out where `main` stands. */
function start(files: Record<string, string> = {}): History {
  const h = history();
  h.commit({ f: 'f0\n', g: 'g0\n', big: lines(), ...files });
  h.branch('t');
  return h;
}

/** `t` is squash-merged into `main`, and the checkout is back on `t`. */
function squashed(h: History) {
  h.on('main');
  h.squash('t');
  h.on('t');
}

/** The merge proof passes, so the clean asks `takesBack`, and the answer keeps the branch. */
function kept(h: History) {
  expect(h.adds(), 'merging the branch adds nothing, so only takesBack can keep it').toBe('nothing');
  expect(h.takes()).toBe(true);
}

/** The merge conflicts, so the clean asks `blobsOnRef`, and the answer keeps the branch. */
function keptOnConflict(h: History) {
  expect(h.adds(), 'merging the branch conflicts').toBe('conflict');
  expect(h.proven()).toBe(false);
}

/** The merge proof passes and nothing is taken back: the clean deletes the branch. */
function cleaned(h: History) {
  expect(h.adds(), 'merging the branch adds nothing').toBe('nothing');
  expect(h.takes()).toBe(false);
}

it('risk:data-loss a merged file put back after the squash: taken back', () => {
  const h = start();
  h.commit({ f: 'f1\n', g: 'g1\n' });
  squashed(h);
  h.commit({ f: 'f0\n' });
  kept(h);
});

it('risk:data-loss a part of a file put back after the squash: taken back', () => {
  const h = start();
  h.commit({ big: lines({ 2: 'A', 15: 'B' }) });
  squashed(h);
  h.commit({ big: lines({ 15: 'B' }) });
  kept(h);
});

it('risk:data-loss a part of a file put back, and main then edits another part: taken back', () => {
  const h = start();
  h.commit({ big: lines({ 2: 'A', 15: 'B' }) });
  squashed(h);
  h.on('main');
  h.commit({ big: lines({ 2: 'A', 9: 'M', 15: 'B' }) });
  h.on('t');
  h.commit({ big: lines({ 15: 'B' }) });
  kept(h);
});

it('risk:data-loss a merged file the branch added and then deleted: taken back', () => {
  const h = start();
  h.commit({ added: 'added\n', g: 'g1\n' });
  squashed(h);
  h.remove('added');
  h.commit({});
  kept(h);
});

it('risk:data-loss a merged deletion the branch undid: taken back', () => {
  const h = start();
  h.remove('f');
  h.commit({ g: 'g1\n' });
  squashed(h);
  h.commit({ f: 'f0\n' });
  kept(h);
});

it('risk:data-loss a merged file put back after a rebase merge: taken back', () => {
  const h = start();
  h.commit({ f: 'f1\n' });
  h.commit({ g: 'g1\n' });
  h.on('main');
  h.commit({ other: 'other\n' });
  h.branch('replay', 't');
  h.git('rebase', '-q', 'main');
  h.on('main');
  h.git('merge', '-q', '--ff-only', 'replay');
  h.on('t');
  h.commit({ f: 'f0\n' });
  kept(h);
});

it('risk:data-loss a change that only a merge commit of the branch held, put back: taken back', () => {
  const h = start();
  h.commit({ g: 'g1\n' });
  h.on('main');
  h.commit({ other: 'other\n' });
  h.on('t');
  h.stopMerge('main');
  h.commit({ f: 'f1\n' });
  squashed(h);
  h.commit({ f: 'f0\n' });
  kept(h);
});

it('risk:data-loss a merged file put back after main renamed it: taken back', () => {
  const h = start();
  h.commit({ big: lines({ 2: 'A', 15: 'B' }) });
  squashed(h);
  h.on('main');
  h.git('mv', 'big', 'moved');
  h.commit({});
  h.on('t');
  h.commit({ big: lines({ 15: 'B' }) });
  kept(h);
});

/** A name with spaces and letters outside ASCII, the space between the last two being a no-break space. */
const ODD = '\u00e4 b\u00a0x';

it('risk:data-loss a merged file with spaces and letters outside ASCII in its name, put back: taken back', () => {
  const h = start({ [ODD]: 'f0\n' });
  h.commit({ [ODD]: 'f1\n', g: 'g1\n' });
  squashed(h);
  h.commit({ [ODD]: 'f0\n' });
  kept(h);
});

it.skipIf(process.platform === 'win32')('risk:data-loss a merged file with a line break in its name, put back: taken back', () => {
  const h = start({ 'a\nb': 'f0\n' });
  h.commit({ 'a\nb': 'f1\n', g: 'g1\n' });
  squashed(h);
  h.commit({ 'a\nb': 'f0\n' });
  kept(h);
});

const POINTER_A = '1'.repeat(40);
const POINTER_B = '2'.repeat(40);

/** `main` holds a submodule `s` at POINTER_A that git is told to ignore by `how`; branch `t` is checked out. */
function submodule(how: 'gitmodules' | 'config'): History & { point(sha: string, files?: Record<string, string>): string } {
  const h = history();
  writeFiles(h.dir, { '.gitmodules': `[submodule "s"]\n\tpath = s\n\turl = ./s\n${how === 'gitmodules' ? '\tignore = all\n' : ''}`, f: 'f0\n' });
  if (how === 'config') h.git('config', 'diff.ignoreSubmodules', 'all');
  mkdirSync(join(h.dir, 's'));
  /** Commits `files` and the pointer `sha`: `commit -a` and `add -A` would leave an ignored pointer out. */
  const point = (sha: string, files: Record<string, string> = {}) => {
    writeFiles(h.dir, files);
    for (const file of Object.keys(files)) h.git('add', '--', file);
    h.git('update-index', '--add', '--cacheinfo', `160000,${sha},s`);
    const at = h.git('commit-tree', h.git('write-tree').trim(), '-p', 'HEAD', '-m', 'point ' + sha[0] + Object.values(files).join('')).trim();
    h.git('update-ref', 'HEAD', at);
    return at;
  };
  h.git('add', '--', '.gitmodules', 'f');
  h.git('update-index', '--add', '--cacheinfo', `160000,${POINTER_A},s`);
  h.git('commit', '-q', '-m', 'submodule');
  h.branch('t');
  return { ...h, point };
}

for (const how of ['gitmodules', 'config'] as const) {
  it(`risk:data-loss a merged submodule pointer put back, ignored by ${how}: taken back`, () => {
    const h = submodule(how);
    h.point(POINTER_B, { f: 'f1\n' });
    const tree = h.tipOf('t^{tree}');
    h.git('update-ref', 'refs/heads/main', h.git('commit-tree', tree, '-p', 'main', '-m', 'squash').trim());
    h.point(POINTER_A);
    expect(h.takes()).toBe(true);
  });

  it(`risk:data-loss a submodule pointer moved after the verified commit is among the later paths, ignored by ${how}`, () => {
    const h = submodule(how);
    const verified = h.point(POINTER_A, { f: 'f1\n' });
    const tip = h.point(POINTER_B);
    expect([...pathsSince(h.dir, verified, tip).changed]).toEqual(['s']);
  });
}

it('risk:data-loss a git call that fails: taken back', () => {
  const h = start();
  for (let i = 1; i <= 3; i++) h.commit({ big: lines({ 2: `A${i}` }) });
  squashed(h);
  h.on('main');
  h.commit({ big: lines({ 2: 'A3', 15: 'M' }) });
  cleaned(h);
  expect(takesBack(h.dir, h.tipOf('t'), 'no-such-ref', h.tipOf('main^{tree}'))).toBe(true);
  // the helpers start git too, so what the function is asked is read before the calls are counted and failed
  const tip = h.tipOf('t');
  const tree = h.tipOf('main^{tree}');
  const ask = () => takesBack(h.dir, tip, 'main', tree);
  spawnLog.on = true;
  spawnLog.calls = [];
  expect(ask()).toBe(false);
  const reads = spawnLog.calls.length;
  expect(reads).toBeGreaterThan(3);
  for (let n = 0; n < reads; n++) {
    let seen = 0;
    spawnLog.fail = () => seen++ === n;
    expect(ask(), `git call ${n + 1} of ${reads} fails`).toBe(true);
  }
});

it('risk:data-loss a branch with no commit in common with main: taken back', () => {
  const h = start();
  h.git('switch', '-q', '--orphan', 'alone');
  h.commit({ x: 'x\n' });
  expect(takesBack(h.dir, h.tipOf('alone'), 'main', h.tipOf('main^{tree}'))).toBe(true);
});

/** `t` puts a merged change back and then merges a commit of main from before the squash: `part` puts back one line of a file, `twice` merges two such commits. */
function thenOlderMain(o: { part?: boolean; twice?: boolean; conflict?: boolean }): History {
  const h = start({ m: 'm0\n' });
  h.on('main');
  const older = h.commit({ m: 'm1\n' });
  const newer = h.commit({ m: 'm2\n' });
  h.on('t');
  h.commit(o.part ? { big: lines({ 2: 'A', 15: 'B' }), g: 'g1\n' } : { f: 'f1\n', g: 'g1\n' });
  h.on('main');
  h.squash('t');
  if (o.conflict) h.commit({ g: 'g2\n' });
  h.on('t');
  h.commit(o.part ? { big: lines({ 15: 'B' }) } : { f: 'f0\n' });
  h.merge(older);
  if (o.twice) h.merge(newer);
  return h;
}

for (const [name, o] of [['a file', {}], ['a part of a file', { part: true }], ['a file, with two such merges', { twice: true }]] as const) {
  it(`risk:data-loss ${name} put back, then an older commit of main merged into the branch: taken back`, () => {
    kept(thenOlderMain(o));
  });

  it(`risk:data-loss ${name} put back, then an older commit of main merged, and the merge conflicts: not proven`, () => {
    const h = thenOlderMain({ ...o, conflict: true });
    expect(h.takes()).toBe(true);
    keptOnConflict(h);
  });
}

// Four ways an earlier commit looks untouched by the branch once a newer main is merged into it.
it('risk:data-loss a binary file the branch gave back to main while it updated: taken back', () => {
  const h = start({ b: '\0B0\n' });
  h.commit({ b: '\0B1\n', g: 'g1\n' });
  h.on('main');
  const older = h.commit({ b: '\0B2\n' });
  h.squashAs('t', { b: '\0B1\n' });
  h.on('t');
  h.stopMerge(older);
  h.commit({ b: '\0B2\n' });
  kept(h);
});

it('risk:data-loss a deleted file the branch brought back while it updated: taken back', () => {
  const h = start();
  h.remove('f');
  h.commit({ g: 'g1\n' });
  h.on('main');
  const older = h.commit({ f: 'f2\n' });
  try {
    h.git('merge', '--squash', '-q', 't');
  } catch {
    // modified here, deleted there
  }
  h.remove('f');
  h.commit({});
  h.on('t');
  h.stopMerge(older);
  h.commit({ f: 'f2\n' });
  kept(h);
});

it('risk:data-loss a file the branch added where main has a folder, dropped while it updated: taken back', () => {
  const h = start();
  h.commit({ d: 'file\n', g: 'g1\n' });
  h.on('main');
  const older = h.commit({ 'd/x': 'x\n' });
  h.git('rm', '-q', '-r', 'd');
  h.commit({ d: 'file\n' });
  h.on('t');
  try {
    h.git('merge', '-q', '--no-ff', '--no-commit', older);
  } catch {
    // a file here, a folder there
  }
  h.git('rm', '-q', '-r', '-f', '--ignore-unmatch', '.');
  h.git('checkout', older, '--', '.');
  h.commit({ g: 'g1\n' });
  expect(h.takes()).toBe(true);
});

/** `t` changes `big`, main renames it and squashes, and `t` puts the change back before it merges the commit that renamed the file. */
function renamedBeforeUpdate(o: { conflict?: boolean } = {}): History {
  const h = start({ h: 'h0\n' });
  h.commit({ big: lines({ 2: 'A', 15: 'B' }), h: 'h1\n' });
  h.on('main');
  h.git('mv', 'big', 'moved');
  const renamed = h.commit({});
  h.squash('t');
  if (o.conflict) h.commit({ h: 'h2\n' });
  h.on('t');
  h.commit({ big: lines({ 15: 'B' }) });
  h.merge(renamed);
  return h;
}

it('risk:data-loss a change put back before the branch merged the commit that renamed the file: taken back', () => {
  kept(renamedBeforeUpdate());
});

it('risk:data-loss the same with renames turned off in the config: taken back', () => {
  const h = renamedBeforeUpdate();
  h.git('config', 'merge.renames', 'false');
  h.git('config', 'diff.renames', 'false');
  expect(h.takes()).toBe(true);
});

it('risk:data-loss the same where the merge conflicts: not proven', () => {
  keptOnConflict(renamedBeforeUpdate({ conflict: true }));
});

for (const [name, attribute] of [['git’s own union merge', 'union'], ['a merge driver that keeps one side', 'ours']] as const) {
  it(`risk:data-loss a merged change put back in a file the branch gives to ${name}, with main’s edit beside it: taken back`, () => {
    const h = history();
    h.git('config', 'merge.ours.driver', 'true');
    h.commit({ '.gitattributes': `log merge=${attribute}\n`, log: 'top\n' });
    h.branch('t');
    h.commit({ log: 'top\nA\n' });
    squashed(h);
    h.on('main');
    h.commit({ log: 'top\nA\nB\n' });
    h.on('t');
    h.commit({ log: 'top\n' });
    kept(h);
  });
}

it('risk:data-loss a change outside the net change of the branch, put back while main holds it: not proven', () => {
  const h = start();
  h.commit({ f: 'f1\n', g: 'g1\n' });
  squashed(h);
  h.commit({ f: 'f0\n' });
  h.on('main');
  h.commit({ g: 'g2\n' });
  keptOnConflict(h);
});

/** The file `big` with those lines changed. */
const lineOf = (changed: Record<number, string> = {}) => ({ big: lines(changed) });

/** `t` changes line 1, squash merged; it changes line 8, squash merged; then it takes the second change back, which nobody merges. */
function twoSquashes(first: 'squash' | 'cherry-pick'): History {
  const h = start();
  h.commit(lineOf({ 1: 'A' }));
  if (first === 'squash') squashed(h);
  else {
    h.on('main');
    h.git('cherry-pick', 't');
    h.on('t');
  }
  h.commit(lineOf({ 1: 'A', 8: 'B' }));
  squashed(h);
  h.commit(lineOf({ 1: 'A' }));
  return h;
}

for (const first of ['squash', 'cherry-pick'] as const) {
  it(`risk:data-loss the branch went back after a squash, the first change having reached main by ${first}, and main then edits that line: not proven`, () => {
    const h = twoSquashes(first);
    h.on('main');
    h.commit(lineOf({ 1: 'M', 8: 'B' }));
    keptOnConflict(h);
  });
}

it('risk:data-loss the branch went back after it merged an older main, so it never held that file under its own commits: not proven', () => {
  const h = start();
  h.on('main');
  const older = h.commit(lineOf({ 15: 'M' }));
  h.on('t');
  h.commit(lineOf({ 1: 'A' }));
  h.on('main');
  h.squash('t');
  h.on('t');
  h.commit(lineOf({ 1: 'A', 8: 'B' }));
  h.on('main');
  h.squash('t');
  h.on('t');
  h.merge(older);
  h.commit(lineOf({ 1: 'A', 15: 'M' }));
  h.on('main');
  h.commit(lineOf({ 1: 'Z', 8: 'B', 15: 'M' }));
  keptOnConflict(h);
});

it('risk:data-loss a file the branch added, changed and set back to its first form went back: not proven', () => {
  const h = start();
  h.commit({ added: 'one\n' });
  squashed(h);
  h.commit({ added: 'two\n' });
  // main has the file already, so the second squash is solved by hand, with the branch's text
  h.on('main');
  h.squashAs('t', { added: 'two\n' });
  h.on('t');
  h.commit({ added: 'one\n' });
  h.on('main');
  h.commit({ added: 'three\n' });
  keptOnConflict(h);
});

/** `main` edits line 2 of `big` after `t` was squash merged, so that merging `t` conflicts although every change of it was merged. */
const honestConflicts: [string, () => History][] = [
  ['three commits on one line', () => {
    const h = start();
    for (let i = 1; i <= 3; i++) h.commit(lineOf({ 2: `A${i}` }));
    squashed(h);
    h.on('main');
    h.commit(lineOf({ 2: 'M' }));
    return h;
  }],
  ['a file added by one commit and corrected by the next', () => {
    const h = start();
    h.commit({ added: 'one\n' });
    h.commit({ added: 'two\n' });
    squashed(h);
    h.on('main');
    h.commit({ added: 'three\n' });
    return h;
  }],
  ['two commits, an update from main between them, one line', () => {
    const h = start();
    h.commit(lineOf({ 2: 'A1' }));
    h.on('main');
    h.commit({ other: 'other\n' });
    h.on('t');
    h.merge('main');
    h.commit(lineOf({ 2: 'A2' }));
    squashed(h);
    h.on('main');
    h.commit(lineOf({ 2: 'M' }));
    return h;
  }],
];

for (const [name, build] of honestConflicts) {
  it(`risk:regression nothing went back, where the merge conflicts: ${name}: proven`, () => {
    const h = build();
    expect(h.adds()).toBe('conflict');
    expect(h.proven()).toBe(true);
  });
}

it('risk:regression a branch that went back and merged that is kept although merged, where the merge conflicts', () => {
  const h = start();
  for (const i of [1, 2, 1]) h.commit(lineOf({ 2: `A${i}` }));
  squashed(h);
  h.on('main');
  h.commit(lineOf({ 2: 'M' }));
  keptOnConflict(h);
});

// After a squash the branch takes main in, so an early commit that wrote a line differently from the last one conflicts with what main holds.
it('risk:regression nothing is taken back: two commits on one line, a squash, main merged into the branch, main then editing far from it', () => {
  const h = start();
  h.commit(lineOf({ 4: 'd1' }));
  h.commit(lineOf({ 4: 'd2' }));
  squashed(h);
  h.merge('main');
  h.on('main');
  h.commit(lineOf({ 4: 'd2', 15: 'M' }));
  cleaned(h);
});

it('risk:regression nothing is taken back: a file added by one commit and corrected by the next, a squash, then main merged into the branch', () => {
  const h = start();
  h.commit({ added: lines({ 4: 'd1' }) });
  h.commit({ added: lines({ 4: 'd2' }) });
  squashed(h);
  h.merge('main');
  h.on('main');
  h.commit({ added: lines({ 4: 'd2', 15: 'M' }) });
  cleaned(h);
});

it('risk:data-loss with git told to print its log in UTF-16, a merged file put back is still taken back', () => {
  const h = start();
  h.commit({ f: 'f1\n', g: 'g1\n' });
  squashed(h);
  h.commit({ f: 'f0\n' });
  h.git('config', 'i18n.logOutputEncoding', 'UTF-16');
  kept(h);
});

it('risk:data-loss with git told to print its log in UTF-16, the paths since the verified commit are still read', () => {
  const h = start();
  const verified = h.commit({ f: 'f1\n' });
  const tip = h.commit({ g: 'g1\n' });
  h.git('config', 'i18n.logOutputEncoding', 'UTF-16');
  expect([...pathsSince(h.dir, verified, tip).changed]).toEqual(['g']);
});

// The commit that held the merged content wrote it under the file's earlier name, which neither `main` nor the tip holds any more.
it('risk:data-loss a merged change taken back and the file then renamed by the branch: taken back', () => {
  const h = start();
  h.commit({ big: lines({ 2: 'A' }) });
  squashed(h);
  h.commit({ big: lines() });
  h.git('mv', 'big', 'moved');
  h.commit({});
  h.git('mv', 'moved', 'moved-again');
  h.commit({});
  // the second squash follows the move and keeps what main holds of line 2: the return to the first text never reaches main
  squashed(h);
  expect(h.git('ls-tree', '--name-only', 'main').split('\n'), 'main holds the file under its last name only').not.toContain('big');
  kept(h);
});

// Merging adds nothing: the new name and the old one are two files to git, and only the commit before the removal shows that they were one.
it('risk:data-loss a merged file the branch then deletes, after main renamed it and before git can see the rename from the fork: taken back', () => {
  const h = start();
  h.commit({ added: 'added\n' });
  squashed(h);
  h.on('main');
  h.git('mv', 'added', 'moved');
  h.commit({});
  h.on('t');
  h.remove('added');
  h.commit({});
  kept(h);
});

// The file the tip holds is one main wrote itself, and it undoes merged work: no earlier commit of the branch held it byte for byte.
it('risk:data-loss the branch copied a line of main by hand and took merged work back, and the merge conflicts: not proven', () => {
  const h = start();
  h.commit(lineOf({ 1: 'A' }));
  squashed(h);
  h.on('main');
  h.commit(lineOf({ 1: 'A', 15: 'M' }));
  h.on('t');
  h.commit(lineOf({ 1: 'A', 8: 'B' }));
  h.on('main');
  h.squash('t');
  h.on('t');
  h.commit(lineOf({ 1: 'A', 15: 'M' }));
  h.on('main');
  h.commit(lineOf({ 1: 'Z', 8: 'B', 15: 'M' }));
  keptOnConflict(h);
});

it('risk:regression kept although merged: main removed a line a later commit brought and edited another, where the merge conflicts', () => {
  const h = start();
  h.commit(lineOf({ 2: 'A' }));
  h.commit(lineOf({ 2: 'A', 8: 'B' }));
  squashed(h);
  h.on('main');
  h.commit(lineOf({ 2: 'M' }));
  keptOnConflict(h);
});

it('risk:data-loss the paths since the verified commit hold a file changed and put back', () => {
  const h = start();
  const verified = h.commit({ f: 'f1\n' });
  h.commit({ g: 'g1\n' });
  const tip = h.commit({ g: 'g0\n' });
  expect([...pathsSince(h.dir, verified, tip).changed]).toEqual(['g']);
});

it('risk:regression the paths since the verified commit leave out what the branch changed before it, after it took an update from main', () => {
  const h = start();
  const verified = h.commit({ f: 'f1\n' });
  h.on('main');
  h.commit({ other: 'other\n' });
  h.on('t');
  h.merge('main');
  // `other` came with the update: main's own commit is in the range, so the merge proof judges the branch when main changes that file again
  expect([...pathsSince(h.dir, verified, h.tipOf('t')).changed]).toEqual(['other']);
});

it('risk:data-loss the paths since a verified commit that is off the first-parent line hold what every merge changed against every parent', () => {
  const h = start();
  const verified = h.commit({ f: 'f1\n' });
  h.on('main');
  h.commit({ other: 'other\n' });
  h.branch('x', 'main~1');
  h.commit({ g: 'g1\n' });
  h.merge('t', '-s', 'ours');
  expect([...pathsSince(h.dir, verified, h.tipOf('x')).changed].sort()).toEqual(['f', 'g']);
});

const honest: [string, () => History][] = [
  ['a squash of three commits', () => {
    const h = start();
    for (let i = 1; i <= 3; i++) h.commit({ f: `f${i}\n` });
    squashed(h);
    return h;
  }],
  ['a rebase merge', () => {
    const h = start();
    h.commit({ f: 'f1\n' });
    h.commit({ f: 'f2\n' });
    h.on('main');
    h.commit({ other: 'other\n' });
    h.branch('replay', 't');
    h.git('rebase', '-q', 'main');
    h.on('main');
    h.git('merge', '-q', '--ff-only', 'replay');
    return h;
  }],
  ['a squash after main edited another part of the same file', () => {
    const h = start();
    for (let i = 1; i <= 3; i++) h.commit({ big: lines({ 2: `A${i}` }) });
    h.on('main');
    h.commit({ big: lines({ 15: 'M' }) });
    h.squash('t');
    return h;
  }],
  ['a squash before main edited another part of the same file', () => {
    const h = start();
    for (let i = 1; i <= 3; i++) h.commit({ big: lines({ 2: `A${i}`, 5: `x${i}` }) });
    squashed(h);
    h.on('main');
    h.commit({ big: lines({ 2: 'A3', 5: 'x3', 15: 'M' }) });
    return h;
  }],
  ['a squash after the branch merged main twice, main editing that file after', () => {
    const h = start();
    h.commit({ big: lines({ 2: 'A' }) });
    h.on('main');
    h.commit({ big: lines({ 15: 'M' }) });
    h.on('t');
    h.merge('main');
    h.commit({ big: lines({ 2: 'A2', 15: 'M' }) });
    h.on('main');
    h.commit({ big: lines({ 15: 'M2' }) });
    h.on('t');
    h.merge('main');
    squashed(h);
    h.on('main');
    h.commit({ big: lines({ 2: 'A2', 15: 'M3' }) });
    return h;
  }],
  ['an update from main, a squash, and main editing again what the update brought, in the same file', () => {
    const h = start();
    h.commit({ big: lines({ 2: 'A' }) });
    h.on('main');
    h.commit({ big: lines({ 15: 'M' }) });
    h.on('t');
    h.merge('main');
    squashed(h);
    h.on('main');
    h.commit({ big: lines({ 2: 'A', 15: 'M3' }) });
    return h;
  }],
  ['the same, main editing another file the update brought', () => {
    const h = start();
    h.commit({ big: lines({ 2: 'A' }) });
    h.on('main');
    h.commit({ g: 'gm\n' });
    h.on('t');
    h.merge('main');
    squashed(h);
    h.on('main');
    h.commit({ big: lines({ 2: 'A', 15: 'M' }), g: 'gm2\n' });
    return h;
  }],
  ['an update whose conflict was solved by hand, main editing that file elsewhere after', () => {
    const h = start();
    h.commit({ big: lines({ 5: 'A' }) });
    h.on('main');
    h.commit({ big: lines({ 5: 'M' }) });
    h.on('t');
    h.stopMerge('main');
    h.commit({ big: lines({ 5: 'AM' }) });
    squashed(h);
    h.on('main');
    h.commit({ big: lines({ 5: 'AM', 16: 'z' }) });
    return h;
  }],
  ['a binary file kept by the branch while it updated', () => {
    const h = start({ b: '\0B0\n' });
    h.commit({ b: '\0B1\n' });
    h.on('main');
    h.commit({ b: '\0B2\n' });
    h.on('t');
    h.stopMerge('main');
    h.commit({ b: '\0B1\n' });
    squashed(h);
    return h;
  }],
  ['a file main renamed before the branch updated', () => {
    const h = start();
    h.commit({ big: lines({ 2: 'A' }) });
    h.on('main');
    h.git('mv', 'big', 'moved');
    h.commit({});
    h.on('t');
    h.merge('main');
    squashed(h);
    h.on('main');
    h.commit({ moved: lines({ 2: 'A', 15: 'M' }) });
    return h;
  }],
  ['a rebase merge after an update, main editing after', () => {
    const h = start();
    h.commit({ big: lines({ 2: 'A' }) });
    h.commit({ big: lines({ 2: 'A', 6: 'C' }) });
    h.on('main');
    h.commit({ big: lines({ 15: 'M' }) });
    h.on('t');
    h.merge('main');
    h.on('main');
    h.commit({ big: lines({ 2: 'A', 15: 'M' }) });
    h.commit({ big: lines({ 2: 'A', 6: 'C', 15: 'M' }) });
    h.commit({ big: lines({ 2: 'A', 6: 'C', 15: 'M4' }) });
    return h;
  }],
  ['a task branch merged into the branch', () => {
    const h = start();
    h.commit({ g: 'g1\n' });
    h.branch('task');
    h.commit({ big: lines({ 2: 'A' }) });
    h.commit({ big: lines({ 2: 'A2' }) });
    h.on('t');
    h.commit({ g: 'g2\n' });
    h.merge('task');
    squashed(h);
    return h;
  }],
  ['main reverting, after the squash, a change of another line of work that the update had brought', () => {
    const h = start();
    h.commit({ big: lines({ 2: 'A' }) });
    h.on('main');
    h.commit({ g: 'theirs\n' });
    h.on('t');
    h.merge('main');
    h.commit({ big: lines({ 2: 'A2' }) });
    squashed(h);
    h.on('main');
    h.commit({ g: 'g0\n', big: lines({ 2: 'A2', 15: 'M' }) });
    return h;
  }],
  ['changed and put back before the merge, main not touching that file', () => {
    const h = start();
    h.commit({ f: 'f1\n', g: 'g1\n' });
    h.commit({ f: 'f0\n' });
    squashed(h);
    return h;
  }],
];

for (const [name, build] of honest) {
  it(`risk:regression nothing is taken back: ${name}`, () => {
    cleaned(build());
  });
}

/** `commits` commits on `t`, each rewriting line 2 of `big`. One `git fast-import` writes them all, so sixty cost as much as three. */
function rewrites(h: History, commits: number) {
  h.on('main');
  const input = Array.from({ length: commits }, (_, i) => {
    const text = lines({ 2: `A${i + 1}` });
    return `commit refs/heads/t\ncommitter fixture <fixture@example.invalid> ${1_600_000_010 + i} +0000\ndata 2\nc\n${i === 0 ? 'from refs/heads/t^0\n' : ''}M 100644 inline big\ndata ${text.length}\n${text}\n`;
  }).join('');
  execFileSync('git', ['fast-import', '--quiet'], { cwd: h.dir, input, stdio: ['pipe', 'pipe', 'pipe'] });
  h.on('t');
}

it('risk:regression nothing is taken back: a squash of sixty commits, main editing another part of the file after', () => {
  const h = start();
  rewrites(h, 60);
  squashed(h);
  h.on('main');
  h.commit({ big: lines({ 2: 'A60', 18: 'M' }) });
  cleaned(h);
});

for (const [name, extra] of [['in the same file', { big: lines({ 2: 'A', 15: 'M3' }) }], ['in another file', { big: lines({ 2: 'A', 15: 'M' }), g: 'gm2\n' }]] as const) {
  it(`risk:regression a squash after an update, main then editing what the update brought ${name}, where the merge conflicts: proven`, () => {
    const h = start();
    h.commit({ f: 'f1\n' });
    h.on('main');
    h.commit({ big: lines({ 15: 'M' }), g: 'gm\n' });
    h.on('t');
    h.merge('main');
    squashed(h);
    h.on('main');
    h.commit({ f: 'm\n', ...extra, ...(name === 'in the same file' ? { big: lines({ 15: 'M3' }) } : { big: lines({ 15: 'M' }) }) });
    expect(h.adds()).toBe('conflict');
    expect(h.proven()).toBe(true);
  });
}

it('risk:regression a squash after two updates, main then editing what the first brought, where the merge conflicts: proven', () => {
  const h = start();
  h.commit({ f: 'f1\n' });
  h.on('main');
  h.commit({ g: 'gm\n' });
  h.on('t');
  h.merge('main');
  h.on('main');
  h.commit({ big: lines({ 3: 'q' }) });
  h.on('t');
  h.merge('main');
  squashed(h);
  h.on('main');
  h.commit({ f: 'm\n', g: 'gm2\n' });
  expect(h.adds()).toBe('conflict');
  expect(h.proven()).toBe(true);
});

// The histories that are kept although merged, each by its name: a person deletes such a branch by hand.
it('risk:regression kept although merged: changed and put back before the merge, then main changed that file', () => {
  const h = start();
  h.commit({ f: 'f1\n', g: 'g1\n' });
  h.commit({ f: 'f0\n' });
  squashed(h);
  h.on('main');
  h.commit({ f: 'm\n' });
  kept(h);
});

it('risk:regression kept although merged: a part put back before the merge, then main changed that part', () => {
  const h = start();
  h.commit({ big: lines({ 2: 'A', 15: 'B' }) });
  h.commit({ big: lines({ 2: 'A' }) });
  squashed(h);
  h.on('main');
  h.commit({ big: lines({ 2: 'A', 15: 'M' }) });
  kept(h);
});

it('risk:regression kept although merged: one place rewritten more than once, and main changed the line next to it', () => {
  const h = start();
  h.commit({ big: lines({ 10: 'l10\nX1\nX2' }) });
  h.commit({ big: lines({ 12: 'l12\nX1\nX2' }) });
  squashed(h);
  h.on('main');
  h.commit({ big: lines({ 11: 'M', 12: 'l12\nX1\nX2' }) });
  kept(h);
});

it('risk:regression kept although merged: several merge bases, and work on the branch from before them', () => {
  const h = start();
  h.commit({ w: 'w\n' });
  h.branch('u');
  h.commit({ u: 'u\n' });
  h.on('t');
  h.commit({ s: 's\n' });
  const s = h.tipOf('t');
  h.on('main');
  const x = h.commit({ x: 'x\n' });
  h.on('t');
  h.merge(x);
  h.on('main');
  h.merge(s);
  h.commit({ u: 'u\n' });
  h.on('t');
  h.merge('u');
  h.on('main');
  h.commit({ u: 'u2\n' });
  expect(h.git('merge-base', '--all', 'main', 't').trim().split('\n')).toHaveLength(2);
  expect(h.takes()).toBe(true);
});

it('risk:data-loss more than a thousand earlier commits to judge: taken back', () => {
  const h = history();
  h.commit({ big: lines() });
  const commitOn = (name: string, i: number, text: string, parent: boolean) =>
    `commit refs/heads/${name}\ncommitter fixture <fixture@example.invalid> ${1_600_000_100 + i} +0000\ndata 2\nc\n${parent ? 'from refs/heads/main^0\n' : ''}M 100644 inline big\ndata ${text.length}\n${text}\n`;
  /** A branch of `commits` commits that each rewrite one line, and the main that took them and then edited another line of that file. */
  const branch = (name: string, commits: number) =>
    Array.from({ length: commits }, (_, i) => commitOn(name, i, lines({ 2: `A${i + 1}` }), i === 0)).join('') + commitOn(name + '-main', commits, lines({ 2: `A${commits}`, 15: 'M' }), true);
  execFileSync('git', ['fast-import', '--quiet'], { cwd: h.dir, input: branch('t', 1001) + branch('u', 1002), stdio: ['pipe', 'pipe', 'pipe'] });
  // a thousand commits before the tip are judged, one more is not looked at
  for (const [name, answer] of [['t', false], ['u', true]] as const) {
    expect(takesBack(h.dir, h.tipOf(name), name + '-main', h.tipOf(name + '-main^{tree}')), name).toBe(answer);
  }
});

for (const [name, update] of [['with no update from main', false], ['after an update from main', true]] as const) {
  it(`risk:resource the git processes of takesBack are as many for sixty commits as for three, ${name}`, () => {
    const count = (commits: number) => {
      const h = start();
      rewrites(h, commits);
      if (update) {
        h.on('main');
        h.commit({ big: lines({ 15: 'M' }) });
        h.on('t');
        h.merge('main');
      }
      squashed(h);
      h.on('main');
      h.commit({ big: lines({ 2: `A${commits}`, ...((update ? { 15: 'M' } : {}) as Record<number, string>), 18: 'N' }) });
      h.on('t');
      cleaned(h);
      spawnLog.calls = [];
      spawnLog.on = true;
      expect(h.takes()).toBe(false);
      spawnLog.on = false;
      return spawnLog.calls.length;
    };
    expect(count(60)).toBe(count(3));
  });
}

// The content the tip holds reached main before the branch's last change of that file, so it is not the merge of that change.
/** `t` changes line 2 and then line 9 of `big`; main cherry-picks the second commit and squash merges the branch; `t` then reverts the first commit. */
function revertedAfterPick(): History {
  const h = start({ b: 'b0\n' });
  h.commit(lineOf({ 2: 'A' }));
  const first = h.tipOf('t');
  h.commit(lineOf({ 2: 'A', 9: 'B' }));
  h.on('main');
  h.git('cherry-pick', 't');
  h.squash('t');
  h.on('t');
  h.git('revert', '--no-edit', first);
  return h;
}

it('risk:data-loss a revert of merged work whose file main got from a cherry-pick of the branch before the squash: not proven', () => {
  const h = revertedAfterPick();
  h.on('main');
  h.commit(lineOf({ 2: 'A', 3: 'M', 9: 'B', 10: 'N' }));
  keptOnConflict(h);
});

it('risk:data-loss the same where the merge conflicts in another file only: not proven', () => {
  const h = revertedAfterPick();
  h.commit({ b: 'b1\n' });
  h.on('main');
  h.git('cherry-pick', 't');
  h.commit({ b: 'b2\n' });
  keptOnConflict(h);
});

it('risk:data-loss a revert whose file main got with another mode: not proven', () => {
  const h = start();
  // the mode is the one the index holds, on Linux too
  h.git('config', 'core.filemode', 'false');
  h.git('update-index', '--chmod=+x', 'big');
  h.commit(lineOf({ 2: 'A' }));
  squashed(h);
  h.git('update-index', '--chmod=-x', 'big');
  h.commit(lineOf({ 2: 'A', 9: 'B' }));
  h.on('main');
  h.git('cherry-pick', 't');
  h.on('t');
  h.commit(lineOf({ 2: 'A' }));
  h.on('main');
  h.commit(lineOf({ 2: 'A', 3: 'M', 9: 'B', 10: 'N' }));
  keptOnConflict(h);
});

it('risk:data-loss two merge bases, and a merge commit of the branch removes a merged file: not proven', () => {
  const h = history();
  h.commit({ seed: 'seed\n' });
  h.branch('t');
  h.commit({ b: 'b\n' });
  const added = h.tipOf('t');
  h.on('main');
  const theirs = h.commit({ a: 'a\n' });
  h.merge(added);
  h.on('t');
  h.stopMerge(theirs);
  h.remove('b');
  h.commit({});
  h.on('main');
  h.commit({ b: 'b2\n' });
  expect(h.git('merge-base', '--all', 'main', 't').trim().split('\n')).toHaveLength(2);
  keptOnConflict(h);
});

// Still cleaned, where the merge conflicts: every file arrived after the branch last changed it.
const arrivedAfter: [string, () => History][] = [
  ['two squash merges of one branch, each bringing another file', () => {
    const h = start();
    h.commit({ f: 'f1\n' });
    squashed(h);
    h.commit({ g: 'g1\n' });
    squashed(h);
    h.on('main');
    h.commit({ f: 'm\n', g: 'gm\n' });
    return h;
  }],
  ['an update from main after the squash that does not touch the files of the branch', () => {
    const h = start();
    h.commit({ f: 'f1\n' });
    h.on('main');
    const older = h.commit({ other: 'other\n' });
    h.squash('t');
    h.on('t');
    h.merge(older);
    h.on('main');
    h.commit({ f: 'm\n' });
    return h;
  }],
  ['a task branch merged into the branch, a squash, then main editing that line', () => {
    const h = start();
    h.commit({ g: 'g1\n' });
    h.branch('task');
    h.commit(lineOf({ 2: 'A' }));
    h.on('t');
    h.commit({ g: 'g2\n' });
    h.merge('task');
    squashed(h);
    h.on('main');
    h.commit(lineOf({ 2: 'M' }));
    return h;
  }],
  ['records committed after the merge and merged a second time', () => {
    const h = start();
    h.commit({ f: 'f1\n' });
    squashed(h);
    h.commit({ record: 'record\n' });
    squashed(h);
    h.on('main');
    h.commit({ f: 'm\n' });
    return h;
  }],
];

for (const [name, build] of arrivedAfter) {
  it(`risk:regression still merged where the merge conflicts: ${name}`, () => {
    const h = build();
    expect(h.adds()).toBe('conflict');
    expect(h.proven()).toBe(true);
  });
}

it('risk:regression kept although merged: a file the branch only copied from main, which main then changed', () => {
  const h = start();
  h.on('main');
  h.commit({ f: 'm1\n' });
  h.on('t');
  h.commit({ f: 'm1\n', g: 'g1\n' });
  squashed(h);
  h.on('main');
  h.commit({ f: 'm2\n' });
  keptOnConflict(h);
});

/**
 * `t` changes line 2 and then line 9 of `big`, `main` cherry-picks the second commit, and `t` takes the first back, which nobody merges: the tip holds
 * the very file `main` then has. The squash below is of the commit before that take-back.
 */
function takenBackAfterPick(): History {
  const h = start();
  h.git('config', 'core.filemode', 'false');
  h.commit(lineOf({ 2: 'A' }));
  h.commit(lineOf({ 2: 'A', 9: 'B' }));
  return h;
}

/** `main` squashes `t` as it stood before its last commit, and edits the lines beside both changes, so that merging `t` conflicts. */
function squashedBeforeLast(h: History) {
  h.on('main');
  h.squash('t~1');
  h.commit(lineOf({ 2: 'A', 3: 'M', 9: 'B', 10: 'N' }));
}

it('risk:data-loss a commit of main that changes only the mode of a file is no arrival of its content: not proven', () => {
  const h = takenBackAfterPick();
  h.on('main');
  h.git('cherry-pick', 't');
  h.on('t');
  h.commit(lineOf({ 9: 'B' }));
  h.on('main');
  h.git('update-index', '--chmod=+x', 'big');
  h.commit({});
  squashedBeforeLast(h);
  keptOnConflict(h);
});

// `main`'s own line then shows the content arriving with the merge, although `main` held it before
it('risk:regression not seen: an out-of-date main that took the newer main in and became main reads as merged', () => {
  const h = takenBackAfterPick();
  h.branch('stale', 'main');
  h.commit({ other: 'other\n' });
  h.on('main');
  h.git('cherry-pick', 't');
  h.on('t');
  h.commit(lineOf({ 9: 'B' }));
  h.on('stale');
  h.merge('main');
  h.on('main');
  h.git('merge', '-q', '--ff-only', 'stale');
  squashedBeforeLast(h);
  expect(h.adds()).toBe('conflict');
  expect(h.proven()).toBe(true);
});

/**
 * `t` changes line 2; a side branch `s` is cut there, `t` changes line 9, and on `s` line 2 goes back while line 9 is added, which nobody merges.
 * `main` cherry-picks the line 9 of `t` and squash merges `t`; `t` then merges `s` and takes its file.
 */
for (const [name, extra] of [['the whole tree of the side', {}], ['one file of the side and keeps another', { g: 'g1\n' }]] as const) {
  it(`risk:data-loss a merge after the squash that takes ${name}, which main lacks: not proven`, () => {
    const h = start();
    h.commit(lineOf({ 2: 'A' }));
    h.branch('s');
    h.commit(lineOf({ 9: 'B' }));
    h.on('t');
    h.commit({ ...lineOf({ 2: 'A', 9: 'B' }), ...extra });
    h.on('main');
    h.git('cherry-pick', 't');
    h.squash('t');
    h.on('t');
    h.stopMerge('s');
    h.commit(lineOf({ 9: 'B' }));
    h.on('main');
    h.commit(lineOf({ 2: 'A', 3: 'M', 9: 'B', 10: 'N' }));
    keptOnConflict(h);
  });
}

// the same merge, made while standing on the side, takes that version over the branch's own: the two cannot be told apart
it('risk:regression kept although merged: a side branch with another version of a merged file, merged after the squash', () => {
  const h = start();
  h.commit({ g: 'g1\n' });
  h.branch('s');
  h.commit({ g: 'g2\n' });
  h.on('t');
  h.commit(lineOf({ 2: 'A' }));
  squashed(h);
  h.merge('s');
  h.on('main');
  h.squashAs('t', { g: 'g2\n' });
  h.commit(lineOf({ 2: 'M' }));
  keptOnConflict(h);
});

// the merge is made while standing on the side, and the branch then takes it
it('risk:data-loss a merge after the squash made on the side branch, which takes its file over the branch’s: not proven', () => {
  const h = start();
  h.commit(lineOf({ 2: 'A' }));
  h.branch('s');
  h.commit(lineOf({ 9: 'B' }));
  h.on('t');
  h.commit(lineOf({ 2: 'A', 9: 'B' }));
  h.on('main');
  h.git('cherry-pick', 't');
  h.squash('t');
  h.on('s');
  h.stopMerge('t');
  h.commit(lineOf({ 9: 'B' }));
  h.on('t');
  h.git('merge', '-q', '--ff-only', 's');
  h.on('main');
  h.commit(lineOf({ 2: 'A', 3: 'M', 9: 'B', 10: 'N' }));
  keptOnConflict(h);
});

it('risk:regression kept although merged: a commit amended after the squash, where the merge conflicts', () => {
  const h = start();
  h.commit(lineOf({ 2: 'A' }));
  squashed(h);
  h.git('commit', '-q', '--amend', '-m', 'amended after the merge');
  h.on('main');
  h.commit(lineOf({ 2: 'M' }));
  keptOnConflict(h);
});

/** `t` removes `f`, which is the commit answered for, then commits a record. */
function removedBeforeVerified() {
  const h = start();
  h.remove('f');
  const verified = h.commit({ g: 'g1\n' });
  h.commit({ record: 'record\n' });
  return { h, verified };
}

it('risk:regression a removal from before the verified commit is none of the later removals after an update from main', () => {
  const { h, verified } = removedBeforeVerified();
  h.on('main');
  h.commit({ other: 'other\n' });
  h.on('t');
  h.merge('main');
  expect(pathsSince(h.dir, verified, h.tipOf('t')).removed).toBe(false);
});

it('risk:regression the same where the update from main changed nothing in the branch', () => {
  const { h, verified } = removedBeforeVerified();
  h.on('main');
  h.commit({ g: 'g1\n' });
  h.on('t');
  h.merge('main');
  expect(h.git('rev-parse', 't^{tree}')).toBe(h.git('rev-parse', 't^1^{tree}'));
  expect(pathsSince(h.dir, verified, h.tipOf('t')).removed).toBe(false);
});

it('risk:data-loss a removal that an update from main brought after the verified commit is among the later removals', () => {
  const h = start();
  const verified = h.commit({ big: lines({ 2: 'A' }) });
  h.on('main');
  h.remove('f');
  h.commit({});
  h.on('t');
  h.merge('main');
  expect(pathsSince(h.dir, verified, h.tipOf('t')).removed).toBe(true);
});

// main may rename such a file later, and then neither side has the old name to compare: it counts as a removal
it('risk:data-loss a file main added that a merge after the verified commit left out is among the later removals', () => {
  const h = start();
  const verified = h.commit({ g: 'g1\n' });
  h.on('main');
  h.commit({ theirs: 'theirs\n', other: 'other\n' });
  h.on('t');
  h.stopMerge('main');
  h.remove('theirs');
  h.commit({});
  const since = pathsSince(h.dir, verified, h.tipOf('t'));
  expect([...since.changed].sort()).toEqual(['other', 'theirs']);
  expect(since.removed).toBe(true);
});

it('risk:data-loss a change of main to a file the branch had removed, dropped by a merge after the verified commit, is a later removal', () => {
  const h = start();
  h.remove('f');
  const verified = h.commit({ g: 'g1\n' });
  h.on('main');
  h.commit({ f: 'f2\n' });
  h.on('t');
  h.stopMerge('main');
  h.remove('f');
  h.commit({});
  expect(pathsSince(h.dir, verified, h.tipOf('t')).removed).toBe(true);
});

it('risk:data-loss a merge of an unrelated history that leaves out one of its files is a later removal, and no error', () => {
  const h = start();
  const verified = h.commit({ g: 'g1\n' });
  h.git('switch', '-q', '--orphan', 'alone');
  h.commit({ theirs: 'theirs\n' });
  h.on('t');
  h.git('merge', '-q', '--no-ff', '--no-commit', '--allow-unrelated-histories', 'alone');
  h.remove('theirs');
  h.commit({});
  expect(pathsSince(h.dir, verified, h.tipOf('t')).removed).toBe(true);
});

it('risk:data-loss a removal by a commit after the verified commit is among the later removals', () => {
  const h = start();
  const verified = h.commit({ g: 'g1\n' });
  h.remove('f');
  const tip = h.commit({});
  expect(pathsSince(h.dir, verified, tip).removed).toBe(true);
});

/** `log` is given to git's `attribute` merge by a committed `.gitattributes`; branch `t` is checked out where `main` stands. */
function given(attribute: 'union' | 'ours'): History {
  const h = history();
  h.git('config', 'merge.ours.driver', 'true');
  h.commit({ '.gitattributes': `log merge=${attribute}\n`, log: 'top\nA\n', x: 'x\n' });
  h.branch('t');
  return h;
}

/** `t` takes the line `A` back, which nobody merges, and `main` adds a line beside it. */
function takenBackBeside(attribute: 'union' | 'ours'): History {
  const h = given(attribute);
  h.commit({ log: 'top\n' });
  h.on('main');
  h.commit({ log: 'top\nA\nB\n' });
  return h;
}

// git's own merge keeps main's text here, so it adds nothing and the branch would go with its only commit
for (const [name, attribute] of [['git’s own union merge', 'union'], ['a merge driver that keeps one side', 'ours']] as const) {
  it(`risk:data-loss a line taken back in a file given to ${name}, which main adds a line to: the first merge conflicts and nothing is proven`, () => {
    keptOnConflict(takenBackBeside(attribute));
  });
}

it('risk:regression a merge=union branch whose file main holds as the branch left it: cleaned', () => {
  const h = given('union');
  h.commit({ log: 'top\nA\nmine\n' });
  squashed(h);
  cleaned(h);
});

it('risk:regression the same after the branch updated from a main that had added to the file', () => {
  const h = given('union');
  h.commit({ log: 'top\nA\nmine\n' });
  h.on('main');
  h.commit({ log: 'top\nA\ntheirs\n' });
  h.on('t');
  h.merge('main');
  squashed(h);
  cleaned(h);
});

it('risk:regression kept although merged: a merge=union file that main also added to before the squash', () => {
  const h = given('union');
  h.commit({ log: 'top\nA\nmine\n' });
  h.on('main');
  h.commit({ log: 'top\nA\ntheirs\n' });
  h.squash('t');
  expect(h.git('show', 'main:log')).toBe('top\nA\ntheirs\nmine\n');
  keptOnConflict(h);
});

/** `t` adds an entry to the `merge=union` file, `removing` the file `x` too; it is squash merged, and `main` then adds an entry of its own. */
function entryAddedAfter(removing: boolean): History {
  const h = given('union');
  if (removing) h.remove('x');
  h.commit({ log: 'top\nA\nmine\n' });
  squashed(h);
  h.on('main');
  h.commit({ log: 'top\nA\nmine\nlater\n' });
  return h;
}

it('risk:regression a merge=union branch is still cleaned after main adds to the file it was merged with', () => {
  const h = entryAddedAfter(false);
  expect(h.adds()).toBe('conflict');
  expect(h.proven()).toBe(true);
});

it('risk:regression kept although merged: the same for a branch that also removed a file, which the second proof never shows', () => {
  keptOnConflict(entryAddedAfter(true));
});

it('risk:data-loss neither an attr.tree setting nor GIT_ATTR_SOURCE brings the committed attributes back', () => {
  const h = takenBackBeside('union');
  h.on('main');
  h.git('config', 'attr.tree', 'HEAD');
  vi.stubEnv('GIT_ATTR_SOURCE', 'HEAD');
  expect(firstMerge(h.dir, 'main', h.tipOf('t')).clean).toBe(false);
});

it('risk:regression the first merge answers the same from the main checkout, a linked worktree and a bare clone', () => {
  const h = takenBackBeside('union');
  const at = (kind: string) => join(made[made.push(mkdtempSync(join(tmpdir(), 'accord-cli-' + kind + '-'))) - 1], 'r');
  const linked = at('linked');
  h.git('worktree', 'add', '-q', '--detach', linked, 'main');
  const bare = at('bare');
  gitRun(h.dir, 'clone', '-q', '--bare', h.dir, bare);
  const tip = h.tipOf('t');
  const answers = [h.dir, linked, bare].map((root) => firstMerge(root, 'main', tip));
  expect(answers[0].clean).toBe(false);
  expect(answers[1]).toEqual(answers[0]);
  expect(answers[2]).toEqual(answers[0]);
});

// Not seen: what no commit sets still decides the first merge.
it('risk:regression not seen: .git/info/attributes still decides the first merge', () => {
  const h = takenBackBeside('union');
  writeFiles(h.dir, { '.git/info/attributes': 'log merge=union\n' });
  expect(firstMerge(h.dir, 'main', h.tipOf('t')).clean).toBe(true);
});

it('risk:regression not seen: merge.default in a git config decides the first merge with no attribute at all', () => {
  const h = takenBackBeside('union');
  h.git('config', 'merge.default', 'union');
  expect(firstMerge(h.dir, 'main', h.tipOf('t')).clean).toBe(true);
});

/** A clone of `h` that holds two commits of each branch: what lies below is cut off. */
function cut(h: History): string {
  const dir = mkdtempSync(join(tmpdir(), 'accord-cli-shallow-'));
  made.push(dir);
  gitRun(dir, 'clone', '-q', '--depth', '2', '--no-single-branch', pathToFileURL(h.dir).href, '.');
  expect(gitRun(dir, 'rev-parse', '--is-shallow-repository').trim()).toBe('true');
  return dir;
}

it('risk:data-loss a shallow clone that cuts off the commit a branch took back: taken back', () => {
  const h = start();
  h.commit({ x: 'x\n' });
  h.on('main');
  const theirs = h.commit({ other: 'other\n' });
  h.squash('t');
  h.on('t');
  h.remove('x');
  h.commit({});
  h.merge(theirs);
  kept(h);
  const dir = cut(h);
  const of = (rev: string) => gitRun(dir, 'rev-parse', rev).trim();
  expect(takesBack(dir, of('origin/t'), 'origin/main', of('origin/main^{tree}'))).toBe(true);
});

it('risk:data-loss a shallow clone, where the merge conflicts: not proven', () => {
  const h = worked();
  h.squash('t');
  h.commit({ f: 'C\n' });
  expect(h.merged()).toBe(true);
  const dir = cut(h);
  expect(blobsOnRef(dir, gitRun(dir, 'rev-parse', 'origin/t').trim(), 'origin/main')).toBe(false);
});

it('risk:regression a shallow clone is not refused by the first merge', () => {
  const h = start();
  h.commit({ f: 'f1\n' });
  squashed(h);
  const dir = cut(h);
  const of = (rev: string) => gitRun(dir, 'rev-parse', rev).trim();
  expect(firstMerge(dir, 'origin/main', of('origin/t'))).toEqual({ clean: true, tree: of('origin/main^{tree}') });
});

/**
 * `commits` commits on `t` that each rewrite line 2 of `big`, `files` files that only main has, `t` taking main in, a squash merge and main editing
 * that line. One `git fast-import` writes it all, with no checkout.
 */
function large(h: History, commits: number, files: number) {
  let at = 1_600_001_000;
  const data = (text: string) => `data ${text.length}\n${text}\n`;
  const commit = (name: string, head: string, changes: string) => `commit refs/heads/${name}\ncommitter fixture <fixture@example.invalid> ${at++} +0000\ndata 2\nc\n${head}${changes}`;
  const big = (line: string) => `M 100644 inline big\n${data(lines({ 2: line }))}`;
  const theirs = Array.from({ length: files }, (_, i) => `M 100644 :1 main/f${i}\n`).join('');
  let input = `blob\nmark :1\n${data('main\n')}`;
  for (let i = 1; i <= commits; i++) input += commit('t', i === 1 ? 'from refs/heads/t^0\n' : '', big(`A${i}`));
  input += commit('main', 'from refs/heads/main^0\n', theirs);
  input += commit('t', 'merge refs/heads/main\n', theirs);
  input += commit('main', '', big(`A${commits}`));
  input += commit('main', '', big('M'));
  execFileSync('git', ['fast-import', '--quiet'], { cwd: h.dir, input, stdio: ['pipe', 'pipe', 'pipe'] });
}

it('risk:resource files that only main brought do not grow what is asked of diff-tree', () => {
  const h = start();
  large(h, 300, 3000);
  let bytes = 0;
  spawnLog.after = (args, options) => {
    if (args[0] === 'diff-tree') bytes += execFileSync('git', args, { cwd: h.dir, input: (options as { input: string }).input, maxBuffer: 64 * 1024 * 1024 }).length;
  };
  const tip = h.tipOf('t');
  spawnLog.on = true;
  expect(blobsOnRef(h.dir, tip, 'main')).toBe(true);
  spawnLog.on = false;
  expect(bytes).toBeGreaterThan(0);
  expect(bytes).toBeLessThan(200_000);
});
