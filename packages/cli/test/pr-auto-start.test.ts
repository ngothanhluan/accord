// The two switches that turn the automatic start down: `review.auto_start` for a team and `accord pr auto-start` for one person in their own clone. `gh` is intercepted (a recorded argument array, never a
// spawn); git stays real in temporary sandboxes, so no network is touched.
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import * as proc from '../src/load/proc.js';
import { fakeFeedbackGh, feedbackAnswers } from './helpers/gh-feedback.js';
import { COLLEAGUE, fakeGh, githubRepo, inboxAnswer } from './helpers/gh-inbox.js';
import { cleanup, commitMsg, gitRun, makeEmptyRepo, run, writeFiles } from './helpers/repo.js';
import { A, envOf, setTable, tableOf } from './helpers/worktree.js';

const gh = vi.hoisted(() => ({
  answer: (() => '') as (args: string[]) => string | Error,
}));
vi.mock('node:child_process', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:child_process')>();
  return {
    ...actual,
    execFileSync: (file: string, args: string[], opts: unknown) => {
      if (file !== 'gh') return (actual.execFileSync as unknown as (...a: unknown[]) => unknown)(file, args, opts);
      const out = gh.answer(args);
      if (out instanceof Error) throw out;
      return out;
    },
  };
});
// a rename or a removal of the marker fails, as it does on Windows while another process holds the file open
const failing = vi.hoisted(() => ({ rename: false, remove: false }));
vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs')>();
  const renameSync = (...args: Parameters<typeof actual.renameSync>): void => {
    if (failing.rename) throw Object.assign(new Error('EPERM: operation not permitted, rename'), { code: 'EPERM' });
    actual.renameSync(...args);
  };
  const rmSync = (...args: Parameters<typeof actual.rmSync>): void => {
    if (failing.remove && String(args[0]).endsWith('accord-auto-start-off')) throw Object.assign(new Error('EPERM: operation not permitted, unlink'), { code: 'EPERM' });
    actual.rmSync(...args);
  };
  return { ...actual, renameSync, rmSync, default: { ...actual, renameSync, rmSync } };
});
vi.mock('../src/load/proc.js', async (importOriginal) => ({ ...(await importOriginal<typeof import('../src/load/proc.js')>()), processTable: vi.fn() }));

const dirs: string[] = [];
beforeEach(() => {
  setTable(tableOf(A));
});
afterEach(() => {
  gh.answer = () => '';
  failing.rename = false;
  failing.remove = false;
  vi.mocked(proc.processTable).mockReset();
  while (dirs.length > 0) cleanup(dirs.pop() as string);
});

const oneThread = inboxAnswer({ mine: [{ number: 12, head: 't/T-1', threads: [{ id: 101, by: COLLEAGUE }] }], asked: [15] });
const LINE = 'PR #12 (T-1): 1 unhandled item -> /accord-resolve-pr 12';
const ASKED = 'PR #15 asks for your review -> /accord-review-pr 15';
const STARTS = 'this session handles PR #12';

/** A fake `gh` for the read of the waiting pull requests; its `calls` are what the session asked of GitHub. */
function waiting(): ReturnType<typeof fakeGh> {
  const fake = fakeGh(oneThread);
  gh.answer = fake.answer;
  return fake;
}

const config = (repo: string): string => readFileSync(join(repo, 'accord', 'config.yml'), 'utf8');

/** The team's value, committed in the shared config. */
function teamSays(repo: string, value: string): void {
  writeFiles(repo, { 'accord/config.yml': config(repo).replace('  mode: outcome\n', `  mode: outcome\n  auto_start: ${value}\n`) });
  commitMsg(repo, `team: auto_start ${value}`);
}

const stdin = (cwd: string, more: Record<string, string>): string => JSON.stringify({ cwd, session_id: A.marker, ...more });
const sessionStart = (cwd: string) => run(['hook', 'session-start'], cwd, envOf(A), stdin(cwd, { source: 'startup' }));
const dashboard = (cwd: string) => run(['dashboard'], cwd, envOf(A));
const typed = (cwd: string) => run(['hook', 'prompt-expansion'], cwd, envOf(A), stdin(cwd, { command_name: 'accord', command_args: 'fix the login' }));

/** The three places a session reads the pull requests without anybody naming one. */
const PLACES = [
  ['a session start', sessionStart],
  ['the dashboard', dashboard],
  ['typed text', typed],
] as const;

it('risk:regression accord config set review.auto_start takes notice, off and start, and refuses anything else', async () => {
  const repo = makeEmptyRepo();
  dirs.push(repo);
  gitRun(repo, 'config', 'user.email', 'fixture@example.invalid');
  gitRun(repo, 'config', 'user.name', 'fixture');
  expect((await run(['init'], repo)).code).toBe(0);

  for (const value of ['notice', 'off', 'start']) {
    const set = await run(['config', 'set', 'review.auto_start', value], repo);
    expect([set.code, set.err], value).toEqual([0, '']);
    expect((await run(['config', 'get', 'review.auto_start'], repo)).out.replace(/"/g, ''), value).toBe(`${value}\n`);
  }
  const bytes = config(repo);
  for (const value of ['never', '']) {
    const bad = await run(['config', 'set', 'review.auto_start', value], repo);
    expect(bad.code, value).toBe(2);
    expect(bad.err, value).toContain('accord/config.yml was not changed');
  }
  expect(config(repo)).toBe(bytes);
}, 120_000);

it('risk:regression a team set to notice gets the lines and no start line, and with no value a session starts', async () => {
  const repo = githubRepo(dirs);
  waiting();
  for (const [name, at] of PLACES) expect((await at(repo)).out, name).toContain(STARTS);

  teamSays(repo, 'notice');
  for (const [name, at] of PLACES) {
    const r = await at(repo);
    expect(r.code, name + r.err).toBe(0);
    expect(r.out, name).toContain(LINE);
    expect(r.out, name).toContain(ASKED);
    expect(r.out, name).not.toContain('this session handles');
  }
}, 240_000);

it('risk:regression a team set to off makes no gh call at a session start, in the dashboard or for typed text, and accord pr feedback still reads', async () => {
  const repo = githubRepo(dirs);
  teamSays(repo, 'off');
  for (const [name, at] of PLACES) {
    const fake = waiting();
    const r = await at(repo);
    expect(r.code, name + r.err).toBe(0);
    expect(fake.calls, name).toEqual([]);
    expect(r.out, name).not.toContain('PR #');
    expect(r.out, name).not.toContain('pull requests: not read');
    expect(r.out, name).not.toContain('this session handles');
  }

  const feedback = fakeFeedbackGh(feedbackAnswers({ inline: [{ id: 101, by: COLLEAGUE, body: 'this divides by zero' }] }));
  gh.answer = feedback.answer;
  const typedCommand = await run(['pr', 'feedback', '12', '--out', 'f.md'], repo);
  expect([typedCommand.code, typedCommand.err]).toEqual([0, '']);
  expect(typedCommand.out).toContain('items: 1 unhandled, 0 handled\n');
  expect(feedback.calls.length).toBeGreaterThan(0);
}, 240_000);

it('risk:honesty the text of off says that no pull request is named, one waiting for your review included, and names the switch of one person', async () => {
  const repo = githubRepo(dirs);

  const r = await run(['config', 'areas', 'review'], repo);

  expect(r.code, r.out + r.err).toBe(0);
  expect(r.out).toContain('at off accord asks GitHub nothing at a session start or /accord, so it names no pull request, not even one waiting for your review');
  expect(r.out).toContain('accord pr auto-start off');
}, 120_000);

it('risk:consent a config with a value accord does not know names the pull requests and starts none', async () => {
  const repo = githubRepo(dirs);
  teamSays(repo, 'never');
  waiting();

  const r = await typed(repo);

  expect(r.code, r.out + r.err).toBe(0);
  expect(r.out).toContain(LINE);
  expect(r.out).not.toContain('this session handles');
}, 120_000);

/** Every way a start fires by itself, each as the command its host runs and what that host writes on stdin. */
const WAYS: [string, string[], Record<string, string> | undefined][] = [
  ['a session start', ['hook', 'session-start'], { source: 'startup' }],
  ['a resume', ['hook', 'session-resume'], { source: 'resume' }],
  ['a clear', ['hook', 'session-resume'], { source: 'clear' }],
  ['the dashboard', ['dashboard'], undefined],
  ['a typed /accord', ['hook', 'prompt-expansion'], { command_name: 'accord', command_args: 'fix the login' }],
];

it('risk:consent where CI is set a session names the pull requests and starts none, and a Claude Code cloud session still starts', async () => {
  const repo = githubRepo(dirs);
  waiting();
  const fire = (argv: string[], more: Record<string, string> | undefined, env: Record<string, string>) => run(argv, repo, { ...envOf(A), ...env }, more === undefined ? undefined : stdin(repo, more));

  for (const [name, argv, more] of WAYS) {
    const ci = await fire(argv, more, { CI: 'true' });
    expect(ci.code, name + ci.err).toBe(0);
    expect(ci.out, name).toContain(LINE);
    expect(ci.out, name).toContain(ASKED);
    expect(ci.out, name).not.toContain('this session handles');
    // control: a cloud session is a host the person set up to run by itself, whatever CI says there
    expect((await fire(argv, more, { CI: 'true', CLAUDE_CODE_REMOTE: 'true' })).out, name).toContain(STARTS);
  }
  // the values that say no CI, as the gate reads them
  for (const value of ['', '0', 'false']) expect((await fire(['dashboard'], undefined, { CI: value })).out, value).toContain(STARTS);
}, 240_000);

const person = (cwd: string, state: string) => run(['pr', 'auto-start', state], cwd);

/** A linked worktree of `repo` in its own temporary folder. */
function linkedWorktree(repo: string): string {
  const parent = mkdtempSync(join(tmpdir(), 'accord-auto-start-wt-'));
  dirs.push(parent);
  const wt = join(parent, 'wt');
  gitRun(repo, 'worktree', 'add', '-q', '-b', 'linked', wt);
  return wt;
}

const marker = (repo: string): string => join(repo, '.git', 'accord-auto-start-off');
const strays = (repo: string): string[] => readdirSync(join(repo, '.git')).filter((n) => n.endsWith('.tmp'));
const changes = (repo: string): string => gitRun(repo, 'status', '--porcelain');

it('risk:regression a person who turns the start off is only told, in every worktree of the clone, until they turn it on', async () => {
  const repo = githubRepo(dirs);
  const wt = linkedWorktree(repo);
  waiting();
  expect((await sessionStart(wt)).out).toContain(STARTS);
  const before = changes(repo);

  const off = await person(repo, 'off');
  expect([off.code, off.err, off.out]).toEqual([0, '', 'the automatic start is off for you in this clone: a session names the pull requests that wait and starts none; node .claude/accord.mjs pr auto-start on switches it back\n']);
  const again = await person(wt, 'off');
  expect([again.code, again.err, again.out]).toEqual([0, '', 'the automatic start is already off for you in this clone\n']);
  expect(changes(repo)).toBe(before);

  const told = await sessionStart(wt);
  expect(told.out).toContain(LINE);
  expect(told.out).not.toContain('this session handles');

  const on = await person(wt, 'on');
  expect([on.code, on.err, on.out]).toEqual([0, '', 'the automatic start is on again for you in this clone; review.auto_start of the team still applies\n']);
  const twice = await person(repo, 'on');
  expect([twice.code, twice.err, twice.out]).toEqual([0, '', 'the automatic start is not off for you in this clone\n']);
  expect(existsSync(marker(repo))).toBe(false);
  expect(changes(repo)).toBe(before);
  expect((await sessionStart(wt)).out).toContain(STARTS);

  const other = await person(repo, 'maybe');
  expect(other.code).toBe(2);
}, 240_000);

it('risk:data-loss a marker that cannot be written or removed exits 2, says why and leaves no half file', async () => {
  const repo = githubRepo(dirs);
  const before = changes(repo);

  failing.rename = true;
  const off = await person(repo, 'off');
  failing.rename = false;
  expect(off.code).toBe(2);
  expect(off.out).toBe('');
  expect(off.err.trim().split('\n')).toHaveLength(1);
  expect(off.err).toContain('cannot write the marker');
  expect(off.err).toContain('EPERM');
  expect(existsSync(marker(repo))).toBe(false);
  expect(strays(repo)).toEqual([]);

  expect((await person(repo, 'off')).code).toBe(0);
  failing.remove = true;
  const on = await person(repo, 'on');
  failing.remove = false;
  expect(on.code).toBe(2);
  expect(on.out).toBe('');
  expect(on.err.trim().split('\n')).toHaveLength(1);
  expect(on.err).toContain('cannot remove the marker');
  expect(on.err).toContain('still off');
  expect(existsSync(marker(repo))).toBe(true);
  expect(changes(repo)).toBe(before);
}, 120_000);

it('risk:regression in a nested repository without accord/ the switch refuses and names the folder to run in', async () => {
  const repo = githubRepo(dirs);
  const nested = join(repo, 'nested');
  mkdirSync(nested);
  gitRun(nested, 'init', '-q');

  for (const state of ['off', 'on']) {
    const r = await person(nested, state);
    expect(r.code, state).toBe(2);
    expect(r.out, state).toBe('');
    expect(r.err, state).toContain(`is a git repository without accord/`);
    expect(r.err, state).toContain(`node .claude/accord.mjs pr auto-start ${state} in `);
  }
  expect(existsSync(marker(nested))).toBe(false);
  expect(existsSync(marker(repo))).toBe(false);
}, 120_000);

it('risk:regression a team set to off stays off when a person turns their own switch on, since that only turns down', async () => {
  const repo = githubRepo(dirs);
  teamSays(repo, 'off');
  expect((await person(repo, 'off')).code).toBe(0);
  expect((await person(repo, 'on')).code).toBe(0);

  for (const [name, at] of PLACES) {
    const fake = waiting();
    const r = await at(repo);
    expect(fake.calls, name).toEqual([]);
    expect(r.out, name).not.toContain('PR #');
  }
}, 240_000);
