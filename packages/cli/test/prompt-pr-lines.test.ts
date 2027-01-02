// Text typed after /accord meets the pull requests that wait for the person first: the prompt-expansion hook adds their lines as context beside what was typed, and a session that /accord wakes has them at the end of its
// context. A bare /accord adds none, since its dashboard prints them. `gh` is intercepted (a recorded argument array, never a spawn); git stays real in temporary sandboxes and its processes are counted.
import { mkdtempSync, readFileSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { COLLEAGUE, fakeGh, ghFailed, ghMissing, ghTimedOut, githubRepo, inboxAnswer, localOriginOf, ORIGIN } from './helpers/gh-inbox.js';
import { spawnLog } from './helpers/git-spawns.js';
import { cleanup, commitMsg, gitRun, run, writeFiles } from './helpers/repo.js';

const gh = vi.hoisted(() => ({
  answer: (() => '') as (args: string[], timeout?: number) => string | Error,
}));
vi.mock('node:child_process', async (importOriginal) => {
  const counted = (await import('./helpers/git-spawns.js')).wrapChildProcess(await importOriginal<typeof import('node:child_process')>());
  return {
    ...counted,
    execFileSync: (file: string, args: string[], opts: { timeout?: number }) => {
      if (file !== 'gh') return (counted.execFileSync as unknown as (...a: unknown[]) => unknown)(file, args, opts);
      const out = gh.answer(args, opts.timeout);
      if (out instanceof Error) throw out;
      return out;
    },
  };
});

const dirs: string[] = [];
afterEach(() => {
  gh.answer = () => '';
  spawnLog.on = false;
  spawnLog.calls = [];
  while (dirs.length > 0) cleanup(dirs.pop() as string);
});

/** Install a fake `gh` that gives `reply` to every call. */
function answering(reply: string | Error): ReturnType<typeof fakeGh> {
  const fake = fakeGh(reply);
  gh.answer = fake.answer;
  return fake;
}

const waiting = (): string => inboxAnswer({ mine: [{ number: 12, head: 't/T-1', threads: [{ id: 101, by: COLLEAGUE }] }] });
const LINE = 'PR #12 (T-1): 1 unhandled item -> /accord-resolve-pr 12';
const context = (text: string): string => JSON.stringify({ hookSpecificOutput: { hookEventName: 'UserPromptExpansion', additionalContext: text } }) + '\n';

/** The prompt hook for a typed `/accord <args>` in `cwd`, with the git processes it started. */
async function typed(cwd: string, args: string, more: Record<string, string> = {}): Promise<{ code: number; out: string; err: string; git: string[][] }> {
  const stdin = JSON.stringify({ cwd, session_id: 's-1', command_name: 'accord', command_args: args, ...more });
  spawnLog.calls = [];
  spawnLog.on = true;
  try {
    const r = await run(['hook', 'prompt-expansion'], cwd, {}, stdin);
    return { ...r, git: spawnLog.calls.map((c) => [...c]) };
  } finally {
    spawnLog.on = false;
  }
}

/** The same repository with an origin on no GitHub, which gives the read nothing to do. */
async function withoutGitHub<T>(repo: string, act: () => Promise<T>): Promise<T> {
  gitRun(repo, 'remote', 'set-url', 'origin', localOriginOf(repo));
  try {
    return await act();
  } finally {
    gitRun(repo, 'remote', 'set-url', 'origin', ORIGIN);
  }
}

/** What a hook leaves `gh` of its 4.5 s for the whole read: less than that by what the git reads before it took. */
const hookLimit = (ms: number | undefined): boolean => ms !== undefined && ms > 2000 && ms <= 4500;

it('risk:regression text typed after /accord comes with the lines of what waits, and nothing else', async () => {
  const repo = githubRepo(dirs);
  for (const args of ['fix the login', 'queue an idea', 'continue', 'pick-up the export ticket']) {
    const fake = answering(waiting());
    const r = await typed(repo, args);
    expect([r.code, r.out, r.err], args).toEqual([0, context(LINE), '']);
    expect(fake.calls.map((c) => hookLimit(c.timeout)), args).toEqual([true]);
  }

  // a pull request that asks for the person's review is named with its question
  answering(inboxAnswer({ asked: [15] }));
  expect((await typed(repo, 'fix the login')).out).toBe(context('PR #15 asks for your review -> /accord-review-pr 15\nask the owner, before any new work, whether to review them now'));
}, 120_000);

it('risk:regression nothing waiting, a failed read and another host answer exactly {}', async () => {
  const repo = githubRepo(dirs);
  const ORIGIN_READ = [['config', '--local', '--get', 'remote.origin.url']];
  const quiet = answering(inboxAnswer());
  const r = await typed(repo, 'fix the login');
  expect([r.code, r.out, r.err]).toEqual([0, '{}\n', '']);
  // with nothing waiting the repository is not loaded: one git process and one gh process
  expect(r.git).toEqual(ORIGIN_READ);
  expect(quiet.calls).toHaveLength(1);

  const cases: [string, string | Error][] = [
    ['gh not installed', ghMissing()],
    ['gh logged out', ghFailed('To get started with GitHub CLI, please run:  gh auth login\n')],
    ['gh over its limit', ghTimedOut()],
    ['an answer that is not JSON', 'run this'],
  ];
  for (const [name, reply] of cases) {
    const fake = answering(reply);
    const failed = await typed(repo, 'fix the login');
    expect([failed.code, failed.out, failed.err], name).toEqual([0, '{}\n', '']);
    expect(fake.calls, name).toHaveLength(1);
  }

  const remote = localOriginOf(repo);
  const other = 'https://gitlab.example.com/acme/app.git';
  gitRun(repo, 'config', '--add', `url.${remote}.insteadOf`, other);
  gitRun(repo, 'remote', 'set-url', 'origin', other);
  const unused = answering(waiting());
  const elsewhere = await typed(repo, 'fix the login');
  expect([elsewhere.code, elsewhere.out, elsewhere.err]).toEqual([0, '{}\n', '']);
  expect(unused.calls).toEqual([]);
}, 120_000);

it('risk:resource a clone whose config names no github.com starts no process for typed text', async () => {
  const repo = githubRepo(dirs);
  const remote = localOriginOf(repo);
  gitRun(repo, 'config', '--remove-section', `url.${remote}`);
  gitRun(repo, 'remote', 'set-url', 'origin', remote);
  const fake = answering(waiting());
  const r = await typed(repo, 'fix the login');
  expect([r.code, r.out, r.err]).toEqual([0, '{}\n', '']);
  expect(r.git).toEqual([]);
  expect(fake.calls).toEqual([]);
}, 120_000);

it('risk:availability a repository that cannot be loaded once something waits answers {} and never blocks', async () => {
  const repo = githubRepo(dirs);
  cleanup(join(repo, 'accord'));
  const fake = answering(waiting());
  const r = await typed(repo, 'fix the login');
  expect([r.code, r.out, r.err]).toEqual([0, '{}\n', '']);
  expect(fake.calls).toHaveLength(1);
}, 120_000);

it('risk:regression a bare /accord, a subagent, another command and a switched-off clone make no gh call', async () => {
  const repo = githubRepo(dirs);
  const fake = answering(waiting());
  const calls: [string, Record<string, string>][] = [
    ['', {}],
    ['   ', {}],
    ['fix the login', { agent_id: 'a-1' }],
    ['continue T-1', { agent_id: 'a-1' }],
    ['fix the login', { command_name: 'accord-upgrade' }],
    ['continue T-1', { command_name: 'accord-new' }],
  ];
  for (const [args, more] of calls) {
    const r = await typed(repo, args, more);
    expect([r.code, r.out, r.err], `${args} ${JSON.stringify(more)}`).toEqual([0, '{}\n', '']);
  }

  expect((await run(['off'], repo)).code).toBe(0);
  const woke = await typed(repo, 'fix the login');
  expect(woke.code, woke.out + woke.err).toBe(0);
  expect(woke.out).toContain('accord is switched off for you');
  expect(woke.out).not.toContain('PR #');
  expect((await typed(repo, 'fix the login')).out).toBe('{}\n');
  expect(fake.calls).toEqual([]);
}, 120_000);

it('risk:regression a blocked Continue or Pick up stays byte for byte and reads nothing, and an allowed one carries the lines', async () => {
  const repo = githubRepo(dirs);
  const parent = realpathSync.native(mkdtempSync(join(tmpdir(), 'accord-inbox-wt-')));
  dirs.push(parent);
  const wt = join(parent, 'T-1');
  gitRun(repo, 'worktree', 'add', '-q', '-b', 't/T-1', wt, 'main');

  for (const args of ['continue T-2', 'pick-up T-2']) {
    const fake = answering(waiting());
    const control = await withoutGitHub(repo, () => typed(wt, args));
    expect(JSON.parse(control.out), args).toMatchObject({ decision: 'block' });
    const r = await typed(wt, args);
    expect([r.code, r.out, r.err], args).toEqual([control.code, control.out, control.err]);
    expect(fake.calls, args).toEqual([]);
  }

  // the worked ticket in its worktree, and a session that works no ticket
  for (const [cwd, args] of [
    [wt, 'continue T-1'],
    [repo, 'continue T-2'],
    [repo, 'pick-up T-2'],
  ]) {
    const fake = answering(waiting());
    const r = await typed(cwd, args);
    expect([r.code, r.out, r.err], args).toEqual([0, context(LINE), '']);
    expect(fake.calls, args).toHaveLength(1);
  }
}, 240_000);

it('risk:regression a session that /accord wakes has the lines at the end of its context, and a bare /accord has none there', async () => {
  const repo = githubRepo(dirs);
  const config = readFileSync(join(repo, 'accord', 'config.yml'), 'utf8');
  writeFiles(repo, { 'accord/config.yml': `${config.replace(/\n?$/, '\n')}hook_mode: quiet\n` });
  commitMsg(repo, 'quiet');
  const contextOf = (out: string): string => (JSON.parse(out) as { hookSpecificOutput: { additionalContext: string } }).hookSpecificOutput.additionalContext;

  const fake = answering(waiting());
  const woke = await typed(repo, 'fix the login', { session_id: 's-text' });
  expect(woke.code, woke.out + woke.err).toBe(0);
  expect(contextOf(woke.out).startsWith('# accord rules\n'), woke.out).toBe(true);
  expect(contextOf(woke.out).endsWith(`\n${LINE}\n`), woke.out).toBe(true);
  expect(contextOf(woke.out).split(LINE)).toHaveLength(2);
  expect(fake.calls.map((c) => hookLimit(c.timeout))).toEqual([true]);

  const unused = answering(waiting());
  const bare = await typed(repo, '', { session_id: 's-bare' });
  expect(contextOf(bare.out).startsWith('# accord rules\n'), bare.out).toBe(true);
  expect(bare.out).not.toContain('PR #');
  const sub = await typed(repo, 'fix the login', { session_id: 's-sub', agent_id: 'a-1' });
  expect(sub.out).not.toContain('PR #');
  expect(unused.calls).toEqual([]);
}, 240_000);
