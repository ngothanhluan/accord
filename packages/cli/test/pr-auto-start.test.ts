// The two switches that turn the automatic start down: `review.auto_start` for a team and `accord pr auto-start` for one person in their own clone. `gh` is intercepted (a recorded argument array, never a
// spawn); git stays real in temporary sandboxes, so no network is touched.
import { readFileSync } from 'node:fs';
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
vi.mock('../src/load/proc.js', async (importOriginal) => ({ ...(await importOriginal<typeof import('../src/load/proc.js')>()), processTable: vi.fn() }));

const dirs: string[] = [];
beforeEach(() => {
  setTable(tableOf(A));
});
afterEach(() => {
  gh.answer = () => '';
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
