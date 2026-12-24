// Phase 08.9 D-07, split from worktree-clean.test.ts: merged and done clean, the fetch and its ssh settings, and non-ticket branches of `accord worktree clean` (ST-LN-7, ST-LN-20, ST-LN-87).
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { sideBranchSubject } from '@accord-dev/accord-core';
import { afterEach, expect, it, vi } from 'vitest';
import * as limit from '../src/commands/fetch-limit.js';
import { nextLine } from '../src/commands/next-action.js';
import * as proc from '../src/load/proc.js';
import { CONFIG } from '../../../test/helpers/lane.js';
import { spawnLog } from './helpers/git-spawns.js';
import { commitMsg, gitRun, run, writeFiles } from './helpers/repo.js';
import { clone, copy, DEAD, doneOnRemote, dropOnRemote, has, lines, pushMain, readHolds, recorder, sha, ticketWorktree, useSandboxes, withAction, worktreeAndSshRemote, writeHolds } from './helpers/worktree.js';

vi.mock('../src/load/proc.js', async (orig) => {
  const real = await orig<typeof import('../src/load/proc.js')>();
  return { ...real, processTable: vi.fn(real.processTable) };
});
vi.mock('../src/commands/fetch-limit.js', async (orig) => {
  const real = await orig<typeof import('../src/commands/fetch-limit.js')>();
  return { ...real, fetchLimitMs: vi.fn(real.fetchLimitMs), cleanBudgetMs: vi.fn(real.cleanBudgetMs) };
});
vi.mock('node:child_process', async (orig) => (await import('./helpers/git-spawns.js')).wrapChildProcess(await orig<typeof import('node:child_process')>()));
// Linux and macOS answer ENOTDIR for a read under a plain file, Windows answers ENOENT: the one stray file of these tests gets the POSIX answer on every machine
vi.mock('node:fs', async (orig) => {
  const real = await orig<typeof import('node:fs')>();
  const readFileSync = ((path: Parameters<typeof real.readFileSync>[0], ...rest: never[]) => {
    if (String(path).replaceAll('\\', '/').endsWith('/worktrees/.DS_Store/BISECT_START')) throw Object.assign(new Error('ENOTDIR: not a directory'), { code: 'ENOTDIR' });
    return real.readFileSync(path, ...rest);
  }) as typeof real.readFileSync;
  return { ...real, readFileSync };
});

afterEach(() => {
  vi.mocked(limit.cleanBudgetMs).mockReset();
  spawnLog.on = false;
  spawnLog.after = undefined;
  spawnLog.fail = undefined;
  spawnLog.calls = [];
});

useSandboxes([
  {},
  { tickets: ['ST-9', 'ST-10'] },
]);

it('risk:complex-branching a failed fetch is said and the refs in the clone are judged', async () => {
  const c = copy();
  c.git('worktree', 'add', '-q', '-b', 't/ST-9', c.sibling('ST-9'), 'origin/main');
  const b9 = sha(c, 't/ST-9');
  doneOnRemote(c, ['ST-9']);
  c.git('fetch', '-q', 'origin');
  c.git('remote', 'set-url', 'origin', c.remote + '-missing');
  const { code, out } = await run(['worktree', 'clean'], c.root, {});
  expect(code).toBe(0);
  const l = lines(out);
  expect(l[0].startsWith('fetch from origin failed, judging against the refs already in this clone')).toBe(true);
  expect(l[1]).toBe(withAction(`removed ${c.sibling('ST-9')}`));
  expect(l).toHaveLength(3);
  expect(l[2]).toBe(withAction(`deleted t/ST-9 (was ${b9})`));
});

it('risk:complex-branching clean with no origin prints nothing and a failed fetch with no ticket branch prints only that', async () => {
  const d = copy();
  d.git('worktree', 'add', '-q', '-b', 't/ST-9', d.sibling('ST-9'), 'origin/main');
  d.git('remote', 'remove', 'origin');
  expect((await run(['worktree', 'clean'], d.root, {})).out).toBe('');
  const e = copy();
  e.git('remote', 'set-url', 'origin', e.remote + '-missing');
  const eOut = lines((await run(['worktree', 'clean'], e.root, {})).out);
  expect(eOut).toHaveLength(1);
  expect(eOut[0].startsWith('fetch from origin failed, judging against the refs already in this clone')).toBe(true);
});

it('risk:data-loss clean keeps unpushed commits and new files that git status config would hide', async () => {
  const c = copy({ tickets: ['ST-9', 'ST-10'] });
  ticketWorktree(c, 'ST-9');
  ticketWorktree(c, 'ST-10');
  doneOnRemote(c, ['ST-9', 'ST-10']);
  writeFiles(c.sibling('ST-9'), { 'more.txt': 'more\n' });
  gitRun(c.sibling('ST-9'), 'add', '-A');
  gitRun(c.sibling('ST-9'), 'commit', '-q', '-m', 'unpushed');
  c.git('config', 'status.showUntrackedFiles', 'no');
  writeFileSync(`${c.sibling('ST-10')}/new.txt`, 'new');
  const { code, out } = await run(['worktree', 'clean'], c.root, {});
  expect(code).toBe(0);
  expect(lines(out)).toEqual([withAction(`kept ${c.sibling('ST-10')}: uncommitted work`), withAction(`kept t/ST-10: checked out in ${c.sibling('ST-10')}`), withAction('kept t/ST-9: it has commits after its verified commit')]);
  expect(existsSync(`${c.sibling('ST-10')}/new.txt`)).toBe(true);
  expect(existsSync(c.sibling('ST-9'))).toBe(true);

  const d = copy();
  ticketWorktree(d, 'ST-9');
  doneOnRemote(d, ['ST-9']);
  const r = await run(['worktree', 'clean'], d.sibling('ST-9'), {});
  expect(lines(r.out)).toEqual([withAction(`kept ${d.sibling('ST-9')}: this session's worktree`), withAction(`kept t/ST-9: checked out in ${d.sibling('ST-9')}`)]);
  expect(existsSync(d.sibling('ST-9'))).toBe(true);
});

it('risk:complex-branching a worktree remove that fails is named truthfully', async () => {
  const c = clone();
  ticketWorktree(c, 'ST-9');
  doneOnRemote(c, ['ST-9']);
  writeHolds(c, { 'ST-9': DEAD });
  vi.mocked(proc.processTable).mockReturnValue([{ pid: process.pid, ppid: 1, start: 'self' }]);
  c.git('worktree', 'lock', c.sibling('ST-9'));
  const r = await run(['worktree', 'clean'], c.root, {});
  expect(r.code).toBe(0);
  expect(lines(r.out)).toHaveLength(2);
  expect(r.out.startsWith(`kept ${c.sibling('ST-9')}: git worktree remove failed: `)).toBe(true);
  expect(lines(r.out)[1]).toBe(withAction(`kept t/ST-9: checked out in ${c.sibling('ST-9')}`));
  expect(c.git('worktree', 'list', '--porcelain')).toContain(`worktree ${c.sibling('ST-9')}\n`);
  expect(Object.keys(readHolds(c))).toEqual(['ST-9']);
});

it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)('risk:complex-branching a worktree remove that fails part way removes it in part and names what is left', async () => {
  const d = clone();
  ticketWorktree(d, 'ST-9', 'sub/f.txt');
  const t = doneOnRemote(d, ['ST-9']);
  writeHolds(d, { 'ST-9': DEAD });
  vi.mocked(proc.processTable).mockReturnValue([{ pid: process.pid, ppid: 1, start: 'self' }]);
  chmodSync(`${d.sibling('ST-9')}/sub`, 0o555);
  const sha9d = sha(d, 't/ST-9');
  try {
    const q = await run(['worktree', 'clean'], d.root, {});
    expect(lines(q.out)).toHaveLength(3);
    expect(lines(q.out)[0]!.startsWith(`kept ${d.sibling('ST-9')}: `)).toBe(true);
    expect(lines(q.out)[1]).toBe(withAction(`deleted t/ST-9 (was ${sha9d})`));
    expect(lines(q.out)[2]).toBe(withAction(`deleted origin/t/ST-9 (was ${t['ST-9']})`));
    expect(existsSync(`${d.sibling('ST-9')}/sub/f.txt`)).toBe(true);
    expect(d.git('worktree', 'list', '--porcelain')).not.toContain(d.sibling('ST-9'));
    expect(Object.keys(readHolds(d))).toEqual([]);
  } finally {
    chmodSync(`${d.sibling('ST-9')}/sub`, 0o755);
  }
});

it('risk:complex-branching clean prunes a worktree whose folder was deleted by hand', async () => {
  const c = clone({ tickets: ['ST-9', 'ST-10'] });
  for (const id of ['ST-9', 'ST-10']) c.git('worktree', 'add', '-q', '-b', `t/${id}`, c.sibling(id), 'origin/main');
  rmSync(c.sibling('ST-9'), { recursive: true, force: true });
  const reason = /^prunable (.*)$/m.exec(c.git('worktree', 'list', '--porcelain'))?.[1] ?? 'no reason given';
  const base = sha(c, 'origin/main');
  doneOnRemote(c, ['ST-9', 'ST-10']);
  const { code, out } = await run(['worktree', 'clean'], c.root, {});
  expect(code).toBe(0);
  expect(lines(out)).toEqual([
    `pruned ${c.sibling('ST-9')}: ${reason} - ${nextLine('pruned')}`,
    withAction(`removed ${c.sibling('ST-10')}`),
    withAction(`deleted t/ST-10 (was ${base})`),
    withAction(`deleted t/ST-9 (was ${base})`),
  ]);
  expect(out).not.toContain('repair');
  expect(c.git('worktree', 'list', '--porcelain')).not.toMatch(/^prunable/m);
  expect(() => c.git('rev-parse', '--verify', '-q', 'refs/heads/t/ST-9')).toThrow();
});

it('risk:security a configured core.sshCommand survives the fetch in clean and gains BatchMode', async () => {
  const c = clone();
  worktreeAndSshRemote(c);
  const rec = recorder(c);
  c.git('config', 'core.sshCommand', `"${rec.file}" mykey`);
  const { code } = await run(['worktree', 'clean'], c.root, {});
  expect(code).toBe(0);
  expect(rec.seen()).toMatch(/^mykey -o BatchMode=yes /);
});

it('risk:security a GIT_SSH program is still the one the fetch in clean calls', async () => {
  const c = clone();
  worktreeAndSshRemote(c);
  const rec = recorder(c, 'plink');
  vi.stubEnv('GIT_SSH', rec.file);
  vi.stubEnv('GIT_SSH_COMMAND', undefined);
  try {
    expect((await run(['worktree', 'clean'], c.root, {})).code).toBe(0);
  } finally {
    vi.unstubAllEnvs();
  }
  expect(rec.seen()).toContain('example.invalid');
  expect(rec.seen()).not.toContain('BatchMode');
});

it('risk:security a core.sshCommand that is not OpenSSH is called without BatchMode', async () => {
  const c = clone();
  worktreeAndSshRemote(c);
  const rec = recorder(c, 'wrapper');
  c.git('config', 'core.sshCommand', `"${rec.file}" mykey`);
  expect((await run(['worktree', 'clean'], c.root, {})).code).toBe(0);
  expect(rec.seen()).toMatch(/^mykey .*example\.invalid/);
  expect(rec.seen()).not.toContain('BatchMode');
});

it('risk:data-loss a stale holds lock keeps a merged clean worktree, names it, and clean exits 0', async () => {
  const c = copy({ tickets: ['ST-9', 'ST-10'] });
  ticketWorktree(c, 'ST-9');
  ticketWorktree(c, 'ST-10');
  doneOnRemote(c, ['ST-9', 'ST-10']);
  mkdirSync(`${c.root}/.git/accord`, { recursive: true });
  writeFileSync(`${c.root}/.git/accord/holds.lock`, '');
  const { code, out } = await run(['worktree', 'clean'], c.root, {});
  expect(code).toBe(0);
  expect(existsSync(c.sibling('ST-9'))).toBe(true);
  expect(existsSync(c.sibling('ST-10'))).toBe(true);
  expect(lines(out)).toHaveLength(4);
  for (const id of ['ST-9', 'ST-10']) {
    expect(out).toContain(`kept ${c.sibling(id)}: `);
    expect(out).toContain(withAction(`kept t/${id}: checked out in ${c.sibling(id)}`));
  }
  expect(out).toContain('holds.lock');
});

it('risk:data-loss a holds file that is not a JSON object keeps a merged clean worktree and clean exits 0', async () => {
  const c = copy({ tickets: ['ST-9', 'ST-10'] });
  ticketWorktree(c, 'ST-9');
  ticketWorktree(c, 'ST-10');
  doneOnRemote(c, ['ST-9', 'ST-10']);
  mkdirSync(`${c.root}/.git/accord`, { recursive: true });
  writeFileSync(`${c.root}/.git/accord/holds`, '[]');
  const r = await run(['worktree', 'clean'], c.root, {});
  expect(r.code).toBe(0);
  expect(existsSync(c.sibling('ST-9'))).toBe(true);
});

it('risk:data-loss accord worktree clean leaves a live task worktree and its branch (ST-LN-92 92-ac-2)', async () => {
  const c = copy();
  ticketWorktree(c, 'ST-9');
  // made with git as `accord worktree task open` would (the running version is below the 0.6.0 cut-off until the release); its commit is in no other branch
  const task = `${c.sibling('ST-9')}+t2`;
  gitRun(c.sibling('ST-9'), 'worktree', 'add', '-q', '-b', 'accord-task/ST-9/2', task, 'HEAD');
  writeFiles(task, { 'task2.txt': 'task 2\n' });
  const work = commitMsg(task, 'task 2');
  doneOnRemote(c, ['ST-9']);
  const { code, out } = await run(['worktree', 'clean'], c.root, {});
  expect(code).toBe(0);
  expect(lines(out)).toContain(withAction(`removed ${c.sibling('ST-9')}`));
  expect(existsSync(c.sibling('ST-9'))).toBe(false);
  expect(existsSync(task)).toBe(true);
  expect(c.git('rev-parse', 'refs/heads/accord-task/ST-9/2').trim()).toBe(work);
  expect(readFileSync(`${task}/task2.txt`, 'utf8')).toBe('task 2\n');
  expect(out).not.toContain('accord-task/');
});

it('risk:data-loss the clean removes merged non-ticket branches and keeps unmerged ones (ST-LN-87 7-ac-12)', async () => {
  const c = copy();
  // seven branches, each with one commit of its own, all pushed
  const names = ['backlog/a', 'fix/b', 'release/c', 'backlog/d', 'fix/e', 'ci/x', 'pr1'];
  for (const n of names) {
    c.git('switch', '-q', '-c', n, 'main');
    writeFiles(c.root, { [`${n.replace('/', '-')}.txt`]: n + '\n' });
    c.git('add', '-A');
    c.git('commit', '-q', '-m', n);
    c.git('push', '-q', 'origin', n);
    c.git('switch', '-q', 'main');
  }
  // a teammate merges all but backlog/d: a merge commit for most, a squash for fix/b
  const o = c.otherClone();
  gitRun(o, 'fetch', '-q', 'origin');
  for (const n of ['backlog/a', 'release/c', 'fix/e', 'ci/x', 'pr1']) gitRun(o, 'merge', '-q', '--no-ff', '-m', 'merge ' + n, `origin/${n}`);
  gitRun(o, 'merge', '--squash', '-q', 'origin/fix/b');
  commitMsg(o, 'squash fix/b');
  gitRun(o, 'push', '-q', 'origin', 'main');
  // release/c is checked out in an agent folder; fix/e is checked out in one that holds an uncommitted file
  const agent = `${c.root}/.claude/worktrees/agent-1`;
  const held = `${c.root}/.claude/worktrees/agent-2`;
  c.git('worktree', 'add', '-q', agent, 'release/c');
  c.git('worktree', 'add', '-q', held, 'fix/e');
  writeFileSync(`${held}/new.txt`, 'new');
  const at = Object.fromEntries(names.map((n) => [n, sha(c, `refs/heads/${n}`)]));
  const { code, out } = await run(['worktree', 'clean'], c.root, {});
  expect(code).toBe(0);
  expect(lines(out).sort()).toEqual(
    [
      withAction(`removed ${agent}`),
      withAction(`deleted backlog/a: merged into origin/main (was ${at['backlog/a']})`),
      withAction(`deleted fix/b: merged into origin/main (was ${at['fix/b']})`),
      withAction(`deleted release/c: merged into origin/main (was ${at['release/c']})`),
      withAction('kept backlog/d: it has commits origin/main lacks'),
      withAction(`kept ${held}: uncommitted work`),
      withAction(`kept fix/e: checked out in ${held}`),
    ].sort(),
  );
  for (const n of ['backlog/a', 'fix/b', 'release/c']) expect(has(c.root, `refs/heads/${n}`), n).toBe(false);
  for (const n of ['backlog/d', 'fix/e', 'ci/x', 'pr1']) expect(has(c.root, `refs/heads/${n}`), n).toBe(true);
  expect(existsSync(agent)).toBe(false);
  expect(existsSync(`${held}/new.txt`)).toBe(true);
  // no remote branch is deleted, and the two other names are never mentioned
  for (const n of names) expect(has(c.remote, `refs/heads/${n}`), `origin ${n}`).toBe(true);
  expect(out).not.toContain('ci/x');
  expect(out).not.toContain('pr1');
}, 120_000);

it('risk:data-loss the clean keeps a fresh branch with no commit of its own, and its worktree (ST-LN-87 7-ac-12)', async () => {
  const c = copy();
  // cut from origin's default branch, nothing edited yet: one branch at its tip, one cut before another commit landed there
  const rel = `${c.root}/.claude/worktrees/agent-rel`;
  const fix = `${c.root}/.claude/worktrees/agent-fix`;
  c.git('worktree', 'add', '-q', '-b', 'release/0.8.0', rel, 'origin/main');
  c.git('worktree', 'add', '-q', '-b', 'fix/old', fix, 'origin/main');
  pushMain(c, 'later.txt', 'later\n');
  const at = { rel: sha(c, 'refs/heads/release/0.8.0'), fix: sha(c, 'refs/heads/fix/old') };
  const { code, out } = await run(['worktree', 'clean'], c.root, {});
  expect(code).toBe(0);
  expect(lines(out)).toEqual(expect.arrayContaining([withAction('kept release/0.8.0: it has no commit of its own'), withAction('kept fix/old: it has no commit of its own')]));
  expect(lines(out).filter((l) => /^(deleted|removed) /.test(l))).toEqual([]);
  for (const n of ['release/0.8.0', 'fix/old']) expect(has(c.root, `refs/heads/${n}`), n).toBe(true);
  expect(sha(c, 'refs/heads/release/0.8.0')).toBe(at.rel);
  expect(sha(c, 'refs/heads/fix/old')).toBe(at.fix);
  expect(existsSync(rel)).toBe(true);
  expect(existsSync(fix)).toBe(true);
}, 120_000);

it('risk:regression the clean deletes a branch with no commit of its own that no worktree has, and leaves origin alone', async () => {
  const c = copy();
  // one cut before another commit landed on the default branch, three at its tip
  c.git('branch', 'release/old', 'origin/main');
  pushMain(c, 'later.txt', 'later\n');
  c.git('fetch', '-q', 'origin');
  const names = ['release/old', 'backlog/z', 'fix/z', 'release/z'];
  for (const n of names.slice(1)) c.git('branch', n, 'origin/main');
  c.git('push', '-q', 'origin', ...names);
  // a branch with a commit of its own that a teammate merged with a merge commit is deleted as before
  c.git('switch', '-q', '-c', 'backlog/a', 'main');
  writeFiles(c.root, { 'backlog-a.txt': 'a\n' });
  c.git('add', '-A');
  c.git('commit', '-q', '-m', 'backlog/a');
  c.git('push', '-q', 'origin', 'backlog/a');
  c.git('switch', '-q', 'main');
  const o = c.otherClone();
  gitRun(o, 'fetch', '-q', 'origin');
  gitRun(o, 'merge', '-q', '--no-ff', '-m', 'merge backlog/a', 'origin/backlog/a');
  gitRun(o, 'push', '-q', 'origin', 'main');
  const all = [...names, 'backlog/a'];
  const at = Object.fromEntries(all.map((n) => [n, sha(c, `refs/heads/${n}`)]));
  const expected = all.map((n) => withAction(`deleted ${n}: merged into origin/main (was ${at[n]})`)).sort();
  const dry = await run(['worktree', 'clean', '--dry-run'], c.root, {});
  expect(dry.code).toBe(0);
  expect(lines(dry.out).sort()).toEqual(expected);
  for (const n of all) expect(sha(c, `refs/heads/${n}`), n).toBe(at[n]);
  const { code, out } = await run(['worktree', 'clean'], c.root, {});
  expect(code).toBe(0);
  expect(lines(out).sort()).toEqual(expected);
  for (const n of all) expect(has(c.root, `refs/heads/${n}`), n).toBe(false);
  for (const n of all) expect(sha(c, `refs/remotes/origin/${n}`), n).toBe(at[n]);
  for (const n of all) expect(has(c.remote, `refs/heads/${n}`), `origin ${n}`).toBe(true);
}, 120_000);

it('risk:data-loss the clean keeps a branch with no commit of its own that the main checkout stands on', async () => {
  const c = copy();
  c.git('switch', '-q', '-c', 'fix/z', 'origin/main');
  const at = sha(c, 'refs/heads/fix/z');
  const { code, out } = await run(['worktree', 'clean'], c.root, {});
  expect(code).toBe(0);
  expect(lines(out)).toEqual([withAction('kept fix/z: it has no commit of its own')]);
  expect(sha(c, 'refs/heads/fix/z')).toBe(at);
}, 120_000);

/** A detached worktree stopped in a rebase of fix/z, which has no commit the default branch lacks. */
function rebasing() {
  const c = copy();
  pushMain(c, 'later.txt', 'later\n');
  c.git('fetch', '-q', 'origin');
  const path = `${c.root}/.claude/worktrees/agent-1`;
  c.git('worktree', 'add', '-q', '-b', 'fix/z', path, 'origin/main');
  const at = sha(c, 'refs/heads/fix/z');
  try {
    gitRun(path, 'rebase', '-q', '--force-rebase', '--exec', 'false', 'HEAD~1');
  } catch {
    // the exec line fails on purpose, leaving the rebase stopped
  }
  return { c, path, at };
}

it('risk:data-loss the clean keeps a branch with no commit of its own that a detached worktree is rebasing', async () => {
  const { c, path, at } = rebasing();
  const { code, out } = await run(['worktree', 'clean'], c.root, {});
  expect(code).toBe(0);
  expect(lines(out)).toEqual([withAction(`kept fix/z: being rebased in ${path}`)]);
  expect(sha(c, 'refs/heads/fix/z')).toBe(at);
  gitRun(path, 'rebase', '--abort');
}, 120_000);

it('risk:data-loss a session start keeps such a branch while the folder of a detached worktree is missing', async () => {
  const { c, path, at } = rebasing();
  // the session's clean keeps the record of a missing folder, so nothing can say whether that worktree is rebasing the branch
  rmSync(path, { recursive: true, force: true });
  const r = await run(['hook', 'session-start'], c.root, {}, JSON.stringify({ session_id: 'sess-M', cwd: c.root, source: 'startup' }));
  expect(r.code).toBe(0);
  expect(r.out).toContain(path);
  expect(sha(c, 'refs/heads/fix/z')).toBe(at);
}, 120_000);

it('risk:data-loss the clean keeps a branch that gets a commit between the judgement and the delete', async () => {
  const c = copy();
  c.git('branch', 'fix/z', 'origin/main');
  let later = '';
  spawnLog.fail = (args) => {
    if (later === '' && args[0] === 'update-ref' && args.includes('-d') && args.includes('refs/heads/fix/z')) {
      later = c.git('commit-tree', 'HEAD^{tree}', '-p', 'HEAD', '-m', 'later').trim();
      c.git('update-ref', 'refs/heads/fix/z', later);
    }
    return false;
  };
  spawnLog.on = true;
  const { code, out } = await run(['worktree', 'clean'], c.root, {});
  spawnLog.on = false;
  expect(code).toBe(0);
  expect(later).not.toBe('');
  expect(sha(c, 'refs/heads/fix/z')).toBe(later);
  expect(lines(out)).toHaveLength(1);
  expect(out).toContain('kept fix/z: could not be judged: ');
}, 120_000);

it('risk:regression the clean keeps a side branch a claim template names though it has no commit of its own', async () => {
  const c = copy();
  writeFiles(c.root, { 'accord/config.yml': CONFIG + 'branch: "{type}/{id}"\n' });
  c.git('add', '-A');
  c.git('commit', '-q', '-m', 'name claims by type');
  c.git('commit', '-q', '--allow-empty', '-m', sideBranchSubject('queue', 'ST-77', undefined));
  c.git('push', '-q', 'origin', 'main');
  c.git('branch', 'chore/ST-77', 'origin/main');
  const at = sha(c, 'refs/heads/chore/ST-77');
  const { code, out } = await run(['worktree', 'clean'], c.root, {});
  expect(code).toBe(0);
  expect(lines(out)).toEqual([withAction('kept chore/ST-77: it has no commit of its own')]);
  expect(sha(c, 'refs/heads/chore/ST-77')).toBe(at);
}, 120_000);

/** Three commits on `branch`, cut from the default branch in `dir` and pushed, so that a bisect over them stops at a commit between them. */
function threeCommits(c: ReturnType<typeof copy>, branch: string, dir = c.root): void {
  for (const n of [1, 2, 3]) {
    writeFiles(dir, { [`n${n}.txt`]: n + '\n' });
    gitRun(dir, 'add', '-A');
    gitRun(dir, 'commit', '-q', '-m', `${branch} ${n}`);
  }
  gitRun(dir, 'push', '-q', '-u', 'origin', branch);
}

/** A bisect from `branch` in `dir`, left halfway: HEAD is detached, as a person who is testing a revision has it. */
function halfwayBisect(dir: string, branch: string, good: string): void {
  if (gitRun(dir, 'rev-parse', '--abbrev-ref', 'HEAD').trim() !== branch) gitRun(dir, 'switch', '-q', branch);
  gitRun(dir, 'bisect', 'start');
  gitRun(dir, 'bisect', 'bad');
  gitRun(dir, 'bisect', 'good', good);
  expect(gitRun(dir, 'rev-parse', '--abbrev-ref', 'HEAD').trim()).toBe('HEAD');
}

/** `release/1.0` with three commits of its own, merged into the remote main with a merge commit; the returned commit is where it was cut. */
function mergedRelease(c: ReturnType<typeof copy>): string {
  const base = sha(c, 'main');
  c.git('switch', '-q', '-c', 'release/1.0', 'main');
  threeCommits(c, 'release/1.0');
  c.git('switch', '-q', 'main');
  const o = c.otherClone();
  gitRun(o, 'fetch', '-q', 'origin');
  gitRun(o, 'merge', '-q', '--no-ff', '-m', 'merge release/1.0', 'origin/release/1.0');
  gitRun(o, 'push', '-q', 'origin', 'main');
  return base;
}

it('risk:data-loss the clean keeps a merged branch a worktree is bisecting from and says so', async () => {
  const c = copy();
  const base = mergedRelease(c);
  halfwayBisect(c.root, 'release/1.0', base);
  const { code, out } = await run(['worktree', 'clean'], c.root, {});
  expect(code).toBe(0);
  expect(lines(out)).toEqual([withAction(`kept release/1.0: being bisected in ${c.root}`)]);
  expect(has(c.root, 'refs/heads/release/1.0')).toBe(true);
  c.git('bisect', 'reset');
  expect(c.git('rev-parse', '--abbrev-ref', 'HEAD').trim()).toBe('release/1.0');
}, 120_000);

it('risk:data-loss a session start keeps a branch that a worktree with a missing folder is bisecting from', async () => {
  const c = copy();
  const base = mergedRelease(c);
  const gone = `${c.root}/.claude/worktrees/agent-1`;
  c.git('worktree', 'add', '-q', gone, 'release/1.0');
  halfwayBisect(gone, 'release/1.0', base);
  rmSync(gone, { recursive: true, force: true });
  const { code, out } = await run(['hook', 'session-start'], c.root, {}, JSON.stringify({ session_id: 's-1', cwd: c.root, source: 'startup' }));
  expect(code).toBe(0);
  expect(out).toContain(withAction(`kept release/1.0: being bisected in ${gone}`));
  expect(has(c.root, 'refs/heads/release/1.0')).toBe(true);
}, 120_000);

it('risk:data-loss a typed clean keeps the record of a bisecting worktree whose folder is missing, and the branch', async () => {
  const c = copy();
  const base = mergedRelease(c);
  const gone = `${c.root}/.claude/worktrees/agent-1`;
  const other = `${c.root}/.claude/worktrees/agent-2`;
  c.git('worktree', 'add', '-q', gone, 'release/1.0');
  c.git('worktree', 'add', '-q', '-b', 'other-work', other, 'main');
  halfwayBisect(gone, 'release/1.0', base);
  rmSync(gone, { recursive: true, force: true });
  rmSync(other, { recursive: true, force: true });
  const { code, out } = await run(['worktree', 'clean'], c.root, {});
  expect(code).toBe(0);
  expect(lines(out)).toContain(withAction(`kept ${gone}: its folder is missing and a bisect is in progress there`));
  expect(lines(out).find((l) => l.startsWith(`kept ${other}: `))).toContain('no prune runs while a missing folder holds a bisect');
  expect(lines(out)).toContain(withAction(`kept release/1.0: being bisected in ${gone}`));
  expect(has(c.root, 'refs/heads/release/1.0')).toBe(true);
  expect(c.git('worktree', 'list', '--porcelain')).toContain('agent-1');
}, 120_000);

it('risk:regression a stray file among the worktree records stops no branch from being judged', async () => {
  const c = copy();
  mergedRelease(c);
  c.git('worktree', 'add', '-q', '-b', 'other-work', `${c.root}/.claude/worktrees/agent-1`, 'main');
  writeFileSync(`${c.root}/.git/worktrees/.DS_Store`, 'stray');
  const tip = sha(c, 'refs/heads/release/1.0');
  const { code, out } = await run(['worktree', 'clean'], c.root, {});
  expect(code).toBe(0);
  expect(out).not.toContain('could not be judged');
  expect(lines(out)).toContain(withAction(`deleted release/1.0: merged into origin/main (was ${tip})`));
}, 120_000);

it('risk:data-loss the clean keeps a done ticket branch a worktree is bisecting from, and its origin copy', async () => {
  const c = copy();
  const base = sha(c, 'main');
  c.git('switch', '-q', '-c', 't/ST-9', 'origin/main');
  threeCommits(c, 't/ST-9');
  c.git('switch', '-q', 'main');
  doneOnRemote(c, ['ST-9']);
  halfwayBisect(c.root, 't/ST-9', base);
  const { code, out } = await run(['worktree', 'clean'], c.root, {});
  expect(code).toBe(0);
  expect(lines(out)).toContain(withAction(`kept t/ST-9: being bisected in ${c.root}`));
  expect(has(c.root, 'refs/heads/t/ST-9')).toBe(true);
  expect(has(c.remote, 'refs/heads/t/ST-9')).toBe(true);
}, 120_000);

it('risk:data-loss the clean keeps a dropped ticket branch a worktree is bisecting from, and its origin copy', async () => {
  const c = copy();
  const base = sha(c, 'main');
  c.git('switch', '-q', '-c', 't/ST-9', 'origin/main');
  threeCommits(c, 't/ST-9');
  c.git('switch', '-q', 'main');
  dropOnRemote(c, ['ST-9']);
  halfwayBisect(c.root, 't/ST-9', base);
  const { code, out } = await run(['worktree', 'clean'], c.root, {});
  expect(code).toBe(0);
  expect(lines(out)).toContain(withAction(`kept t/ST-9: being bisected in ${c.root}`));
  expect(has(c.root, 'refs/heads/t/ST-9')).toBe(true);
  expect(has(c.remote, 'refs/heads/t/ST-9')).toBe(true);
}, 120_000);

it('risk:data-loss the clean does not remove a finished ticket worktree in the middle of a bisect', async () => {
  const c = copy();
  const base = sha(c, 'main');
  expect((await run(['worktree', 'open', 'ST-9'], c.root)).code).toBe(0);
  const wt = c.sibling('ST-9');
  threeCommits(c, 't/ST-9', wt);
  doneOnRemote(c, ['ST-9']);
  halfwayBisect(wt, 't/ST-9', base);
  const { code, out } = await run(['worktree', 'clean'], c.root, {});
  expect(code).toBe(0);
  expect(lines(out)).toContain(withAction(`kept ${wt}: it is being bisected`));
  expect(existsSync(wt)).toBe(true);
  expect(has(c.root, 'refs/heads/t/ST-9')).toBe(true);
}, 120_000);

it('risk:data-loss the clean leaves an alias of a branch alone and never deletes the branch it points at', async () => {
  const c = copy();
  c.git('switch', '-q', '-c', 'topic', 'main');
  threeCommits(c, 'topic');
  c.git('switch', '-q', 'main');
  const o = c.otherClone();
  gitRun(o, 'fetch', '-q', 'origin');
  gitRun(o, 'merge', '-q', '--no-ff', '-m', 'merge topic', 'origin/topic');
  gitRun(o, 'push', '-q', 'origin', 'main');
  c.git('symbolic-ref', 'refs/heads/release/current', 'refs/heads/topic');
  const { code, out } = await run(['worktree', 'clean'], c.root, {});
  expect(code).toBe(0);
  expect(out).toBe('');
  expect(has(c.root, 'refs/heads/topic')).toBe(true);
  expect(c.git('symbolic-ref', 'refs/heads/release/current').trim()).toBe('refs/heads/topic');
}, 120_000);

it('risk:data-loss a ticket branch that is an alias is deleted by its own name and the branch it points at stays', async () => {
  const c = copy();
  c.git('switch', '-q', '-c', 't/ST-9', 'origin/main');
  threeCommits(c, 't/ST-9');
  c.git('switch', '-q', 'main');
  doneOnRemote(c, ['ST-9']);
  const tip = sha(c, 't/ST-9');
  c.git('branch', 'topic', tip);
  c.git('symbolic-ref', 'refs/heads/t/ST-9', 'refs/heads/topic');
  const { code } = await run(['worktree', 'clean'], c.root, {});
  expect(code).toBe(0);
  expect(sha(c, 'refs/heads/topic')).toBe(tip);
  expect(has(c.root, 'refs/heads/t/ST-9')).toBe(false);
}, 120_000);

it('risk:data-loss every delete of a local branch in the CLI sources names --no-deref', () => {
  const dir = new URL('../src/commands/', import.meta.url);
  const deletes = readdirSync(dir)
    .filter((f) => f.endsWith('.ts'))
    .flatMap((f) => readFileSync(new URL(f, dir), 'utf8').split('\n').filter((l) => /'update-ref'.*'-d'.*'refs\/heads\/'/.test(l)));
  expect(deletes.length).toBeGreaterThanOrEqual(5);
  for (const line of deletes) expect(line).toContain("'--no-deref'");
});

it('risk:data-loss the clean keeps a branch with no commit of its own that a worktree is bisecting from', async () => {
  const c = copy();
  const base = sha(c, 'main');
  for (const n of ['one', 'two', 'three']) pushMain(c, `${n}.txt`, n + '\n');
  c.git('fetch', '-q', 'origin');
  c.git('branch', 'release/1.0', 'origin/main');
  pushMain(c, 'later.txt', 'later\n');
  halfwayBisect(c.root, 'release/1.0', base);
  const { code, out } = await run(['worktree', 'clean'], c.root, {});
  expect(code).toBe(0);
  expect(lines(out)).toEqual([withAction(`kept release/1.0: being bisected in ${c.root}`)]);
  expect(has(c.root, 'refs/heads/release/1.0')).toBe(true);
  c.git('bisect', 'reset');
}, 120_000);

it('risk:data-loss the clean never deletes the default branch through an alias of it', async () => {
  const c = copy();
  c.git('symbolic-ref', 'refs/heads/release/current', 'refs/heads/main');
  c.git('switch', '-q', '-c', 'work');
  const at = sha(c, 'refs/heads/main');
  const r = await run(['hook', 'session-start'], c.root, {}, JSON.stringify({ session_id: 's-1', cwd: c.root, source: 'startup' }));
  expect(r.code).toBe(0);
  expect(sha(c, 'refs/heads/main')).toBe(at);
  expect(c.git('symbolic-ref', 'refs/heads/release/current').trim()).toBe('refs/heads/main');
}, 120_000);
